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
