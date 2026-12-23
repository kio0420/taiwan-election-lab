import { type Allocation, allocate } from "./allocate";
import type { Formula, Overhang, PartyId } from "./types";

/** 補償席次的總額上限，避免極低門檻讓國會無限擴大。 */
export const MAX_HOUSE = 2000;

export interface Compensation {
  list: Map<PartyId, number>;
  overhang: Record<PartyId, number>;
  /** 原定可分配的不分區席次，加上超額與補償後實際開放的席次 */
  listSeats: number;
  ties: PartyId[][];
  undecided: number;
  trace: string[];
}

const label = (parties: Iterable<PartyId>) => [...parties].map((p) => `{${p}}`).join("、");

/**
 * 聯立制：政黨票決定區域＋不分區的總席次，扣掉已當選的區域席次，剩下由不分區補足。
 * 未達門檻的政黨與無黨籍保留區域當選席次，並從總額中先扣除。
 */
export function compensate(
  qualified: Map<PartyId, number>,
  district: Map<PartyId, number>,
  baseSeats: number,
  formula: Formula,
  mode: Overhang,
): Compensation {
  const won = (party: PartyId) => district.get(party) ?? 0;
  let outside = 0;
  for (const [party, n] of district) if (!qualified.has(party)) outside += n;
  const districtSeats = [...district.values()].reduce((a, b) => a + b, 0);

  const target = baseSeats - outside;
  const first = allocate(qualified, target, formula);
  const trace = [
    `以政黨票分配 ${target} 席（區域加不分區共 ${baseSeats} 席，先扣除未參與分配者當選的區域 ${outside} 席）`,
    ...first.trace,
  ];
  const overhang: Record<PartyId, number> = {};
  for (const party of qualified.keys()) {
    const extra = won(party) - (first.seats.get(party) ?? 0);
    if (extra > 0) {
      overhang[party] = extra;
      trace.push(`{${party}} 區域當選 ${won(party)} 席，比應得席次多 ${extra} 席（超額席次）`);
    }
  }

  let final: Allocation = first;
  let house = target;
  const extra = Object.values(overhang).reduce((a, b) => a + b, 0);
  if (extra && mode === "keep") {
    house += extra;
    trace.push(`保留超額席次，總席次增加 ${extra} 席`);
  } else if (extra && mode === "level") {
    house = levelledHouse(qualified, won, target, formula);
    final = allocate(qualified, house, formula);
    trace.push(`補償其他政黨，總席次增加 ${house - target} 席後重新分配`, ...final.trace);
  } else if (extra) {
    final = absorb(qualified, won, target, formula, trace);
  }

  const list = new Map<PartyId, number>();
  for (const party of qualified.keys()) {
    const seats = Math.max(0, (final.seats.get(party) ?? 0) - won(party));
    list.set(party, seats);
    if (seats) {
      trace.push(
        `{${party}} 應得 ${final.seats.get(party)} 席－區域 ${won(party)} 席＝不分區 ${seats} 席`,
      );
    }
  }
  return {
    list,
    overhang,
    listSeats: house + outside - districtSeats,
    ties: final.ties,
    undecided: final.undecided,
    trace,
  };
}

/** 讓每個政黨應得席次都不少於區域當選數的最小總額。 */
function levelledHouse(
  votes: Map<PartyId, number>,
  won: (party: PartyId) => number,
  start: number,
  formula: Formula,
): number {
  const enough = (house: number) => {
    const { seats } = allocate(votes, house, formula);
    return [...votes.keys()].every((p) => (seats.get(p) ?? 0) >= won(p));
  };
  if (formula === "largest_remainder_hare") {
    // 最大餘數可能在總額增加時減少某黨席次，不能用二分搜尋；
    // 但應得席次最多比配額多 1，所以可以從下界開始逐一檢查。
    const total = [...votes.values()].reduce((a, b) => a + b, 0);
    let house = start;
    for (const [p, n] of votes) {
      house = Math.max(house, Math.floor(((won(p) - 1) * total) / n) - 1);
    }
    for (; house <= MAX_HOUSE; house++) if (enough(house)) return house;
  } else if (enough(MAX_HOUSE)) {
    let low = start;
    let high = MAX_HOUSE;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (enough(middle)) high = middle;
      else low = middle + 1;
    }
    return low;
  }
  throw new RangeError(`補償後的總席次會超過 ${MAX_HOUSE} 席，請提高門檻或改用其他處理方式`);
}

/** 總額不變：超額政黨固定在區域當選數，其餘政黨重新分配剩下的席次。 */
function absorb(
  votes: Map<PartyId, number>,
  won: (party: PartyId) => number,
  house: number,
  formula: Formula,
  trace: string[],
): Allocation {
  const rest = new Map(votes);
  const fixed = new Map<PartyId, number>();
  let left = house;
  for (;;) {
    const result = allocate(rest, left, formula);
    const over = [...rest.keys()].filter((p) => won(p) > (result.seats.get(p) ?? 0));
    if (!over.length) {
      return { ...result, seats: new Map([...result.seats, ...fixed]) };
    }
    for (const party of over) {
      fixed.set(party, won(party));
      left -= won(party);
      rest.delete(party);
    }
    trace.push(`總席次不變：${label(over)} 維持區域當選席次，其餘政黨重新分配 ${left} 席`);
    trace.push(...allocate(rest, left, formula).trace);
  }
}
