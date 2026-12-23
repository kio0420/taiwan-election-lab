export type PartyId = string;

/** 一組選區的當選結果；區域與原住民分開給。 */
export interface DistrictResult {
  kind: "district" | "indigenous";
  winners: Record<PartyId, number>;
}

export interface ElectionInput {
  electionId: string;
  partyVotes: Record<PartyId, number>;
  districts: DistrictResult[];
}

export type Formula = "largest_remainder_hare";

export interface SystemConfig {
  type: "parallel";
  /** 0.05 代表 5% */
  threshold: number;
  districtSeats: number;
  listSeats: number;
  indigenousSeats: number;
  /** 各黨名單人數；不足時視同缺額。省略代表不限 */
  listSizes?: Record<PartyId, number>;
  formula: Formula;
}

export interface PartySeats {
  district: number;
  indigenous: number;
  list: number;
  total: number;
}

export interface SeatResult {
  seats: Record<PartyId, PartySeats>;
  gallagherIndex: number;
  /** 沒有人遞補的不分區席次：名單人數不足，或沒有政黨達到門檻 */
  vacantListSeats: number;
  /** 剩餘數相同、依法須抽籤的政黨 */
  ties: PartyId[][];
  /** 等待抽籤、尚未分給任何政黨的席次 */
  undecidedSeats: number;
  /** 計算過程。{16} 代表政黨代號，由介面換成名稱 */
  trace: string[];
}
