import type { FeatureCollection, MultiPolygon } from "geojson";
import {
  type GeoJSONSource,
  Map as MapLibre,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";

// 打包後 worker 的檔名會變，必須明確告訴 MapLibre
setWorkerUrl(workerUrl);

export type Shapes = FeatureCollection<MultiPolygon, { code: string; c: [number, number] }>;

export interface Paint {
  color: string;
  /** 圓點半徑（像素）；null 表示用面塗色 */
  radius: number | null;
  label: string;
  /** 滑過時的說明 */
  detail: string;
  weight: number;
}

/** 同步移動的一組地圖。busy 避免互相觸發。 */
export interface MapGroup {
  maps: Set<MapLibre>;
  busy: boolean;
}

interface Props {
  /** 給報讀器的名稱 */
  title: string;
  /** 並排時共用的群組 */
  group?: MapGroup;
  base: Shapes | undefined;
  shapes: Shapes | undefined;
  paint: Record<string, Paint>;
  selected: string;
  showLabels: boolean;
  onPick: (code: string) => void;
  /** 粗界線，例如選區之間 */
  borders?: [number, number][][];
  /** 固定顯示的標籤 */
  marks?: { at: [number, number]; text: string }[];
  /** 有值時拖曳是塗選而不是移動地圖；first 表示一筆的開始 */
  brush?: ((code: string, first: boolean) => void) | undefined;
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const TAIWAN: [number, number, number, number] = [118.1, 21.85, 122.1, 26.4];

function boundsOf(shapes: Shapes): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  for (const f of shapes.features)
    for (const part of f.geometry.coordinates)
      for (const [x = 0, y = 0] of part[0] ?? []) {
        b[0] = Math.min(b[0], x);
        b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x);
        b[3] = Math.max(b[3], y);
      }
  return b;
}

/** 依權重由大到小保留不互相重疊的標籤。 */
function hideOverlaps(markers: { el: HTMLElement; weight: number }[]) {
  for (const m of markers) m.el.style.visibility = "";
  const kept: DOMRect[] = [];
  for (const { el } of [...markers].sort((a, b) => b.weight - a.weight)) {
    const r = el.getBoundingClientRect();
    const hit = kept.some(
      (k) => r.left < k.right && r.right > k.left && r.top < k.bottom && r.bottom > k.top,
    );
    if (hit) el.style.visibility = "hidden";
    else kept.push(r);
  }
}

export function MapView({
  title,
  base,
  shapes,
  paint,
  selected,
  showLabels,
  onPick,
  group,
  borders,
  marks,
  brush,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const paintOver = useRef(brush);
  paintOver.current = brush;
  const details = useRef(paint);
  details.current = paint;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string }>();

  useEffect(() => {
    if (!box.current) return;
    let m: MapLibre;
    try {
      m = new MapLibre({
        container: box.current,
        style: {
          version: 8,
          sources: {
            base: { type: "geojson", data: EMPTY },
            areas: { type: "geojson", data: EMPTY },
            dots: { type: "geojson", data: EMPTY },
            borders: { type: "geojson", data: EMPTY },
          },
          layers: [
            { id: "sea", type: "background", paint: { "background-color": "#f4f4f1" } },
            { id: "base", type: "fill", source: "base", paint: { "fill-color": "#e3e3de" } },
            {
              id: "base-line",
              type: "line",
              source: "base",
              paint: { "line-color": "#ffffff", "line-width": 0.8 },
            },
            {
              id: "areas",
              type: "fill",
              source: "areas",
              paint: { "fill-color": ["get", "color"] },
            },
            {
              id: "areas-line",
              type: "line",
              source: "areas",
              paint: { "line-color": "#ffffff", "line-width": 1 },
            },
            {
              id: "borders",
              type: "line",
              source: "borders",
              layout: { "line-cap": "round" },
              paint: { "line-color": "#16181d", "line-width": 2.5 },
            },
            {
              id: "selected",
              type: "line",
              source: "areas",
              filter: ["==", ["get", "selected"], true],
              paint: { "line-color": "#111111", "line-width": 3 },
            },
            {
              id: "dots",
              type: "circle",
              source: "dots",
              paint: {
                "circle-radius": ["get", "radius"],
                "circle-color": ["get", "color"],
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 1.5,
              },
            },
          ],
        },
        bounds: TAIWAN,
        fitBoundsOptions: { padding: 12 },
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        cooperativeGestures: false,
        maxZoom: 16,
        locale: {
          "Map.Title": "地圖",
          "NavigationControl.ZoomIn": "放大",
          "NavigationControl.ZoomOut": "縮小",
        },
      });
    } catch {
      setFailed(true); // 沒有 WebGL 時仍可用右側表格
      return;
    }
    m.touchZoomRotate.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => setReady(true));
    const at = (point: { x: number; y: number }) => {
      const hit = m.queryRenderedFeatures([point.x, point.y], { layers: ["dots", "areas"] })[0];
      return hit?.properties.code as string | undefined;
    };
    m.on("click", (e) => {
      const code = at(e.point);
      if (code && !paintOver.current) pick.current(code);
    });
    // 塗選：兩次事件之間補點，快速拖曳才不會漏掉中間的村里
    let from: { x: number; y: number } | undefined;
    const start = (point: { x: number; y: number }) => {
      if (!paintOver.current) return;
      from = point;
      const code = at(point);
      paintOver.current(code ?? "", true);
    };
    const stroke = (to: { x: number; y: number }) => {
      if (!from || !paintOver.current) return;
      const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 6);
      const hit = new Set<string>();
      for (let i = 1; i <= steps; i++) {
        const code = at({
          x: from.x + ((to.x - from.x) * i) / steps,
          y: from.y + ((to.y - from.y) * i) / steps,
        });
        if (code) hit.add(code);
      }
      for (const code of hit) paintOver.current(code, false);
      from = to;
    };
    const stop = () => {
      from = undefined;
    };
    m.on("mousedown", (e) => e.originalEvent.button === 0 && start(e.point));
    m.on("mousemove", (e) => (e.originalEvent.buttons & 1 ? stroke(e.point) : stop()));
    m.on("mouseup", stop);
    m.on("touchstart", (e) => (e.points.length === 1 ? start(e.point) : stop()));
    m.on("touchmove", (e) => (e.points.length === 1 ? stroke(e.point) : stop()));
    m.on("touchend", stop);
    m.on("mousemove", (e) => {
      const code = at(e.point);
      const text = code && details.current[code]?.detail;
      m.getCanvas().style.cursor = code ? "pointer" : "";
      setTip(text ? { x: e.point.x, y: e.point.y, text } : undefined);
    });
    m.on("mouseout", () => setTip(undefined));
    m.on("move", () => {
      if (!group || group.busy) return;
      group.busy = true;
      const camera = { center: m.getCenter(), zoom: m.getZoom() };
      for (const other of group.maps) if (other !== m) other.jumpTo(camera);
      group.busy = false;
    });
    group?.maps.add(m);
    map.current = m;
    return () => {
      group?.maps.delete(m);
      map.current = null;
      setReady(false);
      m.remove();
    };
  }, [group]);

  useEffect(() => {
    if (ready) map.current?.getCanvas().setAttribute("aria-label", title);
  }, [ready, title]);

  useEffect(() => {
    if (ready && base) map.current?.getSource<GeoJSONSource>("base")?.setData(base);
  }, [ready, base]);

  const brushing = Boolean(brush);
  useEffect(() => {
    if (!ready) return;
    if (brushing) map.current?.dragPan.disable();
    else map.current?.dragPan.enable();
  }, [ready, brushing]);

  useEffect(() => {
    if (!ready || !borders) return;
    map.current?.getSource<GeoJSONSource>("borders")?.setData({
      type: "Feature",
      properties: {},
      geometry: { type: "MultiLineString", coordinates: borders },
    });
  }, [ready, borders]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !marks) return;
    const added = marks.map(({ at, text }) => {
      const el = document.createElement("div");
      el.className = "map-mark";
      el.textContent = text;
      return new Marker({ element: el }).setLngLat(at).addTo(m);
    });
    return () => {
      for (const marker of added) marker.remove();
    };
  }, [ready, marks]);

  // 換地區時移動鏡頭；只換指標時不動
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !shapes?.features.length) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    m.fitBounds(shapes === base ? TAIWAN : boundsOf(shapes), {
      padding: 28,
      duration: still ? 0 : 500,
    });
  }, [ready, shapes, base]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const features = shapes?.features ?? [];
    const useDots = Object.values(paint).some((p) => p.radius !== null);
    m.getSource<GeoJSONSource>("areas")?.setData({
      type: "FeatureCollection",
      features: features.map((f) => {
        const { code } = f.properties;
        const color = useDots ? "#d3d3cd" : (paint[code]?.color ?? "#d3d3cd");
        return { ...f, properties: { code, color, selected: code === selected } };
      }),
    });
    m.getSource<GeoJSONSource>("dots")?.setData({
      type: "FeatureCollection",
      features: features.flatMap((f) => {
        const p = paint[f.properties.code];
        if (!p?.radius) return [];
        return {
          type: "Feature" as const,
          properties: { code: f.properties.code, color: p.color, radius: p.radius },
          geometry: { type: "Point" as const, coordinates: f.properties.c },
        };
      }),
    });

    if (!showLabels) return;
    const markers = features.map((f) => {
      const el = document.createElement("div");
      el.className = "map-label";
      el.textContent = paint[f.properties.code]?.label ?? "";
      const marker = new Marker({ element: el }).setLngLat(f.properties.c).addTo(m);
      return { el, marker, weight: paint[f.properties.code]?.weight ?? 0 };
    });
    const tidy = () => hideOverlaps(markers);
    tidy();
    m.on("moveend", tidy);
    m.on("resize", tidy);
    return () => {
      m.off("moveend", tidy);
      m.off("resize", tidy);
      for (const { marker } of markers) marker.remove();
    };
  }, [ready, shapes, paint, selected, showLabels]);

  return (
    <div className="map">
      <div ref={box} className="map-canvas" />
      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
      {failed && <p className="map-failed">這個瀏覽器無法顯示地圖，請改用表格逐層查看。</p>}
    </div>
  );
}
