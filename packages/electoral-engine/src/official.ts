import data from "../../../data/published/legislative_elections.json";
import type { ElectionInput, SystemConfig } from "./types";

export type OfficialElection = (typeof data)[number];

/** 2008–2024 立委選舉的官方結果，由 pipeline/publish/legislative.py 產生。 */
export const OFFICIAL_ELECTIONS: OfficialElection[] = data;

const pick = (e: OfficialElection, key: "votes" | "listSize" | "district" | "indigenous") =>
  Object.fromEntries(e.parties.filter((p) => p[key] > 0).map((p) => [p.id, p[key]]));

export const toInput = (e: OfficialElection): ElectionInput => ({
  electionId: `${e.year}-ly`,
  partyVotes: pick(e, "votes"),
  districts: [
    { kind: "district", winners: pick(e, "district") },
    { kind: "indigenous", winners: pick(e, "indigenous") },
  ],
});

/** 現行制度（SPEC §5.2） */
export const currentSystem = (e: OfficialElection): SystemConfig => ({
  type: "parallel",
  threshold: 0.05,
  districtSeats: 73,
  listSeats: 34,
  indigenousSeats: 6,
  listSizes: pick(e, "listSize"),
  formula: "largest_remainder_hare",
});
