import { checkPlan } from "@election-lab/electoral-engine";
import { describe, expect, it } from "vitest";
import type { Shapes } from "./MapView";
import {
  type County,
  decodePlan,
  draw,
  encodePlan,
  fromFile,
  graphOf,
  isDraw,
  labelUnits,
  officialPlan,
  parseDraw,
  problemsOf,
  renumber,
  toDrawHash,
  toFile,
} from "./plan";

// 合成縣市：四個並排的里，第三個單位綁了兩個里。
const square = (x: number): [number, number][] => [
  [x, 0],
  [x, 1],
  [x + 1, 1],
  [x + 1, 0],
  [x, 0],
];
const c: County = {
  county: "10004",
  name: "測試縣",
  year: 2024,
  seats: 2,
  stamp: "abc",
  towns: { "10004010": "甲鄉" },
  names: { a: "一里", b: "二里", c: "三里", d: "四里" },
  units: [
    { v: ["a"], d: 1, p: 100 },
    { v: ["b"], d: 1, p: 100 },
    { v: ["c", "d"], d: 2, p: 200, why: "共用投票所" },
  ],
  edges: [
    [0, 1],
    [1, 2],
  ],
  bridges: [],
  links: [],
  map: { a: 0, b: 1, c: 2, d: 2 },
  extra: { d: { c: [3.5, 0.5], p: [[square(3)]] } },
  labels: {},
  votes: { ly_party: [], ly_district: [] },
};
const villages: Shapes = {
  type: "FeatureCollection",
  features: ["a", "b", "c", "old"].map((code, x) => ({
    type: "Feature",
    properties: { code, c: [x + 0.5, 0.5] },
    geometry: { type: "MultiPolygon", coordinates: [[square(x)]] },
  })),
};
const check = (plan: number[], limit = 15) => checkPlan(graphOf(c), plan, limit);

describe("網址", () => {
  it("選區圖可還原，連續相同的合寫", () => {
    const plan = [1, 1, 1, 2, 0, 0, 12];
    expect(encodePlan(plan)).toBe("3ab2_l");
    expect(decodePlan("3ab2_l", 7, 12)).toEqual(plan);
  });

  it("長度不符、選區不存在或格式錯誤時不採用", () => {
    for (const bad of ["", "3a", "9999a", "3ab2_m", "3ab2_l!", "0a3ab2_"])
      expect(decodePlan(bad, 7, 12)).toBeNull();
  });

  it("設定可還原，無效值改用預設", () => {
    const view = {
      county: "65000",
      source: "ly_district",
      limit: 10,
      stamp: "x",
      plan: "3ab",
      seed: 42,
      keepTowns: false,
      goal: "i2",
    } as const;
    expect(isDraw(toDrawHash(view))).toBe(true);
    expect(parseDraw(toDrawHash(view))).toEqual(view);
    expect(parseDraw("#draw&c=toString&l=99&o=toString")).toMatchObject({
      county: "10004",
      limit: 15,
      seed: 1,
      keepTowns: true,
      goal: "",
    });
  });
});

describe("匯出與讀入", () => {
  it("合法的選區圖標為有效，讀回後相同", () => {
    const { name, text } = toFile(c, officialPlan(c), check([1, 1, 2]), 15);
    expect(name).not.toContain("草稿");
    expect(JSON.parse(text)).toMatchObject({ valid: true, problems: [] });
    expect(JSON.parse(text).villages).toEqual({ a: 1, b: 1, c: 2, d: 2 });
    expect(fromFile(text, c)).toEqual([1, 1, 2]);
  });

  it.each([
    ["遺漏村里", [1, 1, 0]],
    ["不連續", [2, 1, 2]],
    ["人口偏差", [1, 2, 2]],
    ["空選區", [1, 1, 1]],
  ])("%s時只能存成草稿", (_, plan) => {
    const result = check(plan);
    expect(problemsOf(c, result, 15).length).toBeGreaterThan(0);
    const { name, text } = toFile(c, plan, result, 15);
    expect(name).toContain("草稿");
    expect(JSON.parse(text).valid).toBe(false);
    expect(fromFile(text, c)).toEqual(plan);
  });

  it("不採信檔案自稱有效，並拒絕不合的內容", () => {
    const good = JSON.parse(toFile(c, [2, 1, 2], check([2, 1, 2]), 15).text);
    expect(check(fromFile(JSON.stringify({ ...good, valid: true }), c)).valid).toBe(false);
    const withVillages = (villages: object) => JSON.stringify({ ...good, villages });
    expect(() => fromFile("{", c)).toThrow("不是選區圖");
    expect(() => fromFile("null", c)).toThrow("不是選區圖");
    expect(() => fromFile(JSON.stringify({ ...good, county: "65000" }), c)).toThrow("新北市");
    expect(() => fromFile(withVillages({ a: 1 }), c)).toThrow("村里");
    expect(() => fromFile(withVillages({ a: 1, b: 1, c: 1, d: 2 }), c)).toThrow("同一個選區");
    expect(() => fromFile(withVillages({ a: 9, b: 1, c: 1, d: 1 }), c)).toThrow("不存在");
  });
});

it("重新編號只改號碼，沿用重疊最多的現行選區", () => {
  expect(renumber(c, [2, 2, 1])).toEqual([1, 1, 2]);
  expect(renumber(c, [2, 1, 1])).toEqual([1, 2, 2]);
  expect(renumber(c, [2, 2, 0])).toEqual([1, 1, 0]);
});

describe("圖形", () => {
  const drawing = draw(c, villages);
  it("村里併成單位，不屬於任何單位的舊圖形略過", () => {
    expect(drawing.shapes.features.map((f) => f.properties.code)).toEqual(["0", "1", "2"]);
    expect(drawing.shapes.features[2]?.geometry.coordinates).toHaveLength(2);
  });
  it("找出單位之間的共用界線，單位內部不算", () => {
    expect(drawing.shared.map(({ a, b }) => [a, b])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });
  it("分成兩塊的選區兩塊都標編號", () => {
    expect(labelUnits(c, drawing, check([2, 1, 2])).map(([d]) => d)).toEqual([1, 2, 2]);
  });
});
