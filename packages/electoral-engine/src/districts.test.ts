import { describe, expect, it } from "vitest";
import { checkPlan, leaderOf, tallyPlan, toGraph } from "./districts";

// 2×3 方格：0-1-2 / 3-4-5
const EDGES = [
  [0, 1],
  [1, 2],
  [3, 4],
  [4, 5],
  [0, 3],
  [1, 4],
  [2, 5],
] as const;
const graph = toGraph([100, 100, 100, 100, 100, 100], EDGES, 2);

describe("選區圖檢查", () => {
  it("上下兩排各一區：合法", () => {
    const c = checkPlan(graph, [1, 1, 1, 2, 2, 2], 0);
    expect(c.valid).toBe(true);
    expect(c.districts.map((d) => d.deviation)).toEqual([0, 0]);
  });

  it("不連續的選區不合法，即使人口相等", () => {
    const c = checkPlan(graph, [1, 2, 1, 1, 2, 2], 15);
    expect(c.broken).toEqual([1]);
    expect(c.districts[0]?.pieces.map((p) => p.length)).toEqual([2, 1]);
    expect(c.valid).toBe(false);
  });

  it("遺漏村里不合法，平均人口仍以全部人口計算", () => {
    const c = checkPlan(graph, [1, 1, 1, 2, 2, 0], 50);
    expect(c.unassigned).toEqual([5]);
    expect(c.districts[1]?.deviation).toBeCloseTo(-100 / 3);
    expect(c.valid).toBe(false);
  });

  it("空選區不合法", () => {
    const c = checkPlan(graph, [1, 1, 1, 1, 1, 1], 100);
    expect(c.empty).toEqual([2]);
    expect(c.valid).toBe(false);
  });

  it("人口偏差剛好等於上限時合法，超過就不合法", () => {
    const uneven = toGraph([115, 85], [[0, 1]], 2);
    expect(checkPlan(uneven, [1, 2], 15).valid).toBe(true);
    expect(checkPlan(uneven, [1, 2], 14.9).uneven).toEqual([1, 2]);
  });

  it("拒絕不存在的選區、長度不符與無效上限", () => {
    expect(() => checkPlan(graph, [1, 1, 1, 2, 2, 3], 15)).toThrow(RangeError);
    expect(() => checkPlan(graph, [1, 1, 1, 2, 2, 1.5], 15)).toThrow(RangeError);
    expect(() => checkPlan(graph, [1, 2], 15)).toThrow(RangeError);
    expect(() => checkPlan(graph, [1, 1, 1, 2, 2, 2], Number.NaN)).toThrow(RangeError);
  });

  it("重新加總後總票數不變，未指定的不計入任何選區", () => {
    const votes: Record<string, number>[] = [{ a: 3, b: 1 }, { a: 1 }, { b: 5 }];
    expect(tallyPlan([1, 2, 2], votes, 2)).toEqual([
      { a: 3, b: 1 },
      { a: 1, b: 5 },
    ]);
    expect(tallyPlan([1, 0, 2], votes, 2)).toEqual([{ a: 3, b: 1 }, { b: 5 }]);
  });

  it("領先者：同票時沒有領先者", () => {
    expect(leaderOf({ a: 60, b: 40 })).toEqual({ key: "a", share: 60, lead: 20 });
    expect(leaderOf({ a: 5, b: 5 }).key).toBeNull();
    expect(leaderOf({}).key).toBeNull();
  });
});
