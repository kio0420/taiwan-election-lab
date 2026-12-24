import { describe, expect, it } from "vitest";
import {
  breaks,
  byDistrict,
  type Contest,
  classOf,
  dateNotes,
  lead,
  type Meta,
  type Option,
  parseHash,
  type Station,
  sum,
  tint,
  toCell,
  toHash,
  villageCells,
} from "./model";

// 合成數字，只用來測邏輯。
const options: Option[] = [1, 16, 999, 999].map((party, i) => ({
  no: i + 1,
  name: `候選人${i}`,
  party,
  district: null,
  seats: 0,
}));
const station = (n: string, g: string[], r: Record<string, number>, m = false): Station => {
  const v = Object.values(r).reduce((a, b) => a + b, 0);
  return { n, p: "", a: "", t: "", g, m, e: v * 2, c: v + 1, v, i: 1, r };
};

describe("villageCells", () => {
  it("加總同一村里的投票所", () => {
    const cell = villageCells("president", [
      station("1", ["A"], { 0: 10, 1: 5 }),
      station("2", ["A"], { 0: 1 }),
    ]).A;
    expect(cell).toMatchObject({ kind: "ok", tally: { v: 16, r: { 0: 11, 1: 5 } } });
  });

  it("有合併投票所的村里不顯示得票率，即使還有自己的投票所", () => {
    const cells = villageCells("ly_highland", [
      station("1", ["A"], { 0: 50 }),
      station("2", ["A", "B"], { 0: 20 }, true),
    ]);
    expect(cells).toEqual({ A: { kind: "merged" }, B: { kind: "merged" } });
  });
});

it("只在原住民選舉遮蔽過少的票數", () => {
  const few = station("1", ["A"], { 0: 9 });
  expect(toCell("ly_lowland", few).kind).toBe("few");
  expect(toCell("council_highland", few).kind).toBe("few");
  expect(toCell("council_district", few).kind).toBe("ok");
  expect(toCell("president", few).kind).toBe("ok");
  expect(toCell("president", undefined).kind).toBe("none");
});

it("領先以政黨合計計算，同票沒有領先者", () => {
  expect(lead(station("1", [], { 0: 40, 2: 30, 3: 30 }), options)).toEqual({
    party: 999,
    margin: 20,
  });
  expect(lead(station("1", [], { 0: 5, 1: 5 }), options).party).toBeNull();
  expect(lead(sum([]), options).party).toBeNull();
});

it("候選人得票率以所屬選舉區為分母", () => {
  const split = options.map((o, i) => ({ ...o, district: i < 2 ? "第01選區" : "第02選區" }));
  const groups = byDistrict(station("1", [], { 0: 30, 1: 10, 2: 5, 3: 15 }), split);
  expect(groups.map((g) => [g.district, g.rows.map((r) => r.pct)])).toEqual([
    ["第01選區", [75, 25]],
    ["第02選區", [75, 25]],
  ]);
});

it("刻度涵蓋全部數值且不超過 5 級", () => {
  for (const values of [
    [61.2, 78.9],
    [0, 100],
    [3, 3],
    [0.1, 0.4],
    [68, 72.5],
  ]) {
    const b = breaks(values);
    expect(b.length).toBeLessThanOrEqual(5);
    expect(b[0]).toBeLessThanOrEqual(Math.min(...values));
    expect(classOf(Math.max(...values), b)).toBe(b.length - 1);
  }
});

it("網址可還原設定，並忽略不合法的值", () => {
  const view = {
    year: 2020,
    contest: "ly_party",
    metric: "share",
    party: 350,
    area: "65000010",
    dots: true,
    year2: 2016,
    contest2: "president",
  } as const;
  expect(parseHash(toHash(view))).toEqual(view);
  const single = { ...view, year2: 0, contest2: "" };
  expect(parseHash(toHash(single))).toEqual(single);
  expect(parseHash("#y=2024&y2=1999&c2=x")).toMatchObject({ year2: 0, contest2: "" });
  expect(parseHash("#y=1999&m=toString&a=../x&p=abc")).toMatchObject({
    year: 2024,
    metric: "leader",
    area: "",
    party: 0,
  });
});

it("tint", () => {
  expect(tint("#1f5fbf", 1)).toBe("#1f5fbf");
  expect(tint("#000000", 0)).toBe("#ffffff");
});

describe("dateNotes", () => {
  const meta = (year: number): Meta => ({
    year,
    contests: [],
    parties: {},
    areas: { "10004": "甲縣", "10020": "乙市" },
    noShape: [],
    shapes: {},
    unsure: [],
  });
  const contest = (dates: Record<string, string>): Contest => ({
    id: "mayor",
    name: "縣市長",
    scope: "county",
    dates,
    options: [],
  });
  const early = contest({ "10004": "2009-12-05", "10020": "2009-12-05" });

  it("2009／2010 年全國合併成一則，點進縣市才列該縣市", () => {
    expect(dateNotes(meta(2010), early, "")).toHaveLength(1);
    expect(dateNotes(meta(2010), early, "10004")).toEqual(["甲縣的投票日是 2009-12-05。"]);
    expect(dateNotes(meta(2010), early, "63000")).toEqual([]);
  });

  it("其他年份是重行選舉", () => {
    const [note] = dateNotes(meta(2022), contest({ "10020": "2022-12-18" }), "");
    expect(note).toContain("重行選舉");
  });
});
