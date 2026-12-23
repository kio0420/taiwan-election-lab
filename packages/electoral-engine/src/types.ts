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

export type Formula = "largest_remainder_hare" | "dhondt" | "sainte_lague";

/**
 * 聯立制中，政黨的選區當選數超過應得總席次時的處理：
 * keep 保留超額席次，總席次隨之增加；level 再增加總席次，直到各黨都不超額；
 * cap 總席次不變，由其他政黨吸收。
 */
export type Overhang = "keep" | "level" | "cap";

export interface SystemConfig {
  type: "parallel" | "mmp";
  /** 0.05 代表 5% */
  threshold: number;
  districtSeats: number;
  listSeats: number;
  indigenousSeats: number;
  /** 各黨名單人數；不足時視同缺額。省略代表不限 */
  listSizes?: Record<PartyId, number>;
  formula: Formula;
  /** 只用於聯立制，預設 keep */
  overhang?: Overhang;
}

export interface PartySeats {
  district: number;
  indigenous: number;
  list: number;
  total: number;
}

export interface SeatResult {
  seats: Record<PartyId, PartySeats>;
  /** 聯立制：各黨區域當選數超過原定總額下應得席次的數量 */
  overhang: Record<PartyId, number>;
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
