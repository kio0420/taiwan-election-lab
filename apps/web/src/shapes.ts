import type { Shapes } from "./MapView";
import type { Meta } from "./model";

type Point = number[];
type Ring = Point[];
type Feature = Shapes["features"][number];

const signedArea = (ring: Ring): number => {
  const [ox = 0, oy = 0] = ring[0] ?? [];
  let sum = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x0 = 0, y0 = 0] = ring[i - 1] as Point;
    const [x1 = 0, y1 = 0] = ring[i] as Point;
    sum += (x0 - ox) * (y1 - oy) - (x1 - ox) * (y0 - oy);
  }
  return sum / 2;
};

const inside = ([x = 0, y = 0]: Point, ring: Ring): boolean => {
  let hit = false;
  for (let i = 1; i < ring.length; i++) {
    const [x0 = 0, y0 = 0] = ring[i - 1] as Point;
    const [x1 = 0, y1 = 0] = ring[i] as Point;
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) hit = !hit;
  }
  return hit;
};

/** 合併相鄰的多邊形並去掉內部界線。兩側的共用界線必須用相同的點。 */
export function dissolve(polygons: Ring[][]): Ring[][] {
  const edges = new Map<string, [Point, Point]>();
  for (const rings of polygons)
    rings.forEach((ring, i) => {
      // 外圈逆時針、內圈順時針，共用界線在兩側的方向才會相反
      const line = signedArea(ring) > 0 === (i === 0) ? ring : [...ring].reverse();
      for (let k = 1; k < line.length; k++) {
        const [p, q] = [line[k - 1] as Point, line[k] as Point];
        if (!edges.delete(`${q};${p}`)) edges.set(`${p};${q}`, [p, q]);
      }
    });
  const from = new Map<string, [Point, Point][]>();
  for (const edge of edges.values()) {
    const list = from.get(`${edge[0]}`);
    if (list) list.push(edge);
    else from.set(`${edge[0]}`, [edge]);
  }
  const shells: Ring[][] = [];
  const holes: Ring[] = [];
  for (const starts of from.values())
    while (starts.length) {
      const ring: Ring = [];
      let edge = starts.pop();
      while (edge) {
        ring.push(edge[0]);
        const next: [Point, Point] | undefined = from.get(`${edge[1]}`)?.pop();
        if (!next) ring.push(edge[1]);
        edge = next;
      }
      if (signedArea(ring) > 0) shells.push([ring]);
      else holes.push(ring);
    }
  for (const hole of holes) {
    const [p, q] = [hole[0] as Point, hole[1] as Point];
    const middle = [((p[0] ?? 0) + (q[0] ?? 0)) / 2, ((p[1] ?? 0) + (q[1] ?? 0)) / 2];
    shells.find(([shell]) => inside(middle, shell as Ring))?.push(hole);
  }
  return shells;
}

/** 把界圖的圖形組成當年的村里；沒有可用圖形的不列。順序照界圖，重疊的才會畫在上層。 */
export function compose(
  layer: Shapes,
  codes: string[],
  meta: Pick<Meta, "noShape" | "shapes">,
): Feature[] {
  const order = new Map(layer.features.map((f, i) => [f.properties.code, i]));
  const at = (i: number) => layer.features[i] as Feature;
  return codes
    .filter((code) => !meta.noShape.includes(code))
    .map((code) => ({
      code,
      parts: (meta.shapes[code] ?? [code]).flatMap((p) => order.get(p) ?? []),
    }))
    .filter(({ parts }) => parts.length)
    .sort((a, b) => Math.max(...a.parts) - Math.max(...b.parts))
    .map(({ code, parts }) => {
      const first = at(parts[0] as number);
      const properties = { ...first.properties, code };
      if (parts.length === 1) return { ...first, properties };
      const coordinates = dissolve(parts.flatMap((i) => at(i).geometry.coordinates));
      return { ...first, properties, geometry: { type: "MultiPolygon" as const, coordinates } };
    });
}
