import { checkPlan } from "@election-lab/electoral-engine";
import { describe, expect, it } from "vitest";
import { distribution, ensemble, PER_CHAIN, summary } from "./ensemble";
import { type County, graphOf } from "./plan";

// 合成縣市：6×4 方格，左半偏甲黨、右半偏乙黨。
const cells = Array.from({ length: 24 }, (_, i) => i);
const c: County = {
  ...{ county: "10004", name: "測試縣", year: 2024, seats: 3, stamp: "x", towns: {}, names: {} },
  units: cells.map((i) => ({ v: [`100040${i % 6 < 3 ? "10" : "20"}${i}`], d: 1, p: 100 })),
  edges: cells.flatMap((i): [number, number][] => [
    ...(i % 6 < 5 ? [[i, i + 1] as [number, number]] : []),
    ...(i < 18 ? [[i, i + 6] as [number, number]] : []),
  ]),
  ...{ bridges: [], links: [], map: {}, extra: {}, labels: {} },
  votes: {
    ly_party: cells.map((i) => (i % 6 < 3 ? { "1": 60, "16": 40 } : { "1": 30, "16": 70 })),
    ly_district: cells.map(() => ({ "1": 50, "16": 50 })),
  },
};
const options = { seed: 2, limit: 15, keepTowns: true };

describe("分布", () => {
  const result = ensemble(c, options, undefined, 3);

  it("每張圖都合法，且各項結果一一對應", () => {
    expect(result.plans).toHaveLength(3 * PER_CHAIN);
    for (const p of result.plans) expect(checkPlan(graphOf(c), [...p], 15).valid).toBe(true);
    expect(result.shapes).toHaveLength(3 * PER_CHAIN);
    expect(result.leaders.ly_party.every((l) => l.length === 3)).toBe(true);
  });

  it("相同設定可重現", () => {
    expect(ensemble(c, options, undefined, 3)).toEqual(result);
  });

  it("各長條加起來是全部的圖，並列出指定的數值", () => {
    const bins = distribution(result.leaders.ly_party, "1", [3]);
    expect(bins.flatMap((b) => b.plans).sort((a, b) => a - b)).toEqual(
      result.plans.map((_, i) => i),
    );
    expect(bins.at(-1)?.count).toBe(3);
  });

  it("同票不算任何一黨領先", () => {
    expect(distribution(result.leaders.ly_district, "1", [])).toEqual([
      { count: 0, plans: result.plans.map((_, i) => i) },
    ]);
  });

  it("回報進度", () => {
    const seen: number[] = [];
    ensemble(c, options, (n) => seen.push(n), 2);
    expect(seen).toEqual([PER_CHAIN, 2 * PER_CHAIN]);
  });

  it("摘要取最小、中位、最大", () => {
    expect(summary([5, 1, 3])).toEqual({ low: 1, middle: 3, high: 5 });
  });
});
