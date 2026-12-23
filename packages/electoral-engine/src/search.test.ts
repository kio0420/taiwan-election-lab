import { describe, expect, it } from "vitest";
import { checkPlan, leaderOf, tallyPlan, toGraph } from "./districts";
import { Generator } from "./recom";
import { partyScore, searchEven, searchPlans } from "./search";

// 6×6 方格，4 個選區。甲在左半較強，乙在右半較強，兩黨總票數相同。
const W = 6;
const edges: [number, number][] = [];
for (let i = 0; i < W * W; i++) {
  if (i % W < W - 1) edges.push([i, i + 1]);
  if (i < W * (W - 1)) edges.push([i, i + W]);
}
const people = Array.from({ length: W * W }, (_, i) => 90 + ((i * 13) % 21));
const graph = toGraph(people, edges, 4);
const votes = people.map((_, i) => (i % W < W / 2 ? { a: 60, b: 40 } : { a: 40, b: 60 }));
const options = { seed: 1, maxDeviation: 15 };
const led = (plan: readonly number[], key: string) =>
  tallyPlan(plan, votes, 4).filter((v) => leaderOf(v).key === key).length;
const small = { starts: 2, bursts: 30, length: 5 };

describe("挑戰模式的搜尋", () => {
  it("對稱的選票下，兩黨都能找到比一半多的圖，而且都合法", () => {
    for (const key of ["a", "b"]) {
      const { plan, score } = searchPlans(graph, options, partyScore(votes, 4, key), small);
      expect(checkPlan(graph, plan, 15).valid).toBe(true);
      expect(led(plan, key)).toBeGreaterThan(2);
      expect(Math.floor(score)).toBe(led(plan, key));
    }
  });

  it("結果可重現，並回報進度到 1", () => {
    const seen: number[] = [];
    const go = (f?: (n: number) => void) =>
      searchPlans(graph, options, partyScore(votes, 4, "a"), small, f);
    expect(go((n) => seen.push(n))).toEqual(go());
    expect(seen.at(-1)).toBe(1);
  });

  it("沒有票的政黨得 0 區，不會出錯", () => {
    const { plan } = searchPlans(graph, options, partyScore(votes, 4, "z"), small);
    expect(led(plan, "z")).toBe(0);
  });

  it("人口偏差比隨機起始圖小，且仍合法", () => {
    const start = checkPlan(graph, new Generator(graph, options).current(), 15);
    const found = searchEven(graph, options, { starts: 2, steps: 500 });
    const check = checkPlan(graph, found.plan, 15);
    const worst = (c: typeof check) => Math.max(...c.districts.map((d) => Math.abs(d.deviation)));
    expect(check.valid).toBe(true);
    expect(worst(check)).toBeCloseTo(-found.score);
    expect(worst(check)).toBeLessThan(worst(start));
    expect(worst(check)).toBeLessThan(2);
  });
});
