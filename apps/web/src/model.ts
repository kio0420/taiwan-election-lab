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
  /** 投票所名稱與地址；沒有公布的年份為 null */
  p: string | null;
  a: string | null;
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

/** 選舉區範圍：全國、縣市、縣市內的選區、鄉鎮市區 */
export type Scope = "nation" | "county" | "area" | "town";

export interface Contest {
  id: string;
  name: string;
  scope: Scope;
  /** 投票日與當年其他選舉不同的縣市 */
  dates: Record<string, string>;
  options: Option[];
}

export interface Meta {
  year: number;
  contests: Contest[];
  parties: Record<string, string>;
  areas: Record<string, string>;
  /** 界圖沒有對應圖形的村里 */
  noShape: string[];
  /** 由哪些圖形組成；和自己的代碼相同時省略 */
  shapes: Record<string, string[]>;
  /** 邊界與舊界圖明顯不同，且查不到調整紀錄的村里 */
  unsure: string[];
}

export const YEARS = [2026, 2024, 2022, 2020, 2018, 2016, 2014, 2012, 2010];

/** 當時直轄市以外的縣市 2009 年 12 月投票，直轄市 2010 年 11 月投票，合成一屆 */
export const yearLabel = (year: number): string => (year === 2010 ? "2009／2010" : `${year}`);

/** 選單用的短名稱 */
export const yearName = (year: number): string =>
  `${yearLabel(year)} ${year % 4 === 0 ? "總統與立委" : "地方選舉"}`;

export const yearTitle = (year: number): string =>
  `${yearLabel(year)} 年${year % 4 === 0 ? "總統與立法委員" : "地方公職人員"}選舉`;

/** 有值；或不顯示得票率的原因 */
export type Cell =
  { kind: "ok"; tally: Tally } | { kind: "merged" } | { kind: "few" } | { kind: "none" };

/** 原住民選舉在小區域的有效票低於這個數字時不顯示，避免推測個別選民。 */
export const MIN_VALID = 10;

const isIndigenous = (contest: string) => /_(lowland|highland)$/.test(contest);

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
  year: number;
  contest: string;
  metric: Metric;
  party: number;
  area: string;
  dots: boolean;
  /** 並排比較的另一次選舉；year2 為 0 表示只有一張地圖 */
  year2: number;
  contest2: string;
}

export const DEFAULT_VIEW: View = {
  year: 2024,
  contest: "president",
  metric: "leader",
  party: 0,
  area: "",
  dots: false,
  year2: 0,
  contest2: "",
};

export function parseHash(hash: string): View {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const metric = q.get("m") ?? "";
  const area = q.get("a") ?? "";
  const year = Number(q.get("y"));
  const year2 = Number(q.get("y2"));
  return {
    year: YEARS.includes(year) ? year : DEFAULT_VIEW.year,
    contest: q.get("c") ?? DEFAULT_VIEW.contest,
    metric: Object.hasOwn(METRICS, metric) ? (metric as Metric) : DEFAULT_VIEW.metric,
    party: Number(q.get("p")) || 0,
    area: /^(\d{5}|\d{8}|\d{11})$/.test(area) ? area : "",
    dots: q.get("d") === "1",
    year2: YEARS.includes(year2) ? year2 : 0,
    contest2: YEARS.includes(year2) ? (q.get("c2") ?? "") : "",
  };
}

export function toHash(v: View): string {
  const q = new URLSearchParams({ y: String(v.year), c: v.contest, m: v.metric });
  if (v.party) q.set("p", String(v.party));
  if (v.area) q.set("a", v.area);
  if (v.dots) q.set("d", "1");
  if (v.year2) {
    q.set("y2", String(v.year2));
    q.set("c2", v.contest2);
  }
  return `#${q}`;
}

/** 投票日與當年其他縣市不同時的說明；county 有值時只看該縣市。 */
export function dateNotes(meta: Meta, contest: Contest, county: string): string[] {
  const all = Object.entries(contest.dates);
  const shown = all.filter(([code]) => !county || code === county);
  if (meta.year === 2010 && !county && shown.length)
    return [
      contest.id === "township"
        ? `${contest.name}選舉的投票日是 2009-12-05，直轄市沒有這項選舉。`
        : `${contest.name}選舉分兩次投票：臺北、新北、臺中、臺南、高雄是 2010-11-27，其他 ${all.length} 個縣市是 2009-12-05。全國合計是兩次相加。`,
    ];
  return shown.map(([code, date]) =>
    meta.year === 2010
      ? `${meta.areas[code]}的投票日是 ${date}。`
      : `${meta.areas[code]}的${contest.name}選舉是重行選舉，投票日為 ${date}。`,
  );
}
