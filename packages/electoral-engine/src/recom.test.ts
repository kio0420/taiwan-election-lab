import { describe, expect, it } from "vitest";
import { checkPlan, type Plan, toGraph } from "./districts";
import { Generator, random, shapeOf } from "./recom";

/** w×h 方格，每格人口 100 加一點變化。 */
function grid(w: number, h: number, districts: number) {
  const edges: [number, number][] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x + 1 < w) edges.push([i, i + 1]);
      if (y + 1 < h) edges.push([i, i + w]);
    }
  const people = Array.from({ length: w * h }, (_, i) => 100 + ((i * 7) % 11));
  return toGraph(people, edges, districts);
}
const run = (g: ReturnType<typeof grid>, seed: number, steps: number, towns?: string[]) => {
  const generator = new Generator(g, { seed, maxDeviation: 10, ...(towns && { towns }) });
  return Array.from({ length: steps }, (): Plan => generator.step());
};

describe("自動產生選區圖", () => {
  const g = grid(12, 10, 5);

  it("每一張都通過檢查，包括起始圖", () => {
    const first = new Generator(g, { seed: 3, maxDeviation: 10 }).current();
    for (const plan of [first, ...run(g, 3, 300)]) expect(checkPlan(g, plan, 10).valid).toBe(true);
  });

  it("相同種子結果相同，不同種子結果不同", () => {
    expect(run(g, 7, 20)).toEqual(run(g, 7, 20));
    expect(run(g, 7, 20)).not.toEqual(run(g, 8, 20));
  });

  it("亂數序列固定，換瀏覽器或改版時不可變動", () => {
    const next = random(1);
    expect([next(), next(), next()].map((n) => Math.floor(n * 4294967296))).toEqual([
      2693262067, 11749833, 2265367787,
    ]);
  });

  it("會走出不同的選區圖，不會停在原地", () => {
    expect(new Set(run(g, 1, 100).map(String)).size).toBeGreaterThan(90);
  });

  it("設定鄉鎮市區時，切開的較少", () => {
    const towns = Array.from({ length: 120 }, (_, i) => `${Math.floor(i / 12 / 2)}`);
    const splits = (plans: Plan[]) => plans.reduce((s, p) => s + shapeOf(g, p, towns).splits, 0);
    expect(splits(run(g, 5, 200, towns))).toBeLessThan(splits(run(g, 5, 200)) * 0.8);
  });

  it("人口無法平分或圖形不連通時報錯，不會回傳不合格的圖", () => {
    const heavy = toGraph(
      [1000, 1, 1],
      [
        [0, 1],
        [1, 2],
      ],
      2,
    );
    expect(() => new Generator(heavy, { seed: 1, maxDeviation: 15 })).toThrow("找不到");
    const apart = toGraph([1, 1, 1, 1], [[0, 1]], 2);
    expect(() => new Generator(apart, { seed: 1, maxDeviation: 15 })).toThrow("找不到");
    expect(() => new Generator(g, { seed: 1, maxDeviation: 0 })).toThrow(RangeError);
  });

  it("外形指標", () => {
    const small = toGraph(
      [100, 100, 100, 100],
      [
        [0, 1],
        [1, 2],
        [2, 3],
      ],
      2,
    );
    const towns = ["a", "a", "b", "b"];
    expect(shapeOf(small, [1, 1, 2, 2], towns)).toEqual({ deviation: 0, splits: 0, cuts: 1 });
    expect(shapeOf(small, [1, 2, 2, 2], towns)).toEqual({ deviation: 50, splits: 1, cuts: 1 });
    expect(shapeOf(small, [1, 2, 1, 0], towns).cuts).toBe(2);
  });
});
