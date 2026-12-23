/** 政黨顏色的固定設定。順序不在這裡決定，一律依得票數排列。 */
const COLORS: Record<number, string> = {
  1: "#1f5fbf",
  16: "#1f8a3b",
  350: "#22b8c4",
  999: "#7a7a7a",
};
const OTHER = "#8a5cb0";

export const partyColor = (party: number): string => COLORS[party] ?? OTHER;

const SHORT: Record<number, string> = {
  1: "國民黨",
  16: "民進黨",
  350: "民眾黨",
  999: "無黨籍",
};

export const partyShort = (party: number, names: Record<string, string>): string =>
  SHORT[party] ?? names[party] ?? "不明";
