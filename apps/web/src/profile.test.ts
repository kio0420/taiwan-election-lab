import { describe, expect, it } from "vitest";
import { compareVillages, difference, sideBySide, sideOfCell } from "./comparison";
import type { Contest } from "./model";
import {
  axis,
  isVillage,
  nature,
  parseVillage,
  rankParties,
  rowOf,
  signed,
  successors,
  type Town,
  toVillageHash,
  type VillageData,
} from "./profile";

// 合成數字，只用來測邏輯。
const village: VillageData = {
  name: "甲里",
  log: [],
  years: {
    2016: { s: "unresolved" },
    2020: {
      s: "converted",
      q: "medium",
      from: [["乙里", 0.5]],
      r: { president: [200, 110, 100, 10, { 1: 60, 16: 40 }], ly_party: "merged" },
    },
    2024: { s: "same", r: { president: [200, 110, 100, 10, { 16: 55, 350: 45 }] } },
  },
};
const area = { town: village.years[2024]?.r?.president as never };
const town: Town = {
  villages: { "10000000001": village },
  parties: {},
  areas: {
    2016: { president: area },
    2020: { president: { town: [9, 9, 9, 0, { 1: 5, 16: 4 }] } },
    2024: { president: area },
  },
};
const contest = (id: string): Contest => ({
  id,
  name: id,
  scope: "nation",
  dates: {},
  options: [],
});

describe("村里檔案", () => {
  it("換算、合併與無法換算都有標示", () => {
    expect(nature(village.years[2016], "president")).toContain("無法換算");
    expect(nature(village.years[2020], "president")).toBe("換算值，信心中");
    expect(nature(village.years[2020], "ly_party")).toBe("與其他村里合併計票");
    expect(nature({ s: "same", q: "low", r: village.years[2024]?.r }, "president")).toBe(
      "里界可能不同",
    );
    expect(nature(village.years[2024], "president")).toBe("");
  });

  it("沒有可用數字時不回傳 0", () => {
    expect(rowOf(village, 2016, "president")).toBeNull();
    expect(rowOf(village, 2020, "ly_party")).toBeNull();
    expect(rowOf(village, 2022, "mayor")).toBeNull();
  });

  it("政黨依歷年最高得票率排列", () => {
    expect(rankParties(town, village, "president")).toEqual([1, 16, 350]);
  });

  it("網址可還原", () => {
    const view = { code: "63000010002", contest: "mayor", year: 2018 };
    expect(isVillage(toVillageHash(view))).toBe(true);
    expect(parseVillage(toVillageHash(view))).toEqual(view);
    expect(isVillage("#v=123")).toBe(false);
    expect(parseVillage("#v=63000010002&c=toString").contest).toBe("president");
  });

  it("舊村里連到現在的里", () => {
    const links = { 2020: { a: ["b", "c"] } };
    expect(successors(links, 2020, "a")).toEqual(["b", "c"]);
    expect(successors(links, 2020, "z")).toEqual(["z"]);
    expect(successors(links, 2024, "a")).toEqual(["a"]);
  });

  it("刻度涵蓋所有值", () => {
    for (const values of [[3], [61, 78], [0, 97], [70, 70], []]) {
      const t = axis(values, false);
      expect(t.length).toBeGreaterThan(1);
      for (const v of values) {
        expect(t[0]).toBeLessThanOrEqual(v);
        expect(t.at(-1)).toBeGreaterThanOrEqual(v);
      }
    }
  });

  it("差距帶正負號，四捨五入為零時不帶", () => {
    expect([signed(1.24), signed(-1.26), signed(-0.04)]).toEqual(["+1.2", "−1.3", "0.0"]);
  });
});

describe("雙地圖比較", () => {
  const sides = (a: number, b: number) =>
    [
      { year: a, contest: contest("president") },
      { year: b, contest: contest("president") },
    ] as Parameters<typeof compareVillages>[1];

  it("跨年份使用換算值並標示", () => {
    const [row] = compareVillages(town, sides(2020, 2024), "share", 16);
    expect(row).toMatchObject({ a: { value: 40, note: "換算值，信心中" }, b: { note: "" } });
    expect(row && difference(row)).toBeCloseTo(15);
  });

  it("沒參選或無法換算時不計算差距", () => {
    const [absent] = compareVillages(town, sides(2020, 2024), "share", 350);
    expect(absent?.a).toEqual({ value: null, note: "未參選" });
    const [lost] = compareVillages(town, sides(2016, 2024), "turnout", 0);
    expect(lost && difference(lost)).toBeNull();
  });

  it("預設比較同類的前一次選舉，最早一屆則比後一次", () => {
    const pairs = [2024, 2018, 2016, 2014, 2012, 2010].map((y) => {
      const v = sideBySide(y, "x");
      return [v.year, v.year2];
    });
    expect(pairs).toEqual([
      [2020, 2024],
      [2014, 2018],
      [2012, 2016],
      [2010, 2014],
      [2012, 2016],
      [2010, 2014],
    ]);
  });

  it("不顯示的地區保留原因", () => {
    expect(sideOfCell({ kind: "few" }, [], "share", 1, { few: "太少" })).toEqual({
      value: null,
      note: "太少",
    });
  });
});
