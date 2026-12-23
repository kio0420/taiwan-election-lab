import { describe, expect, it } from "vitest";
import {
  computeSeats,
  currentSystem,
  type ElectionInput,
  type Formula,
  OFFICIAL_ELECTIONS,
  type Overhang,
  type SystemConfig,
  toInput,
} from "./index";

const FORMULAS: Formula[] = ["largest_remainder_hare", "dhondt", "sainte_lague"];
const MODES: Overhang[] = ["keep", "level", "cap"];
const add = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** 區域 10 席、不分區 10 席的合成案例。 */
const run = (
  partyVotes: Record<string, number>,
  winners: Record<string, number>,
  config: Partial<SystemConfig> = {},
) =>
  computeSeats(
    { electionId: "test", partyVotes, districts: [{ kind: "district", winners }] },
    {
      type: "mmp",
      threshold: 0,
      districtSeats: 10,
      listSeats: 10,
      indigenousSeats: 0,
      formula: "largest_remainder_hare",
      ...config,
    },
  );
const totals = (r: ReturnType<typeof run>) =>
  Object.fromEntries(Object.entries(r.seats).map(([p, s]) => [p, s.total]));

describe("最高均數法", () => {
  // 常見教科書例子：100,000／80,000／30,000／20,000 票選 8 席
  const votes = { a: 100_000, b: 80_000, c: 30_000, d: 20_000 };
  const lists = (formula: Formula) =>
    totals(run(votes, {}, { type: "parallel", districtSeats: 0, listSeats: 8, formula }));
  it("頓特", () => expect(lists("dhondt")).toEqual({ a: 4, b: 3, c: 1, d: 0 }));
  it("聖拉葛", () => expect(lists("sainte_lague")).toEqual({ a: 3, b: 3, c: 1, d: 1 }));

  it("均數相同時不自行決定", () => {
    // 60、30：第 1 席 60；接著 60/2 與 30/1 同為 30，只剩 1 席
    const r = run(
      { a: 60, b: 30 },
      {},
      { type: "parallel", districtSeats: 0, listSeats: 2, formula: "dhondt" },
    );
    expect(r.ties).toEqual([["a", "b"]]);
    expect(r.undecidedSeats).toBe(1);
  });

  it.each([
    ["dhondt", 1],
    ["sainte_lague", 2],
  ] as const)("%s 與「列出所有均數後排序」的結果相同", (formula, step) => {
    for (const e of OFFICIAL_ELECTIONS) {
      for (const seats of [1, 34, 107, 300]) {
        const { partyVotes } = toInput(e);
        const top = Object.entries(partyVotes)
          .flatMap(([p, n]) =>
            Array.from({ length: seats }, (_, i) => ({ p, q: n / (1 + i * step) })),
          )
          .sort((x, y) => y.q - x.q)
          .slice(0, seats);
        const r = run(
          partyVotes,
          {},
          { type: "parallel", districtSeats: 0, listSeats: seats, formula },
        );
        for (const p of Object.keys(partyVotes)) {
          expect(r.seats[p]?.list).toBe(top.filter((t) => t.p === p).length);
        }
      }
    }
  });
});

describe("聯立制手算案例", () => {
  it("沒有超額時，不分區補足到應得席次", () => {
    // 20 席 × 50/30/20% = 10/6/4；區域 6/4/0 → 不分區 4/2/4
    const r = run({ a: 50, b: 30, c: 20 }, { a: 6, b: 4 });
    expect(r.seats).toMatchObject({ a: { list: 4 }, b: { list: 2 }, c: { list: 4 } });
    expect(r.overhang).toEqual({});
  });

  // 20 席 × 40/40/20% = 8/8/4；a 區域當選 10 席，超額 2 席
  const votes = { a: 40, b: 40, c: 20 };
  const winners = { a: 10 };
  it("保留超額席次", () => {
    const r = run(votes, winners, { overhang: "keep" });
    expect(totals(r)).toEqual({ a: 10, b: 8, c: 4 });
    expect(r.overhang).toEqual({ a: 2 });
  });
  it("補償到不超額", () => {
    // 24 席：9.6/9.6/4.8 → c 先進位、a 與 b 平手；25 席：10/10/5
    const r = run(votes, winners, { overhang: "level" });
    expect(totals(r)).toEqual({ a: 10, b: 10, c: 5 });
  });
  it("總席次不變", () => {
    // 剩 10 席給 b、c：40/60、20/60 → 6.6667/3.3333 → 7/3
    const r = run(votes, winners, { overhang: "cap" });
    expect(totals(r)).toEqual({ a: 10, b: 7, c: 3 });
  });

  it("未達門檻與無黨籍的區域席次先從總額扣除", () => {
    // 可分配 20−2=18 席：a、b 各 9 席
    const r = run({ a: 48, b: 48, c: 4 }, { a: 5, b: 3, c: 1, 999: 1 }, { threshold: 0.05 });
    expect(totals(r)).toEqual({ a: 9, b: 9, c: 1, 999: 1 });
  });

  it("名單不足時缺額", () => {
    const r = run({ a: 50, b: 50 }, { a: 10 }, { listSizes: { a: 5, b: 6 } });
    expect(r.seats.b?.total).toBe(6);
    expect(r.vacantListSeats).toBe(4);
  });

  it("補償席次過多時回報錯誤，不無限擴大", () => {
    for (const formula of FORMULAS) {
      expect(() => run({ a: 10_000_000, b: 1 }, { b: 10 }, { overhang: "level", formula })).toThrow(
        RangeError,
      );
    }
  });
});

describe("官方五屆資料的不變量", () => {
  const cases = OFFICIAL_ELECTIONS.flatMap((e) =>
    FORMULAS.flatMap((formula) =>
      MODES.map((overhang) => ({ e, year: e.year, formula, overhang })),
    ),
  );
  it.each(cases)("$year $formula $overhang", ({ e, formula, overhang }) => {
    const input: ElectionInput = toInput(e);
    for (const threshold of [0.03, 0.05, 0.1]) {
      for (const listSeats of [0, 34, 80]) {
        const { listSizes: _, ...current } = currentSystem(e);
        const config = {
          ...current,
          type: "mmp" as const,
          threshold,
          listSeats,
          formula,
          overhang,
        };
        const r = computeSeats(input, config);
        const extra = add(Object.values(r.overhang));
        const total = add(Object.values(r.seats).map((s) => s.total)) + r.undecidedSeats;
        const base = 73 + 6 + listSeats;
        expect(r.vacantListSeats).toBe(0);
        if (overhang === "cap") expect(total).toBe(base);
        if (overhang === "keep") expect(total).toBe(base + extra);
        if (overhang === "level") {
          expect(total).toBeGreaterThanOrEqual(base + extra);
          // 多出的席次就是最小值：再少一席，仍會有政黨超額
          if (extra) {
            const shorter = computeSeats(input, { ...config, listSeats: total - 79 - 1 });
            expect(add(Object.values(shorter.overhang))).toBeGreaterThan(0);
          }
        }
        // 選區當選人一個都不能少
        for (const p of e.parties) {
          expect(r.seats[p.id]?.district ?? 0).toBe(p.district);
        }
      }
    }
  });

  it("每次計算遠低於 100 毫秒", () => {
    let slowest = 0;
    for (const { e, formula, overhang } of cases) {
      const t = Date.now();
      try {
        const config = {
          ...currentSystem(e),
          type: "mmp" as const,
          threshold: 0,
          formula,
          overhang,
        };
        computeSeats(toInput(e), config);
      } catch (error) {
        expect(error).toBeInstanceOf(RangeError);
      }
      slowest = Math.max(slowest, Date.now() - t);
    }
    expect(slowest).toBeLessThan(100);
  });
});
