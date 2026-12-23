import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "./data";
import { Header } from "./Header";
import { isLab } from "./lab";
import type { Paint, Shapes } from "./MapView";
import {
  breaks,
  type Cell,
  type Contest,
  classOf,
  lead,
  METRICS,
  type Meta,
  type Metric,
  parseHash,
  partyVotes,
  type Station,
  share,
  type Tally,
  tint,
  toCell,
  toHash,
  turnout,
  type View,
  villageCells,
  YEARS,
  yearName,
  yearTitle,
} from "./model";
import { Children, REASON, Result, Stations } from "./Panel";
import { partyColor, partyShort } from "./parties";
import { Search } from "./Search";

const MapView = lazy(() => import("./MapView").then((m) => ({ default: m.MapView })));
const Lab = lazy(() => import("./Lab").then((m) => ({ default: m.Lab })));

const NEUTRAL = "#5b4a8a"; // 投票率用色，避開三個主要政黨色
const NO_DATA = "#c9c9c3";
const LEVELS = [0.4, 0.7, 1];
const MARGINS = [0, 5, 15];
const RAMP = [0.2, 0.4, 0.6, 0.8, 1];
const MAX_RADIUS = 26;

function useView(): [View, (patch: Partial<View>) => void] {
  const [view, setView] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const read = () => setView(parseHash(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  const change = useCallback((patch: Partial<View>) => {
    location.hash = toHash({ ...parseHash(location.hash), ...patch });
  }, []);
  return [view, change];
}

interface Legend {
  title: string;
  items: { color: string; label: string }[];
  note?: string;
}

/** 依指標決定每個地區的顏色、圓點大小與圖例。 */
function paintAreas(
  cells: Record<string, Cell>,
  names: Record<string, string>,
  view: View,
  ranked: number[],
  party: number,
  contest: Contest,
  meta: Meta,
): { paint: Record<string, Paint>; legend: Legend } {
  const ok = Object.values(cells).flatMap((c) => (c.kind === "ok" ? [c.tally] : []));
  const of = (t: Tally) => partyVotes(t, contest.options).get(party) ?? 0;
  const partyName = partyShort(party, meta.parties);
  const value = (t: Tally) => (view.metric === "turnout" ? turnout(t) : share(of(t), t));
  const limits = breaks(ok.map(value));
  const hue = view.metric === "turnout" ? NEUTRAL : partyColor(party);
  const ramp = (i: number) => tint(hue, RAMP[limits.length > 1 ? i : 2] ?? 1);
  const size = (t: Tally) => (view.metric === "votes" ? of(t) : t.e);
  const biggest = Math.max(1, ...ok.map(size));
  const useDots = view.dots || view.metric === "votes";

  const paint: Record<string, Paint> = {};
  const seen = new Set<number>();
  for (const [code, cell] of Object.entries(cells)) {
    const name = names[code] ?? code;
    if (cell.kind !== "ok") {
      paint[code] = {
        color: NO_DATA,
        radius: null,
        label: name,
        detail: `${name}：${REASON[cell.kind]}`,
        weight: 0,
      };
      continue;
    }
    const t = cell.tally;
    const l = lead(t, contest.options);
    if (l.party !== null) seen.add(l.party);
    const leader = l.party === null ? "同票" : partyShort(l.party, meta.parties);
    let color: string;
    let text: string;
    if (view.metric === "leader") {
      color =
        l.party === null
          ? NO_DATA
          : tint(partyColor(l.party), LEVELS[classOf(l.margin, MARGINS)] ?? 1);
      text = l.party === null ? leader : `${leader} 領先 ${l.margin.toFixed(1)} 個百分點`;
    } else if (view.metric === "votes") {
      color = partyColor(party);
      text = `${partyName} ${of(t).toLocaleString("zh-TW")} 票`;
    } else {
      color = ramp(classOf(value(t), limits));
      text = `${view.metric === "turnout" ? "投票率" : partyName} ${value(t).toFixed(1)}%`;
    }
    const short = {
      leader: l.party === null ? leader : `${leader} +${l.margin.toFixed(1)}`,
      share: `${value(t).toFixed(1)}%`,
      turnout: `${value(t).toFixed(1)}%`,
      votes: of(t).toLocaleString("zh-TW"),
    }[view.metric];
    paint[code] = {
      color,
      radius: useDots ? Math.sqrt(size(t) / biggest) * MAX_RADIUS : null,
      label: `${name}\n${short}`,
      detail: `${name}：${text}`,
      weight: t.e,
    };
  }

  const dotNote = useDots
    ? `圓點面積代表${view.metric === "votes" ? "得票數" : "選舉人數"}`
    : undefined;
  if (view.metric === "leader") {
    const items = ranked
      .filter((p) => seen.has(p))
      .map((p) => ({
        color: partyColor(p),
        label: partyShort(p, meta.parties),
      }));
    return {
      paint,
      legend: {
        title: "領先政黨",
        items,
        note: [`顏色由淺到深：差距未滿 5、5 至 15、15 個百分點以上`, dotNote]
          .filter(Boolean)
          .join("。"),
      },
    };
  }
  if (view.metric === "votes") {
    return {
      paint,
      legend: {
        title: "得票數",
        items: [{ color: partyColor(party), label: partyName }],
        note: dotNote,
      },
    };
  }
  return {
    paint,
    legend: {
      title: view.metric === "turnout" ? "投票率" : `${partyName}得票率`,
      items: limits.map((b, i) => ({
        color: ramp(i),
        label: i + 1 < limits.length ? `${b}–${limits[i + 1]}%` : `${b}% 以上`,
      })),
      note: [`級距依目前畫面的地區調整`, dotNote].filter(Boolean).join("。"),
    },
  };
}

export function App() {
  const [lab, setLab] = useState(() => isLab(location.hash));
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    // 網址由外部改變（連結、上一頁、手動輸入）時重新讀取設定
    const read = () => {
      setLab(isLab(location.hash));
      setVisit((n) => n + 1);
    };
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  if (!lab) return <MapPage />;
  return (
    <Suspense fallback={<main className="message">載入中…</main>}>
      <Lab key={visit} />
    </Suspense>
  );
}

function MapPage() {
  const [view, change] = useView();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const meta = useData<Meta>(`${view.year}/meta.json`, setError);
  if (error)
    return (
      <main className="message">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => {
            setError("");
            setAttempt(attempt + 1);
          }}
        >
          重新載入
        </button>
      </main>
    );
  if (!meta) return <main className="message">載入選舉資料中…</main>;
  return <Explorer key={attempt} meta={meta} view={view} change={change} onError={setError} />;
}

function Explorer({
  meta,
  view,
  change,
  onError,
}: {
  meta: Meta;
  view: View;
  change: (patch: Partial<View>) => void;
  onError: (m: string) => void;
}) {
  const { year } = meta;
  const contest = (meta.contests.find((c) => c.id === view.contest) ?? meta.contests[0]) as Contest;

  const county = meta.areas[view.area.slice(0, 5)] ? view.area.slice(0, 5) : "";
  const townCode = view.area.slice(0, 8);
  const inTown = Boolean(county && townCode.length === 8 && meta.areas[townCode]);
  const town = inTown ? townCode : "";

  const totals = useData<Record<string, Tally>>(`${year}/results/${contest.id}.json`, onError);
  const counties = useData<Shapes>("geo/counties.json", onError);
  const towns = useData<Shapes>(county ? `geo/towns/${county}.json` : null, onError);
  const villageShapes = useData<Shapes>(inTown ? `geo/villages/${county}.json` : null, onError);
  const allStations = useData<Station[]>(
    inTown && totals?.[county] ? `${year}/results/${contest.id}/${county}.json` : null,
    onError,
  );
  const allVillages = useData<Record<string, Record<string, string>>>(
    inTown ? `${year}/villages.json` : null,
    onError,
  );

  const villageNames = useMemo(() => {
    const all = allVillages?.[county] ?? {};
    return Object.fromEntries(Object.entries(all).filter(([c]) => c.startsWith(town)));
  }, [allVillages, county, town]);
  const village = villageNames[view.area] ? view.area : "";
  const stations = useMemo(
    () => (allStations ?? []).filter((s) => s.t === town),
    [allStations, town],
  );

  const shapes = useMemo(() => {
    if (!inTown) return county ? towns : counties;
    return (
      villageShapes && {
        ...villageShapes,
        features: villageShapes.features.filter(
          ({ properties: { code } }) => villageNames[code] && !meta.noShape.includes(code),
        ),
      }
    );
  }, [inTown, county, counties, towns, villageShapes, villageNames, meta]);

  const names = inTown ? villageNames : meta.areas;
  const cells = useMemo(() => {
    const out: Record<string, Cell> = {};
    if (inTown) {
      if (!allStations && totals?.[county]) return out;
      const found = villageCells(contest.id, stations);
      for (const code of Object.keys(villageNames)) out[code] = found[code] ?? { kind: "none" };
      return out;
    }
    if (!totals) return out;
    const length = county ? 8 : 5;
    for (const code of Object.keys(meta.areas).sort()) {
      if (code.length === length && code.startsWith(county))
        out[code] = toCell(contest.id, totals[code]);
    }
    return out;
  }, [inTown, allStations, stations, villageNames, totals, county, meta, contest]);

  // 政黨選單依全國得票數排列
  const ranked = useMemo(() => {
    const nation = totals?.["00000"];
    if (!nation) return [];
    return [...partyVotes(nation, contest.options)].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }, [totals, contest]);
  const party = ranked.includes(view.party) ? view.party : (ranked[0] ?? 0);

  const { paint, legend } = useMemo(
    () => paintAreas(cells, names, view, ranked, party, contest, meta),
    [cells, names, view, ranked, party, contest, meta],
  );

  const current: Cell | undefined = village
    ? cells[village]
    : totals && toCell(contest.id, totals[town || county || "00000"]);
  const drawn = new Set(shapes?.features.map((f) => f.properties.code));
  const children = Object.entries(cells).map(([code, cell]) => ({
    code,
    name: names[code] ?? code,
    cell,
    hasShape: !shapes || drawn.has(code),
  }));
  const mine = village ? stations.filter((s) => s.g.includes(village)) : [];
  const mergedHere = village ? [] : stations.filter((s) => s.m);

  const crumbs = [
    { code: "", name: "全國" },
    ...[county, town, village]
      .filter(Boolean)
      .map((code) => ({ code, name: meta.areas[code] ?? villageNames[code] ?? code })),
  ];
  const go = (area: string) => change({ area });

  return (
    <div className="app">
      <Header page="map" subtitle={yearTitle(year)}>
        <Search meta={meta} onPick={go} onError={onError} />
      </Header>

      <div className="controls">
        <label>
          年份
          <select id="year" value={year} onChange={(e) => change({ year: Number(e.target.value) })}>
            {YEARS.map((y) => (
              <option key={y} value={y}>
                {yearName(y)}
              </option>
            ))}
          </select>
        </label>
        <label>
          選舉
          <select
            id="contest"
            value={contest.id}
            onChange={(e) => change({ contest: e.target.value })}
          >
            {meta.contests.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          指標
          <select
            id="metric"
            value={view.metric}
            onChange={(e) => change({ metric: e.target.value as Metric })}
          >
            {Object.entries(METRICS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {(view.metric === "share" || view.metric === "votes") && (
          <label>
            政黨
            <select
              id="party"
              value={party}
              onChange={(e) => change({ party: Number(e.target.value) })}
            >
              {ranked.map((p) => (
                <option key={p} value={p}>
                  {meta.parties[p]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="check">
          <input
            id="dots"
            type="checkbox"
            checked={view.dots || view.metric === "votes"}
            disabled={view.metric === "votes"}
            onChange={(e) => change({ dots: e.target.checked })}
          />
          以圓點大小表示人數
        </label>
      </div>

      <main>
        <div className="stage">
          <Suspense fallback={<div className="map loading">載入地圖中…</div>}>
            <MapView
              base={counties}
              shapes={shapes}
              paint={paint}
              selected={village}
              showLabels={!inTown}
              onPick={go}
            />
          </Suspense>
          <div className="legend">
            <strong>{legend.title}</strong>
            {legend.items.map((i) => (
              <span key={i.label}>
                <i className="swatch" style={{ background: i.color }} />
                {i.label}
              </span>
            ))}
            <span>
              <i className="swatch" style={{ background: NO_DATA }} />
              不顯示或無資料
            </span>
            {legend.note && <small>{legend.note}</small>}
          </div>
        </div>

        <aside>
          <nav aria-label="目前位置">
            {crumbs.map((c, i) =>
              i + 1 < crumbs.length ? (
                <button key={c.code} type="button" onClick={() => go(c.code)}>
                  {c.name}
                </button>
              ) : (
                <h2 key={c.code}>{c.name}</h2>
              ),
            )}
          </nav>
          {current ? (
            <Result cell={current} contest={contest} meta={meta} nation={!county} />
          ) : (
            <p>載入中…</p>
          )}
          {contest.scope !== "nation" && !(contest.scope === "county" && county) && !village && (
            <p className="note">
              地圖與表格把同一政黨在各選舉區的得票合計，無黨籍也合為一類，不代表當選席次。
            </p>
          )}
          {Object.entries(contest.dates).map(
            ([code, date]) =>
              (!county || county === code) && (
                <p key={code} className="note">
                  {meta.areas[code]}的{contest.name}選舉是重行選舉，投票日為 {date}。
                </p>
              ),
          )}
          {village ? (
            <Stations
              title="投票所"
              stations={mine}
              contest={contest}
              meta={meta}
              names={villageNames}
            />
          ) : (
            <Children
              items={children}
              title={inTown ? "各村里" : county ? "各鄉鎮市區" : "各縣市"}
              contest={contest}
              meta={meta}
              selected={village}
              onPick={go}
            />
          )}
          {mergedHere.length > 0 && (
            <Stations
              title="合併多個村里的投票所"
              stations={mergedHere}
              contest={contest}
              meta={meta}
              names={villageNames}
            />
          )}
        </aside>
      </main>

      <footer>
        得票：中央選舉委員會<a href="https://data.gov.tw/dataset/13119">選舉資料庫</a>
        ，依政府資料開放授權條款第 1 版使用。界線：內政部國土測繪中心村里界圖，經 taiwan-atlas
        2021.9.20 版簡化，僅供開發使用，並非 {year} 年界線。
      </footer>
    </div>
  );
}
