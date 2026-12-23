/** 選制實驗室的設定：網址編碼與轉成引擎設定。純函式。 */
import {
  computeSeats,
  currentSystem,
  type Formula,
  OFFICIAL_ELECTIONS,
  type OfficialElection,
  type Overhang,
  type SeatResult,
  type SystemConfig,
  toInput,
} from "@election-lab/electoral-engine";

export const SYSTEMS = { parallel: "並立制", mmp: "聯立制" } as const;
export const FORMULAS: Record<Formula, string> = {
  largest_remainder_hare: "最大餘數法（現行）",
  dhondt: "頓特法",
  sainte_lague: "聖拉葛法",
};
export const OVERHANGS: Record<Overhang, string> = {
  keep: "保留，總席次增加",
  level: "再補償其他政黨，總席次增加更多",
  cap: "總席次不變，由其他政黨吸收",
};
export const MAX_THRESHOLD = 15;
export const MAX_LIST = 150;

export interface LabView {
  year: number;
  system: keyof typeof SYSTEMS;
  /** 百分比，每 0.5 一級 */
  threshold: number;
  listSeats: number;
  formula: Formula;
  overhang: Overhang;
  /** 名單人數照當年登記 */
  capList: boolean;
}

export const CURRENT: Omit<LabView, "year"> = {
  system: "parallel",
  threshold: 5,
  listSeats: 34,
  formula: "largest_remainder_hare",
  overhang: "keep",
  capList: true,
};

const newest = OFFICIAL_ELECTIONS.at(-1) as OfficialElection;

export const isLab = (hash: string): boolean => /^#lab(&|$)/.test(hash);

const oneOf = <T extends string>(value: string | null, table: Record<T, string>, fallback: T): T =>
  value !== null && Object.hasOwn(table, value) ? (value as T) : fallback;

const inRange = (value: string | null, max: number, step: number, fallback: number): number => {
  const n = value ? Number(value) : Number.NaN;
  return n >= 0 && n <= max && Number.isInteger(n / step) ? n : fallback;
};

export function parseLab(hash: string): LabView {
  const q = new URLSearchParams(hash.replace(/^#/, ""));
  const year = Number(q.get("y"));
  return {
    year: OFFICIAL_ELECTIONS.some((e) => e.year === year) ? year : newest.year,
    system: oneOf(q.get("s"), SYSTEMS, CURRENT.system),
    threshold: inRange(q.get("t"), MAX_THRESHOLD, 0.5, CURRENT.threshold),
    listSeats: inRange(q.get("l"), MAX_LIST, 1, CURRENT.listSeats),
    formula: oneOf(q.get("f"), FORMULAS, CURRENT.formula),
    overhang: oneOf(q.get("o"), OVERHANGS, CURRENT.overhang),
    capList: q.get("n") !== "0",
  };
}

export function toLabHash(v: LabView): string {
  const q = new URLSearchParams({
    y: String(v.year),
    s: v.system,
    t: String(v.threshold),
    l: String(v.listSeats),
    f: v.formula,
  });
  if (v.system === "mmp") q.set("o", v.overhang);
  if (!v.capList) q.set("n", "0");
  return `#lab&${q}`;
}

export interface Row {
  party: number;
  name: string;
  /** 政黨票得票率（%） */
  share: number;
  district: number;
  indigenous: number;
  list: number;
  total: number;
  actual: number;
}

export type Outcome = { election: OfficialElection; rows: Row[] } & (
  | { result: SeatResult; error?: undefined }
  | { result?: undefined; error: string }
);

/** rows 依當年政黨票排列，只含實際或試算有席次的政黨。 */
export function simulate(view: LabView): Outcome {
  const election = OFFICIAL_ELECTIONS.find((e) => e.year === view.year) ?? newest;
  const { listSizes, ...current } = currentSystem(election);
  const config: SystemConfig = {
    ...current,
    type: view.system,
    threshold: view.threshold / 100,
    listSeats: view.listSeats,
    formula: view.formula,
    overhang: view.overhang,
    ...(view.capList && { listSizes }),
  };
  let result: SeatResult;
  try {
    result = computeSeats(toInput(election), config);
  } catch (e) {
    return { election, rows: [], error: e instanceof Error ? e.message : String(e) };
  }
  const votes = election.parties.reduce((s, p) => s + p.votes, 0);
  const rows = election.parties
    .map((p) => {
      const s = result.seats[p.id] ?? { district: 0, indigenous: 0, list: 0, total: 0 };
      return {
        party: p.id,
        name: p.name,
        share: (p.votes / votes) * 100,
        ...s,
        actual: p.district + p.indigenous + p.list,
      };
    })
    .filter((r) => r.total || r.actual)
    .sort((a, b) => b.share - a.share || b.actual - a.actual);
  return { election, rows, result };
}

export interface Change {
  /** 改哪一項 */
  item: string;
  from: string;
  to: string;
  patch: Partial<LabView>;
  /** 該黨改變前後的席次，與改變後的總席次 */
  before: number;
  after: number;
  total: number;
}

/**
 * 從目前設定出發，一次只改一項，找出讓某黨至少多一席的最小變動。
 * 門檻與席次各取變動幅度最小的值，兩個方向幅度相同時都列出；其他選項沒有大小，能增加席次的全部列出。
 * 不同項目之間無法比較誰比較「小」，所以逐項列出。
 */
export function smallestChanges(view: LabView, party: number): Change[] {
  const seatsOf = (v: LabView) => {
    const { rows, result } = simulate(v);
    if (!result) return null;
    const vacant = result.vacantListSeats + result.undecidedSeats;
    return {
      own: rows.find((r) => r.party === party)?.total ?? 0,
      total: rows.reduce((s, r) => s + r.total, 0) + vacant,
    };
  };
  const now = seatsOf(view);
  if (!now) return [];
  const attempt = (item: string, from: string, to: string, patch: Partial<LabView>): Change[] => {
    const next = seatsOf({ ...view, ...patch });
    return next && next.own > now.own
      ? [{ item, from, to, patch, before: now.own, after: next.own, total: next.total }]
      : [];
  };
  const nearest = (
    item: string,
    key: "threshold" | "listSeats",
    step: number,
    max: number,
    unit: string,
  ): Change[] => {
    for (let by = step; by <= max; by += step) {
      const found = [view[key] - by, view[key] + by]
        .filter((n) => n >= 0 && n <= max)
        .flatMap((n) => attempt(item, `${view[key]}${unit}`, `${n}${unit}`, { [key]: n }));
      if (found.length) return found;
    }
    return [];
  };
  const others = <K extends "system" | "formula" | "overhang">(
    item: string,
    key: K,
    labels: Record<LabView[K], string>,
  ): Change[] =>
    (Object.keys(labels) as LabView[K][])
      .filter((k) => k !== view[key])
      .flatMap((k) => attempt(item, labels[view[key]], labels[k], { [key]: k }));
  return [
    ...nearest("政黨票門檻", "threshold", 0.5, MAX_THRESHOLD, "%"),
    ...nearest("不分區席次", "listSeats", 1, MAX_LIST, " 席"),
    ...others("分配公式", "formula", FORMULAS),
    ...others("制度", "system", SYSTEMS),
    ...(view.system === "mmp" ? others("超額席次", "overhang", OVERHANGS) : []),
    ...attempt(
      "名單人數",
      view.capList ? "照當年登記" : "不限",
      view.capList ? "不限" : "照當年登記",
      { capList: !view.capList },
    ),
  ];
}
