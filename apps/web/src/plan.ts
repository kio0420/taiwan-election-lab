/** 選區重畫的純函式：網址、檔案、圖形。檢查規則在 electoral-engine。 */
import { type PlanCheck, toGraph } from "@election-lab/electoral-engine";
import type { Shapes } from "./MapView";

export interface Unit {
  /** 必須一起指定的村里；多數只有一個 */
  v: string[];
  /** 現行選區 */
  d: number;
  /** 扣除原住民後的人口 */
  p: number;
  why?: string;
}

export interface County {
  county: string;
  name: string;
  year: number;
  seats: number;
  /** 村里分組的指紋；分組改變後舊網址不能再用 */
  stamp: string;
  towns: Record<string, string>;
  names: Record<string, string>;
  units: Unit[];
  /** 共用一段界線 */
  edges: [number, number][];
  /** 人工定義的相鄰 */
  bridges: [number, number][];
  links: string[];
  map: Record<string, number>;
  extra: Record<string, { c: [number, number]; p: [number, number][][][] }>;
  labels: Record<string, string>;
  votes: Record<Source, Record<string, number>[]>;
}

export const SOURCES = { ly_party: "政黨票代理", ly_district: "原區域票加總" } as const;
export type Source = keyof typeof SOURCES;
export const LIMITS = [5, 10, 15, 20, 25];
export const DEFAULT_LIMIT = 15;
export const MAX_SEED = 999999;
/** 應選兩席以上的縣市，依中選會代碼順序 */
export const COUNTIES: Record<string, string> = {
  "63000": "臺北市",
  "65000": "新北市",
  "68000": "桃園市",
  "66000": "臺中市",
  "67000": "臺南市",
  "64000": "高雄市",
  "10004": "新竹縣",
  "10005": "苗栗縣",
  "10007": "彰化縣",
  "10008": "南投縣",
  "10009": "雲林縣",
  "10010": "嘉義縣",
  "10013": "屏東縣",
};

export interface DrawView {
  county: string;
  source: Source;
  limit: number;
  stamp: string;
  /** 編碼後的選區圖；空字串是現行選區 */
  plan: string;
  /** 自動產生選區圖的種子，與是否盡量不切開鄉鎮市區 */
  seed: number;
  keepTowns: boolean;
  /** 挑戰的目標；空字串是沒有選 */
  goal: string;
}

export const isDraw = (hash: string): boolean => /^#draw(&|$)/.test(hash);

export function parseDraw(hash: string): DrawView {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const county = q.get("c") ?? "";
  const limit = Number(q.get("l"));
  const seed = Number(q.get("g") || 1);
  return {
    county: Object.hasOwn(COUNTIES, county) ? county : "10004",
    source: q.get("s") === "ly_district" ? "ly_district" : "ly_party",
    limit: LIMITS.includes(limit) ? limit : DEFAULT_LIMIT,
    stamp: q.get("k") ?? "",
    plan: q.get("p") ?? "",
    seed: Number.isInteger(seed) && seed >= 1 && seed <= MAX_SEED ? seed : 1,
    keepTowns: q.get("w") !== "0",
    goal: /^(even|i?\d+)$/.exec(q.get("o") ?? "")?.[0] ?? "",
  };
}

export function toDrawHash(v: DrawView): string {
  const q = new URLSearchParams({ c: v.county, s: v.source, l: String(v.limit) });
  if (v.plan) {
    q.set("k", v.stamp);
    q.set("p", v.plan);
  }
  if (v.seed !== 1) q.set("g", String(v.seed));
  if (!v.keepTowns) q.set("w", "0");
  if (v.goal) q.set("o", v.goal);
  return `#draw&${q}`;
}

const LETTERS = "_abcdefghijklmnopqrstuvwxyz";

/** 連續相同的選區合寫成「個數＋字母」，例如 [1,1,1,2] → 3ab。 */
export function encodePlan(plan: readonly number[]): string {
  let out = "";
  for (let i = 0; i < plan.length; ) {
    let j = i + 1;
    while (j < plan.length && plan[j] === plan[i]) j++;
    out += `${j - i > 1 ? j - i : ""}${LETTERS[plan[i] ?? 0]}`;
    i = j;
  }
  return out;
}

/** 格式、長度或選區編號不對時回傳 null。 */
export function decodePlan(text: string, length: number, districts: number): number[] | null {
  if (!/^(\d{0,4}[_a-z])+$/.test(text)) return null;
  const plan: number[] = [];
  for (const [, count, letter = ""] of text.matchAll(/(\d*)([_a-z])/g)) {
    const n = count ? Number(count) : 1;
    const d = LETTERS.indexOf(letter);
    if (d > districts || plan.length + n > length) return null;
    for (let i = 0; i < n; i++) plan.push(d);
  }
  return plan.length === length ? plan : null;
}

export const officialPlan = (c: County): number[] => c.units.map((u) => u.d);
export const graphOf = (c: County) =>
  toGraph(
    c.units.map((u) => u.p),
    [...c.edges, ...c.bridges],
    c.seats,
  );
/** 只含真正共用界線的鄰接，用來算選區形狀；人工定義的相鄰沒有界線長短可言。 */
export const landOf = (c: County) =>
  toGraph(
    c.units.map((u) => u.p),
    c.edges,
    c.seats,
  );
export const townsOf = (c: County): string[] => c.units.map((_, i) => townOf(c, i));
export const unitName = (c: County, i: number): string =>
  (c.units[i]?.v ?? []).map((v) => c.names[v]).join("＋");
export const townOf = (c: County, i: number): string => c.units[i]?.v[0]?.slice(0, 8) ?? "";

/** 重新編號，讓每區盡量沿用現行選區中重疊人口最多的號碼。只改號碼，不改劃法。 */
export function renumber(c: County, plan: readonly number[]): number[] {
  const overlap = new Map<string, number>();
  c.units.forEach((u, i) => {
    const key = `${plan[i]},${u.d}`;
    overlap.set(key, (overlap.get(key) ?? 0) + u.p);
  });
  const all = Array.from({ length: c.seats }, (_, i) => i + 1);
  const pairs = all
    .flatMap((from) => all.map((to) => ({ from, to, n: overlap.get(`${from},${to}`) ?? 0 })))
    .sort((a, b) => b.n - a.n);
  const names = new Map<number, number>();
  const used = new Set<number>();
  for (const { from, to } of pairs)
    if (!names.has(from) && !used.has(to)) {
      names.set(from, to);
      used.add(to);
    }
  return plan.map((d) => names.get(d) ?? 0);
}

/** 選區圖不能當成有效結果的原因；合法時是空清單。 */
export function problemsOf(c: County, check: PlanCheck, limit: number): string[] {
  const list = (ds: number[]) => ds.map((d) => `第 ${d}`).join("、");
  const out: string[] = [];
  const lost = check.unassigned.flatMap((i) => c.units[i]?.v ?? []).length;
  if (lost) out.push(`還有 ${lost} 個村里沒有指定選區`);
  if (check.empty.length) out.push(`${list(check.empty)} 選區沒有任何村里`);
  if (check.broken.length) out.push(`${list(check.broken)} 選區不連續`);
  if (check.uneven.length) out.push(`${list(check.uneven)} 選區的人口偏差超過 ${limit}%`);
  return out;
}

const KIND = "taiwan-election-lab/district-plan";

export function toFile(
  c: County,
  plan: readonly number[],
  check: PlanCheck,
  limit: number,
): { name: string; text: string } {
  const problems = problemsOf(c, check, limit);
  const valid = check.valid && !problems.length;
  const data = {
    kind: KIND,
    version: 1,
    status: valid ? "有效選區圖" : "草稿，未通過檢查",
    valid,
    problems,
    county: c.county,
    countyName: c.name,
    year: c.year,
    maxDeviation: limit,
    populationBasis: "2024 年 1 月戶籍人口，扣除原住民",
    districts: check.districts.map((d, i) => ({
      district: i + 1,
      population: d.population,
      deviation: Number(d.deviation.toFixed(2)),
      contiguous: d.pieces.length === 1,
    })),
    villages: Object.fromEntries(
      c.units.flatMap((u, i) => u.v.map((v) => [v, plan[i] || null] as const)),
    ),
  };
  return {
    name: `${c.name}選區圖${valid ? "" : "-草稿"}.json`,
    text: `${JSON.stringify(data, null, 1)}\n`,
  };
}

/** 讀回選區圖。只取村里的選區，不採信檔案裡的檢查結果；讀入後會重新檢查。 */
export function fromFile(text: string, c: County): number[] {
  let data: { kind?: unknown; county?: unknown; villages?: Record<string, unknown> };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("這不是選區圖檔案");
  }
  if (data?.kind !== KIND || !data.villages || typeof data.villages !== "object")
    throw new Error("這不是選區圖檔案");
  if (data.county !== c.county)
    throw new Error(`這是${COUNTIES[String(data.county)] ?? "其他縣市"}的選區圖，請先切換縣市`);
  const { villages } = data;
  const known = c.units.flatMap((u) => u.v);
  if (Object.keys(villages).length !== known.length || known.some((v) => !(v in villages)))
    throw new Error("檔案裡的村里與目前資料不同");
  return c.units.map((u) => {
    const [d, ...rest] = new Set(u.v.map((v) => villages[v] ?? 0));
    if (rest.length) throw new Error(`${u.v.map((v) => c.names[v]).join("、")}必須在同一個選區`);
    if (!Number.isInteger(d) || (d as number) < 0 || (d as number) > c.seats)
      throw new Error("檔案裡有不存在的選區");
    return d as number;
  });
}

type Point = [number, number];

export interface Drawing {
  /** 每個單位一個圖形，code 是單位索引 */
  shapes: Shapes;
  /** 兩個單位之間的共用界線 */
  shared: { a: number; b: number; lines: Point[][] }[];
}

/** 把界圖的圖形併成單位，並找出單位之間的界線。每個縣市只需算一次。 */
export function draw(c: County, villages: Shapes): Drawing {
  const parts: Point[][][][] = c.units.map(() => []);
  const centres: Point[] = [];
  const add = (code: string, centre: Point, polygons: Point[][][]) => {
    const i = c.map[code];
    if (i === undefined) return;
    parts[i]?.push(...polygons);
    centres[i] ??= centre;
  };
  for (const f of villages.features)
    add(f.properties.code, f.properties.c, f.geometry.coordinates as Point[][][]);
  for (const [code, e] of Object.entries(c.extra)) add(code, e.c, e.p);

  const owner = new Map<string, number>();
  const shared = new Map<string, Drawing["shared"][number]>();
  parts.forEach((polygons, i) => {
    for (const ring of polygons.flat())
      for (let k = 1; k < ring.length; k++) {
        const [p, q] = [ring[k - 1] as Point, ring[k] as Point];
        const [s, t] = [`${p}`, `${q}`];
        const key = s < t ? `${s};${t}` : `${t};${s}`;
        const j = owner.get(key);
        if (j === undefined) owner.set(key, i);
        else if (j !== i) {
          const pair = `${Math.min(i, j)}-${Math.max(i, j)}`;
          const at = shared.get(pair);
          if (at) at.lines.push([p, q]);
          else shared.set(pair, { a: j, b: i, lines: [[p, q]] });
        }
      }
  });
  return {
    shapes: {
      type: "FeatureCollection",
      // 補上的小里與周圍圖形可能略有重疊，排在後面才會畫在上層
      features: parts
        .map((coordinates, i) => ({
          type: "Feature" as const,
          properties: { code: String(i), c: centres[i] ?? [0, 0] },
          geometry: { type: "MultiPolygon" as const, coordinates },
        }))
        .sort((a, b) => Number(isExtra(c, a)) - Number(isExtra(c, b))) as Shapes["features"],
    },
    shared: [...shared.values()],
  };
}

const isExtra = (c: County, f: { properties: { code: string } }): boolean =>
  c.units[Number(f.properties.code)]?.v.some((v) => v in c.extra) ?? false;

/** 選區編號要標在哪個單位：較大的幾塊各標一次，取最靠近人口重心的單位。 */
export function labelUnits(c: County, drawing: Drawing, check: PlanCheck): [number, number][] {
  const centre: Point[] = [];
  for (const f of drawing.shapes.features) centre[Number(f.properties.code)] = f.properties.c;
  return check.districts.flatMap((d, i) =>
    d.pieces.slice(0, 4).map((piece): [number, number] => {
      const total = piece.reduce((s, u) => s + (c.units[u]?.p ?? 0), 0) || 1;
      const mean = [0, 1].map((k) =>
        piece.reduce((s, u) => s + ((centre[u]?.[k] ?? 0) * (c.units[u]?.p ?? 0)) / total, 0),
      );
      const far = (u: number) =>
        Math.hypot((centre[u]?.[0] ?? 0) - (mean[0] ?? 0), (centre[u]?.[1] ?? 0) - (mean[1] ?? 0));
      return [i + 1, piece.reduce((best, u) => (far(u) < far(best) ? u : best))];
    }),
  );
}
