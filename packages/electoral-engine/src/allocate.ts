import type { Formula, PartyId } from "./types";

export interface Allocation {
  seats: Map<PartyId, number>;
  ties: PartyId[][];
  undecided: number;
  trace: string[];
}

/** 四捨五入的整數除法。用整數運算，避免浮點誤差影響同票判斷。 */
const divideRounded = (a: number, b: number): number => Math.floor((a * 2 + b) / (b * 2));

/** 百分比到小數第 4 位，以 0.0001% 為單位的整數；格式同中選會的 51.2322。 */
export const percentUnits = (votes: number, total: number): number =>
  divideRounded(votes * 1_000_000, total);

const fixed4 = (units: number): string => (units / 10_000).toFixed(4);

/**
 * 整數席次＋最大餘數，依《公職人員選舉罷免法》第 67 條：
 * 比率與積數算到小數第 4 位，第 5 位四捨五入；剩餘數相同時須抽籤，這裡只回報、不決定。
 */
function largestRemainder(votes: [PartyId, number][], seats: number): Allocation {
  const total = votes.reduce((s, [, n]) => s + n, 0);
  const rows = votes.map(([party, n]) => {
    const share = percentUnits(n, total);
    const quota = divideRounded(seats * share, 100); // 以 0.0001 席為單位
    return { party, share, quota, whole: Math.floor(quota / 10_000), rest: quota % 10_000 };
  });
  const result = new Map(rows.map((r) => [r.party, r.whole]));
  const trace = rows.map(
    (r) =>
      `{${r.party}}：${seats} 席 × ${fixed4(r.share)}% = ${fixed4(r.quota)}，先得 ${r.whole} 席，剩餘數 ${fixed4(r.rest)}`,
  );
  const ties: PartyId[][] = [];
  let left = seats - rows.reduce((s, r) => s + r.whole, 0);
  rows.sort((a, b) => b.rest - a.rest);
  for (let i = 0; i < rows.length && left > 0; ) {
    const rest = rows[i]?.rest;
    const group = rows.filter((r) => r.rest === rest).map((r) => r.party);
    if (group.length > left) {
      ties.push(group);
      trace.push(
        `${group.map((p) => `{${p}}`).join("、")} 剩餘數相同，剩下 ${left} 席依法須抽籤決定`,
      );
      break;
    }
    for (const party of group) result.set(party, (result.get(party) ?? 0) + 1);
    trace.push(`剩餘數較大者再得 1 席：${group.map((p) => `{${p}}`).join("、")}`);
    left -= group.length;
    i += group.length;
  }
  return { seats: result, ties, undecided: left, trace };
}

/**
 * 最高均數法：每席給「得票 ÷ 除數」最大的政黨。
 * 除數：頓特 1、2、3…；聖拉葛 1、3、5…。用交叉相乘比較，沒有捨入。
 */
function highestAverages(
  votes: [PartyId, number][],
  seats: number,
  divisor: (won: number) => number,
): Allocation {
  const rows = votes.map(([party, n]) => ({ party, votes: n, won: 0 }));
  const ties: PartyId[][] = [];
  let left = seats;
  while (left > 0) {
    let top: typeof rows = [];
    for (const row of rows) {
      const best = top[0];
      const gap = best ? row.votes * divisor(best.won) - best.votes * divisor(row.won) : 1;
      if (gap > 0) top = [row];
      else if (gap === 0) top.push(row);
    }
    if (top.length > left) {
      ties.push(top.map((r) => r.party));
      break;
    }
    for (const row of top) row.won++;
    left -= top.length;
  }
  const trace = rows.map(
    (r) =>
      `{${r.party}}：${r.votes.toLocaleString("en-US")} 票，得 ${r.won} 席；下一席的均數是 ${r.votes.toLocaleString("en-US")} ÷ ${divisor(r.won)} = ${(r.votes / divisor(r.won)).toFixed(1)}`,
  );
  for (const group of ties) {
    trace.push(`${group.map((p) => `{${p}}`).join("、")} 均數相同，剩下 ${left} 席須抽籤決定`);
  }
  return { seats: new Map(rows.map((r) => [r.party, r.won])), ties, undecided: left, trace };
}

/** 依得票分配席次。votes 只能放有資格分配的政黨。 */
export function allocate(votes: Map<PartyId, number>, seats: number, formula: Formula): Allocation {
  const entries = [...votes].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length || seats <= 0) {
    return { seats: new Map(), ties: [], undecided: 0, trace: [] };
  }
  switch (formula) {
    case "largest_remainder_hare":
      return largestRemainder(entries, seats);
    case "dhondt":
      return highestAverages(entries, seats, (won) => won + 1);
    case "sainte_lague":
      return highestAverages(entries, seats, (won) => won * 2 + 1);
  }
}
