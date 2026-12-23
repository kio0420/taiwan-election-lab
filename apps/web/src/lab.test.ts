import { expect, it } from "vitest";
import { CURRENT, isLab, type LabView, parseLab, simulate, toLabHash } from "./lab";

it("網址可還原每一項設定", () => {
  const view: LabView = {
    year: 2016,
    system: "mmp",
    threshold: 3.5,
    listSeats: 60,
    formula: "sainte_lague",
    overhang: "level",
    capList: false,
  };
  expect(isLab(toLabHash(view))).toBe(true);
  expect(parseLab(toLabHash(view))).toEqual(view);
});

it("不合法的網址回到現行制度", () => {
  const fallback = { ...CURRENT, year: 2024 };
  expect(parseLab("#lab")).toEqual(fallback);
  expect(parseLab("#lab&y=1999&s=x&t=99&l=-3&f=toString&o=1")).toEqual(fallback);
  expect(parseLab("#lab&t=5.3&l=3.5")).toEqual(fallback);
  expect(isLab("#c=president")).toBe(false);
});

it("現行制度的試算與實際結果沒有差距", () => {
  for (const year of [2008, 2012, 2016, 2020, 2024]) {
    const { rows } = simulate({ ...CURRENT, year });
    expect(rows.every((r) => r.total === r.actual)).toBe(true);
    expect(rows.reduce((s, r) => s + r.total, 0)).toBe(113);
  }
});

it("過度擴大時回傳說明而不是拋出錯誤", () => {
  const view = { ...CURRENT, year: 2008, system: "mmp", overhang: "level", threshold: 0 } as const;
  const outcome = simulate(view);
  expect(outcome.error ?? outcome.rows.length).toBeTruthy();
});
