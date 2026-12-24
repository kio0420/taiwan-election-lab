/** 村里檔案頁的型別與純函式。資料由 pipeline/publish/village.py 產生。 */

/** [選舉人數, 投票數, 有效票, 無效票, {政黨: 票數}]；換算值可能有小數 */
export type Row = [number, number, number, number, Record<string, number>];
export type Quality = "low" | "medium" | "high";

export interface YearEntry {
  /** same 同一里；converted 由調整前的里換算；unresolved 無法換算 */
  s: "same" | "converted" | "unresolved";
  q?: Quality;
  /** 由哪些舊里、各取多少比例 */
  from?: [string, number][];
  r?: Record<string, Row | "merged">;
}

export interface LogEntry {
  y: [number, number];
  from: string;
  to: string;
  w: number | null;
  m: string;
  q: Quality | null;
  s: string;
}

export interface VillageData {
  name: string;
  years: Record<string, YearEntry>;
  log: LogEntry[];
}

export type Level = "town" | "county" | "nation";

export interface Town {
  areas: Record<string, Record<string, Partial<Record<Level, Row>>>>;
  villages: Record<string, VillageData>;
  parties: Record<string, string>;
}

/** 村里對應與界圖的基準年（docs/DECISIONS.md D036），不是最近一次選舉。 */
export const LATEST = 2024;

export const CONTESTS: Record<string, string> = {
  president: "總統",
  ly_party: "立委：政黨票",
  ly_district: "立委：區域",
  mayor: "縣市長",
  council_district: "縣市議員：區域",
  township: "鄉鎮市長",
};

export const QUALITY: Record<Quality, string> = { low: "低", medium: "中", high: "高" };
export const METHOD: Record<string, string> = {
  exact: "界線相同",
  code_name: "同一里",
  rename: "改名或改代碼",
  merge: "整里併入",
  split_pop: "依人口拆分",
  split_electors: "依選舉人數拆分",
  split_area: "依面積拆分",
  manual: "人工審定",
  keep: "分出新里後的原里",
  separate: "分出新里",
  review: "無法換算",
};

export interface VillageView {
  code: string;
  contest: string;
  year: number;
}

export const isVillage = (hash: string): boolean => /^#?v=\d{11}(&|$)/.test(hash);

export function parseVillage(hash: string): VillageView {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const contest = q.get("c") ?? "";
  return {
    code: q.get("v") ?? "",
    contest: Object.hasOwn(CONTESTS, contest) ? contest : "president",
    year: Number(q.get("y")) || 0,
  };
}

export function toVillageHash(v: VillageView): string {
  const q = new URLSearchParams({ v: v.code, c: v.contest });
  if (v.year) q.set("y", String(v.year));
  return `#${q}`;
}

export const pctOf = (row: Row, party: number | string): number =>
  row[2] ? ((row[4][party] ?? 0) / row[2]) * 100 : 0;
export const turnoutOf = (row: Row): number => (row[0] ? (row[1] / row[0]) * 100 : 0);

/** 這一年這項選舉的數字；沒有、合併計票或無法換算時為 null。 */
export function rowOf(v: VillageData, year: number | string, contest: string): Row | null {
  const row = v.years[year]?.r?.[contest];
  return row && row !== "merged" && row[2] > 0 ? row : null;
}

/** 該黨在所屬鄉鎮有得票才算有參選；沒參選不能寫成 0%。 */
export const ran = (
  town: Town,
  year: number | string,
  contest: string,
  party: number | string,
): boolean => Boolean(town.areas[year]?.[contest]?.town?.[4][party]);

/** 有這項選舉的年份，由舊到新。 */
export const yearsOf = (town: Town, contest: string): number[] =>
  Object.keys(town.areas)
    .filter((y) => town.areas[y]?.[contest])
    .map(Number)
    .sort();

/** 依該里歷年最高得票率排列政黨。 */
export function rankParties(town: Town, v: VillageData, contest: string): number[] {
  const best = new Map<number, number>();
  for (const year of yearsOf(town, contest)) {
    const row = rowOf(v, year, contest);
    if (!row) continue;
    for (const p of Object.keys(row[4]))
      best.set(Number(p), Math.max(best.get(Number(p)) ?? 0, pctOf(row, p)));
  }
  return [...best].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

/** 每個數字旁都要有的資料性質說明；一般情況回傳空字串。 */
export function nature(entry: YearEntry | undefined, contest: string): string {
  if (!entry) return "沒有資料";
  if (entry.s === "unresolved") return "里界變動，無法換算";
  const row = entry.r?.[contest];
  if (row === "merged") return "與其他村里合併計票";
  if (!row) return "沒有這項選舉";
  if (entry.s === "converted") return `換算值，信心${QUALITY[entry.q ?? "low"]}`;
  return entry.q === "low" ? "里界可能不同" : "";
}

/** 百分點差距，帶正負號。 */
export function signed(n: number): string {
  const text = Math.abs(n).toFixed(1);
  if (text === "0.0") return "0.0";
  return `${n > 0 ? "+" : "−"}${text}`;
}

/** 整齊的座標範圍與刻度。zero 為真時從 0 開始。 */
export function axis(values: number[], zero: boolean): number[] {
  if (!values.length) return [0, 50, 100];
  const top = Math.min(100, Math.ceil(Math.max(...values) / 10) * 10) || 10;
  let bottom = zero ? 0 : Math.floor(Math.min(...values) / 10) * 10;
  if (bottom >= top) bottom = top - 10;
  const step = top - bottom > 50 ? 20 : top - bottom > 20 ? 10 : 5;
  const out: number[] = [];
  for (let t = bottom; t < top + step; t += step) out.push(t);
  return out;
}

/** 由選舉地圖的舊村里找到現在的檔案頁。 */
export function successors(
  links: Record<string, Record<string, string[]>>,
  year: number,
  code: string,
): string[] {
  return year === LATEST ? [code] : (links[year]?.[code] ?? [code]);
}
