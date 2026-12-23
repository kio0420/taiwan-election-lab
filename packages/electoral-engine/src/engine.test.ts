import { describe, expect, it } from "vitest";
import {
  computeSeats,
  currentSystem,
  type ElectionInput,
  OFFICIAL_ELECTIONS,
  type SystemConfig,
  toInput,
} from "./index";

/** 只有政黨票的合成案例；數字刻意設計成能手算。 */
const votesOnly = (partyVotes: Record<string, number>): ElectionInput => ({
  electionId: "test",
  partyVotes,
  districts: [],
});
const base: SystemConfig = {
  type: "parallel",
  threshold: 0,
  districtSeats: 0,
  listSeats: 10,
  indigenousSeats: 0,
  formula: "largest_remainder_hare",
};
const listOf = (partyVotes: Record<string, number>, config: Partial<SystemConfig> = {}) => {
  const result = computeSeats(votesOnly(partyVotes), { ...base, ...config });
  return {
    ...result,
    list: Object.fromEntries(Object.entries(result.seats).map(([p, s]) => [p, s.list])),
  };
};

// SPEC §5.3；中選會公布的席次。不得為了通過測試而修改。
const EXPECTED: Record<number, Record<string, number>> = {
  2008: { 1: 20, 16: 14 },
  2012: { 1: 16, 16: 13, 95: 3, 90: 2 },
  2016: { 16: 18, 1: 11, 90: 3, 267: 2 },
  2020: { 16: 13, 1: 13, 350: 5, 267: 3 },
  2024: { 16: 13, 1: 13, 350: 8 },
};

describe("現行制度重現官方席次", () => {
  it("涵蓋五屆", () => {
    expect(OFFICIAL_ELECTIONS.map((e) => e.year)).toEqual(Object.keys(EXPECTED).map(Number));
  });
  it.each(OFFICIAL_ELECTIONS)("$year", (e) => {
    const result = computeSeats(toInput(e), currentSystem(e));
    const list = Object.entries(result.seats).filter(([, s]) => s.list);
    expect(Object.fromEntries(list.map(([p, s]) => [p, s.list]))).toEqual(EXPECTED[e.year]);
    for (const p of e.parties) {
      expect(result.seats[p.id]?.total ?? 0).toBe(p.district + p.indigenous + p.list);
    }
    expect(result).toMatchObject({ ties: [], undecidedSeats: 0, vacantListSeats: 0 });
  });
});

describe("最大餘數", () => {
  it("手算案例：剩餘數大的先得", () => {
    // 10 席 × 47%、36%、17% = 4.7、3.6、1.7；整數 4+3+1，剩 2 席給 .7 與 .7
    expect(listOf({ a: 47, b: 36, c: 17 }).list).toEqual({ a: 5, b: 3, c: 2 });
  });

  it("剩餘數相同時不自行決定", () => {
    // 10 席 × 45%、45%、10% = 4.5、4.5、1
    const r = listOf({ a: 45, b: 45, c: 10 });
    expect(r.list).toEqual({ a: 4, b: 4, c: 1 });
    expect(r.ties).toEqual([["a", "b"]]);
    expect(r).toMatchObject({ undecidedSeats: 1, vacantListSeats: 0 });
  });

  it("捨入到第 4 位後相同也算平手", () => {
    // 兩黨只差 1 票，比率都是 50.0000%
    expect(listOf({ a: 5_000_001, b: 5_000_000 }, { listSeats: 1 }).ties).toEqual([["a", "b"]]);
  });

  it("三黨各三分之一，捨入後各得整數席", () => {
    expect(listOf({ a: 1, b: 1, c: 1 }, { listSeats: 3 }).list).toEqual({ a: 1, b: 1, c: 1 });
  });
});

describe("門檻", () => {
  it("剛好 5% 算達到，且未達門檻的票不列入分母", () => {
    const at = listOf({ a: 95, b: 5 }, { threshold: 0.05, listSeats: 20 });
    expect(at.list).toEqual({ a: 19, b: 1 });
    const below = listOf({ a: 951, b: 49 }, { threshold: 0.05, listSeats: 20 });
    expect(below.list).toEqual({ a: 20, b: 0 });
  });

  it("得票率先捨入再比較", () => {
    // 4.99996% → 5.0000%
    expect(listOf({ a: 9_500_004, b: 499_996 }, { threshold: 0.05 }).trace[0]).toContain("{b}");
    // 4.9999% 不足
    expect(listOf({ a: 9_500_010, b: 499_990 }, { threshold: 0.05 }).trace[0]).not.toContain("{b}");
  });

  it("沒有政黨達到門檻時全部缺額", () => {
    expect(listOf({ a: 50, b: 50 }, { threshold: 0.6 }).vacantListSeats).toBe(10);
  });
});

it("名單人數不足視同缺額，不分給其他政黨", () => {
  const r = listOf({ a: 70, b: 30 }, { listSizes: { a: 5, b: 9 } });
  expect(r.list).toEqual({ a: 5, b: 3 });
  expect(r.vacantListSeats).toBe(2);
});

it("Gallagher 指數手算案例", () => {
  // 得票 60/40、席次 100/0：√((40² + 40²) / 2) = 40
  const r = computeSeats(
    { ...votesOnly({ a: 60, b: 40 }), districts: [{ kind: "district", winners: { a: 3 } }] },
    { ...base, districtSeats: 3, listSeats: 0 },
  );
  expect(r.gallagherIndex).toBeCloseTo(40);
});

it("拒絕不合理的輸入", () => {
  expect(() => listOf({ a: -1 })).toThrow(RangeError);
  expect(() => listOf({ a: 1 }, { threshold: 5 })).toThrow(RangeError);
  expect(() => listOf({ a: 1 }, { districtSeats: 73 })).toThrow(RangeError);
});
