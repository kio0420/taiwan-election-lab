/** 雙地圖比較的純函式。 */

import {
  type Cell,
  type Contest,
  type Metric,
  type Option,
  partyVotes,
  share,
  type Tally,
  turnout,
  type View,
  YEARS,
} from "./model";
import {
  nature,
  pctOf,
  type Row,
  ran,
  rowOf,
  type Town,
  turnoutOf,
  CONTESTS as VILLAGE_CONTESTS,
} from "./profile";

/** 一邊的數字；note 說明換算或不能比較的原因。 */
export interface Side {
  value: number | null;
  party?: number | null;
  note: string;
}
export interface Compared {
  code: string;
  name: string;
  a: Side;
  b: Side;
}

/** 開啟並排時預設和同類的前一次選舉比較，沒有前一次就用後一次。圖 A 較早，差距才是變化量。 */
export function sideBySide(
  year: number,
  contest: string,
): Pick<View, "year" | "contest" | "year2" | "contest2"> {
  const first = YEARS.includes(year - 4) ? year - 4 : year;
  return { year: first, contest, year2: first + 4, contest2: contest };
}

const leader = (votes: Iterable<[number, number]>): number | null => {
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1]);
  return first && first[1] !== second?.[1] ? first[0] : null;
};

export function sideOfCell(
  cell: Cell | undefined,
  options: Option[],
  metric: Metric,
  party: number,
  reason: Record<string, string>,
): Side {
  if (cell?.kind !== "ok") return { value: null, note: reason[cell?.kind ?? "none"] ?? "" };
  const t: Tally = cell.tally;
  const votes = partyVotes(t, options);
  if (metric === "leader") return { value: null, party: leader(votes), note: "" };
  if (metric === "turnout") return { value: turnout(t), note: "" };
  const n = votes.get(party) ?? 0;
  return { value: metric === "votes" ? n : share(n, t), note: "" };
}

const sideOfRow = (row: Row, metric: Metric, party: number, note: string): Side => {
  if (metric === "leader")
    return {
      value: null,
      party: leader(Object.entries(row[4]).map(([p, n]) => [Number(p), n])),
      note,
    };
  if (metric === "turnout") return { value: turnoutOf(row), note };
  return { value: metric === "votes" ? (row[4][party] ?? 0) : pctOf(row, party), note };
};

/** 不同年份的村里：兩邊都用換算到 2024 年範圍的數字，不能直接拿同代碼相比。 */
export function compareVillages(
  town: Town,
  sides: [{ year: number; contest: Contest }, { year: number; contest: Contest }],
  metric: Metric,
  party: number,
): Compared[] {
  return Object.entries(town.villages).map(([code, v]) => {
    const [a, b] = sides.map(({ year, contest }): Side => {
      const row = rowOf(v, year, contest.id);
      const note = nature(v.years[year], contest.id);
      if (!row) return { value: null, note };
      if ((metric === "share" || metric === "votes") && !ran(town, year, contest.id, party))
        return { value: null, note: "未參選" };
      return sideOfRow(row, metric, party, note);
    }) as [Side, Side];
    return { code, name: v.name, a, b };
  });
}

/** 村里檔案涵蓋的選舉才能跨年份比較；原住民選舉沒有換算。 */
export const convertible = (contest: string): boolean => Object.hasOwn(VILLAGE_CONTESTS, contest);

/** 差距＝B 減 A。得票率與投票率是百分點，得票數是票數。 */
export const difference = (row: Compared): number | null =>
  row.a.value === null || row.b.value === null ? null : row.b.value - row.a.value;
