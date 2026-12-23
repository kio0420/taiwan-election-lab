/** 挑戰模式的純函式。搜尋由 background.worker.ts 執行。 */
import {
  leaderOf,
  partyScore,
  searchEven,
  searchPlans,
  shapeOf,
  tallyPlan,
} from "@election-lab/electoral-engine";
import type { EnsembleOptions } from "./ensemble";
import { type County, graphOf, landOf, type Source, townsOf } from "./plan";

/** even 是人口偏差最小；其他是票源中的代號（政黨或個別無黨籍候選人） */
export type Goal = string;
export const EVEN: Goal = "even";

/** 目前票源中所有拿過票的對象，依得票排列。 */
export function goalsOf(c: County, source: Source): string[] {
  const total = new Map<string, number>();
  for (const votes of c.votes[source])
    for (const [k, n] of Object.entries(votes)) total.set(k, (total.get(k) ?? 0) + n);
  return [...total].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/** 領先的選區數，或最大人口偏差（%）。 */
export function resultOf(c: County, source: Source, goal: Goal, plan: readonly number[]): number {
  if (goal === EVEN) return shapeOf(landOf(c), plan, townsOf(c)).deviation;
  return tallyPlan(plan, c.votes[source], c.seats).filter((v) => leaderOf(v).key === goal).length;
}

export function search(
  c: County,
  source: Source,
  goal: Goal,
  { seed, limit, keepTowns }: EnsembleOptions,
  onProgress: (part: number) => void = () => {},
): number[] {
  const graph = graphOf(c);
  const options = { seed, maxDeviation: limit, ...(keepTowns && { towns: townsOf(c) }) };
  const { plan } =
    goal === EVEN
      ? searchEven(graph, options, undefined, onProgress)
      : searchPlans(
          graph,
          options,
          partyScore(c.votes[source], c.seats, goal),
          undefined,
          onProgress,
        );
  return [...plan];
}
