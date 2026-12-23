import { allocate, percentUnits } from "./allocate";
import { compensate } from "./mmp";
import type { ElectionInput, PartyId, PartySeats, SeatResult, SystemConfig } from "./types";

export * from "./districts";
export * from "./official";
export * from "./recom";
export * from "./search";
export * from "./types";

const sum = (values: Iterable<number>): number => {
  let total = 0;
  for (const n of values) total += n;
  return total;
};

function winnersOf(input: ElectionInput, kind: "district" | "indigenous"): Map<PartyId, number> {
  const out = new Map<PartyId, number>();
  for (const d of input.districts) {
    if (d.kind !== kind) continue;
    for (const [party, n] of Object.entries(d.winners)) out.set(party, (out.get(party) ?? 0) + n);
  }
  return out;
}

function checkConfig(input: ElectionInput, config: SystemConfig): void {
  const counts = { ...config.listSizes, ...input.partyVotes };
  for (const n of [config.listSeats, ...Object.values(counts)]) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`不是有效的數量：${n}`);
  }
  if (!(config.threshold >= 0 && config.threshold <= 1)) throw new RangeError("門檻須介於 0 與 1");
  for (const [kind, expected] of [
    ["district", config.districtSeats],
    ["indigenous", config.indigenousSeats],
  ] as const) {
    const actual = sum(winnersOf(input, kind).values());
    if (actual !== expected) throw new RangeError(`${kind} 當選 ${actual} 人，應為 ${expected}`);
  }
}

/** 達門檻的政黨。得票率先依第 67 條捨入，再與門檻比較。 */
function eligible(input: ElectionInput, threshold: number): Map<PartyId, number> {
  const total = sum(Object.values(input.partyVotes));
  const limit = Math.round(threshold * 1_000_000);
  return new Map(
    Object.entries(input.partyVotes).filter(([, n]) => n > 0 && percentUnits(n, total) >= limit),
  );
}

/** Gallagher 指數：√(½ Σ(得票率 − 席次率)²)，單位為百分點。 */
export function gallagher(votes: Record<PartyId, number>, seats: Record<PartyId, number>): number {
  const allVotes = sum(Object.values(votes));
  const allSeats = sum(Object.values(seats));
  if (!allVotes || !allSeats) return 0;
  let squares = 0;
  for (const party of new Set([...Object.keys(votes), ...Object.keys(seats)])) {
    const gap = ((votes[party] ?? 0) / allVotes - (seats[party] ?? 0) / allSeats) * 100;
    squares += gap * gap;
  }
  return Math.sqrt(squares / 2);
}

/** 依設定計算席次。純函式：同樣輸入必得同樣輸出。 */
export function computeSeats(input: ElectionInput, config: SystemConfig): SeatResult {
  checkConfig(input, config);
  const district = winnersOf(input, "district");
  const indigenous = winnersOf(input, "indigenous");
  const qualified = eligible(input, config.threshold);
  const names = [...qualified]
    .sort((a, b) => b[1] - a[1])
    .map(([p]) => `{${p}}`)
    .join("、");
  const trace = [
    `政黨票門檻 ${Number((config.threshold * 100).toFixed(4))}%，達到門檻的政黨：${names || "無"}`,
  ];

  const allocation =
    config.type === "mmp"
      ? compensate(
          qualified,
          district,
          config.districtSeats + config.listSeats,
          config.formula,
          config.overhang ?? "keep",
        )
      : {
          ...allocate(qualified, config.listSeats, config.formula),
          listSeats: config.listSeats,
          overhang: {},
        };
  trace.push(...allocation.trace);
  const list = "list" in allocation ? allocation.list : allocation.seats;

  for (const [party, n] of list) {
    const size = config.listSizes ? (config.listSizes[party] ?? 0) : n;
    if (size < n) {
      trace.push(`{${party}} 名單只有 ${size} 人，${n - size} 席視同缺額`);
      list.set(party, size);
    }
  }

  const seats: Record<PartyId, PartySeats> = {};
  for (const party of new Set([
    ...Object.keys(input.partyVotes),
    ...district.keys(),
    ...indigenous.keys(),
  ])) {
    const own = {
      district: district.get(party) ?? 0,
      indigenous: indigenous.get(party) ?? 0,
      list: list.get(party) ?? 0,
    };
    seats[party] = { ...own, total: own.district + own.indigenous + own.list };
  }
  const totals = Object.fromEntries(Object.entries(seats).map(([p, s]) => [p, s.total]));
  return {
    seats,
    overhang: allocation.overhang,
    gallagherIndex: gallagher(input.partyVotes, totals),
    vacantListSeats: allocation.listSeats - allocation.undecided - sum(list.values()),
    ties: allocation.ties,
    undecidedSeats: allocation.undecided,
    trace,
  };
}
