/** 自動產生一批選區圖並計算分布。純函式，由 background.worker.ts 在背景執行。 */
import {
  Generator,
  leaderOf,
  type Shape,
  shapeOf,
  tallyPlan,
} from "@election-lab/electoral-engine";
import { type County, graphOf, landOf, type Source, townsOf } from "./plan";

/** 每條起點各自從頭切一張圖再逐步變化；起點多、間隔取樣，結果才不會被單一起點帶著走。 */
export const CHAINS = 50;
export const PER_CHAIN = 20;
export const EVERY = 5;
export const TOTAL = CHAINS * PER_CHAIN;

export interface EnsembleOptions {
  seed: number;
  limit: number;
  keepTowns: boolean;
}

export interface Ensemble {
  options: EnsembleOptions;
  /** 每張圖一列，長度是單位數 */
  plans: Uint8Array[];
  /** 每張圖各選區的領先者；同票是 null */
  leaders: Record<Source, (string | null)[][]>;
  shapes: Shape[];
}

export function ensemble(
  c: County,
  options: EnsembleOptions,
  onProgress: (part: number) => void = () => {},
  chains = CHAINS,
): Ensemble {
  const graph = graphOf(c);
  const land = landOf(c);
  const towns = townsOf(c);
  const out: Ensemble = {
    options,
    plans: [],
    leaders: { ly_party: [], ly_district: [] },
    shapes: [],
  };
  for (let chain = 0; chain < chains; chain++) {
    const generator = new Generator(graph, {
      seed: options.seed * 1000 + chain,
      maxDeviation: options.limit,
      ...(options.keepTowns && { towns }),
    });
    for (let i = 0; i < PER_CHAIN; i++) {
      for (let k = 1; k < EVERY; k++) generator.step();
      const plan = generator.step();
      out.plans.push(Uint8Array.from(plan));
      out.shapes.push(shapeOf(land, plan, towns));
      for (const source of ["ly_party", "ly_district"] as const)
        out.leaders[source].push(
          tallyPlan(plan, c.votes[source], c.seats).map((v) => leaderOf(v).key),
        );
    }
    onProgress((chain + 1) / chains);
  }
  return out;
}

export interface Bin {
  /** 領先的選區數 */
  count: number;
  /** 哪幾張圖 */
  plans: number[];
}

/** 某黨領先選區數的分布。include 是一定要列出的數值，例如現行選區。 */
export function distribution(
  leaders: readonly (string | null)[][],
  key: string,
  include: readonly number[],
): Bin[] {
  const counts = leaders.map((l) => l.filter((k) => k === key).length);
  const all = [...counts, ...include];
  const low = Math.min(...all);
  return Array.from({ length: Math.max(...all) - low + 1 }, (_, i) => ({
    count: low + i,
    plans: counts.flatMap((n, at) => (n === low + i ? [at] : [])),
  }));
}

export function summary(values: readonly number[]): { low: number; middle: number; high: number } {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    low: sorted[0] ?? 0,
    middle: sorted[Math.floor(sorted.length / 2)] ?? 0,
    high: sorted.at(-1) ?? 0,
  };
}
