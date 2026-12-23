/** 純函式與型別：不碰網路與畫面。 */

export type Votes = Record<string, number>;

/** e 選舉人數、c 投票數、v 有效票、i 無效票、r 各選項得票（鍵是 options 的索引） */
export interface Tally {
  e: number;
  c: number;
  v: number;
  i: number;
  r: Votes;
}

export interface Station extends Tally {
  n: string;
  p: string;
  a: string;
  t: string;
  g: string[];
  m: boolean;
}

export interface Option {
  no: number;
  name: string;
  party: number;
  district: string | null;
  seats: number;
}

export interface Contest {
  id: string;
  name: string;
  options: Option[];
}

export interface Meta {
  contests: Contest[];
  parties: Record<string, string>;
  areas: Record<string, string>;
}

/** 有值；或不顯示得票率的原因 */
export type Cell =
  { kind: "ok"; tally: Tally } | { kind: "merged" } | { kind: "few" } | { kind: "none" };

/** 原住民立委在小區域的有效票低於這個數字時不顯示，避免推測個別選民。 */
export const MIN_VALID = 10;

const isIndigenous = (contest: string) => contest === "ly_lowland" || contest === "ly_highland";

export function toCell(contest: string, tally: Tally | undefined): Cell {
  if (!tally) return { kind: "none" };
  if (isIndigenous(contest) && tally.v < MIN_VALID) return { kind: "few" };
  return tally.v ? { kind: "ok", tally } : { kind: "none" };
}

export function sum(items: Tally[]): Tally {
  const total: Tally = { e: 0, c: 0, v: 0, i: 0, r: {} };
  for (const t of items) {
    total.e += t.e;
    total.c += t.c;
    total.v += t.v;
    total.i += t.i;
    for (const [k, n] of Object.entries(t.r)) total.r[k] = (total.r[k] ?? 0) + n;
  }
  return total;
}

/** 村里結果。只要有投票所與其他村里合併計票，整個村里就不顯示得票率。 */
export function villageCells(contest: string, stations: Station[]): Record<string, Cell> {
  const own: Record<string, Station[]> = {};
  const merged = new Set<string>();
  for (const s of stations) {
    for (const code of s.g) {
      if (s.m) merged.add(code);
      else {
        own[code] ??= [];
        own[code].push(s);
      }
    }
  }
  const cells: Record<string, Cell> = {};
  for (const [code, list] of Object.entries(own)) cells[code] = toCell(contest, sum(list));
  for (const code of merged) cells[code] = { kind: "merged" };
  return cells;
}

export function partyVotes(tally: Tally, options: Option[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const [k, n] of Object.entries(tally.r)) {
    const party = options[Number(k)]?.party;
    if (party !== undefined) out.set(party, (out.get(party) ?? 0) + n);
  }
  return out;
}

export interface Group {
  /** 選舉區名稱；全國只有一個選舉區時為 null */
  district: string | null;
  rows: { option: Option; n: number; pct: number }[];
}

/**
 * 候選人依選舉區分組，得票率以該選舉區在此地的有效票為分母。
 * 一個縣市有多個選舉區時，不能用全縣市的有效票當分母。
 */
export function byDistrict(tally: Tally, options: Option[]): Group[] {
  const groups = new Map<string | null, { option: Option; n: number }[]>();
  for (const [k, n] of Object.entries(tally.r)) {
    const option = options[Number(k)];
    if (!option) continue;
    const rows = groups.get(option.district) ?? [];
    rows.push({ option, n });
    groups.set(option.district, rows);
  }
  return [...groups]
    .sort(([a], [b]) => (a ?? "").localeCompare(b ?? "", "zh-TW", { numeric: true }))
    .map(([district, rows]) => {
      const total = rows.reduce((s, r) => s + r.n, 0);
      return {
        district,
        rows: rows.map((r) => ({ ...r, pct: (r.n / total) * 100 })).sort((a, b) => b.n - a.n),
      };
    });
}

/** 得票最多的政黨，以及和第二名差幾個百分點；同票時 party 為 null。 */
export function lead(tally: Tally, options: Option[]): { party: number | null; margin: number } {
  const [first, second] = [...partyVotes(tally, options)].sort((a, b) => b[1] - a[1]);
  if (!first || !tally.v) return { party: null, margin: 0 };
  const gap = first[1] - (second?.[1] ?? 0);
  return { party: gap ? first[0] : null, margin: (gap / tally.v) * 100 };
}

export const share = (n: number, tally: Tally): number => (tally.v ? (n / tally.v) * 100 : 0);
export const turnout = (tally: Tally): number => (tally.e ? (tally.c / tally.e) * 100 : 0);

/** 把 [min, max] 切成最多 5 級的整齊刻度，回傳級距下限。 */
export function breaks(values: number[]): number[] {
  if (!values.length) return [0];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find((s) => (max - min) / s <= 4) ?? 25;
  const digits = step < 1 ? 1 : 0;
  const start = Math.floor(min / step + 1e-9) * step;
  const out: number[] = [];
  for (let i = 0; i < 5 && (i === 0 || start + i * step <= max); i++) {
    out.push(Number((start + i * step).toFixed(digits)));
  }
  return out;
}

export const classOf = (value: number, limits: number[]): number =>
  Math.max(
    0,
    limits.findLastIndex((b) => value >= b),
  );

/** 顏色與白色混合，amount 為原色比例。 */
export function tint(hex: string, amount: number): string {
  const part = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16);
    return Math.round(255 + (c - 255) * amount)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${part(1)}${part(3)}${part(5)}`;
}

export const METRICS = {
  leader: "領先政黨與差距",
  share: "得票率",
  votes: "得票數",
  turnout: "投票率",
} as const;
export type Metric = keyof typeof METRICS;

export interface View {
  contest: string;
  metric: Metric;
  party: number;
  area: string;
  dots: boolean;
}

export const DEFAULT_VIEW: View = {
  contest: "president",
  metric: "leader",
  party: 0,
  area: "",
  dots: false,
};

export function parseHash(hash: string): View {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const metric = q.get("m") ?? "";
  const area = q.get("a") ?? "";
  return {
    contest: q.get("c") ?? DEFAULT_VIEW.contest,
    metric: metric in METRICS ? (metric as Metric) : DEFAULT_VIEW.metric,
    party: Number(q.get("p")) || 0,
    area: /^(\d{5}|\d{8}|\d{11})$/.test(area) ? area : "",
    dots: q.get("d") === "1",
  };
}

export function toHash(v: View): string {
  const q = new URLSearchParams({ c: v.contest, m: v.metric });
  if (v.party) q.set("p", String(v.party));
  if (v.area) q.set("a", v.area);
  if (v.dots) q.set("d", "1");
  return `#${q}`;
}
