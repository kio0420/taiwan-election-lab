/** 選區圖的檢查與計票。單位以索引表示；選區編號從 1 開始，0 表示尚未指定。 */

export interface DistrictGraph {
  /** 各單位的人口 */
  population: number[];
  /** 各單位相鄰的單位 */
  neighbours: number[][];
  /** 選區數 */
  districts: number;
}

export type Plan = readonly number[];

export interface DistrictCheck {
  population: number;
  /** 與平均人口相差的百分比 */
  deviation: number;
  /** 互不相連的各塊，由人口多到少；連續時只有一塊 */
  pieces: number[][];
}

export interface PlanCheck {
  /** 第 0 項是第 1 選區 */
  districts: DistrictCheck[];
  unassigned: number[];
  /** 沒有村里、不連續、人口偏差超過上限的選區編號 */
  empty: number[];
  broken: number[];
  uneven: number[];
  /** 全部單位都已指定，每區都有村里、連續，且人口偏差在上限內 */
  valid: boolean;
}

export function toGraph(
  population: number[],
  edges: readonly (readonly [number, number])[],
  districts: number,
): DistrictGraph {
  const neighbours: number[][] = population.map(() => []);
  for (const [a, b] of edges) {
    neighbours[a]?.push(b);
    neighbours[b]?.push(a);
  }
  return { population, neighbours, districts };
}

/** 把一個選區拆成互不相連的各塊。 */
function piecesOf(graph: DistrictGraph, plan: Plan, district: number): number[][] {
  const seen = new Set<number>();
  const size = (units: number[]) => units.reduce((s, i) => s + (graph.population[i] ?? 0), 0);
  const out: number[][] = [];
  for (let start = 0; start < plan.length; start++) {
    if (plan[start] !== district || seen.has(start)) continue;
    seen.add(start);
    const piece = [start];
    for (const at of piece)
      for (const next of graph.neighbours[at] ?? [])
        if (plan[next] === district && !seen.has(next)) {
          seen.add(next);
          piece.push(next); // 走訪時同時延長，等同佇列
        }
    out.push(piece);
  }
  return out.sort((a, b) => size(b) - size(a));
}

/** maxDeviation 是百分比，例如 15 表示與平均相差不超過 15%。 */
export function checkPlan(graph: DistrictGraph, plan: Plan, maxDeviation: number): PlanCheck {
  if (plan.length !== graph.population.length) throw new RangeError("選區圖與村里數不符");
  for (const d of plan)
    if (!Number.isInteger(d) || d < 0 || d > graph.districts)
      throw new RangeError(`沒有第 ${d} 選區`);
  if (!(maxDeviation >= 0)) throw new RangeError("人口偏差上限不可為負");

  // 平均以全部人口計算，不受尚未指定的村里影響
  const average = graph.population.reduce((s, n) => s + n, 0) / graph.districts;
  const people = new Array<number>(graph.districts + 1).fill(0);
  plan.forEach((d, i) => {
    people[d] = (people[d] ?? 0) + (graph.population[i] ?? 0);
  });
  const districts = Array.from({ length: graph.districts }, (_, i) => {
    const population = people[i + 1] ?? 0;
    return {
      population,
      deviation: (population / average - 1) * 100,
      pieces: piecesOf(graph, plan, i + 1),
    };
  });
  const which = (test: (d: DistrictCheck) => boolean) =>
    districts.flatMap((d, i) => (test(d) ? [i + 1] : []));
  const unassigned = plan.flatMap((d, i) => (d ? [] : [i]));
  const empty = which((d) => d.pieces.length === 0);
  const broken = which((d) => d.pieces.length > 1);
  const uneven = which((d) => Math.abs(d.deviation) > maxDeviation + 1e-9);
  const valid = ![unassigned, empty, broken, uneven].some((list) => list.length);
  return { districts, unassigned, empty, broken, uneven, valid };
}

/** 依選區圖加總各單位的得票。第 0 項是第 1 選區。 */
export function tallyPlan(
  plan: Plan,
  votes: readonly Record<string, number>[],
  districts: number,
): Record<string, number>[] {
  const out: Record<string, number>[] = Array.from({ length: districts }, () => ({}));
  plan.forEach((d, i) => {
    const into = out[d - 1];
    if (into) for (const [k, n] of Object.entries(votes[i] ?? {})) into[k] = (into[k] ?? 0) + n;
  });
  return out;
}

export interface Leader {
  /** 沒有得票或最高票相同時為 null */
  key: string | null;
  /** 得票率（%） */
  share: number;
  /** 領先第二名的百分點 */
  lead: number;
}

export function leaderOf(votes: Record<string, number>): Leader {
  const total = Object.values(votes).reduce((s, n) => s + n, 0);
  const [first, second] = Object.entries(votes).sort((a, b) => b[1] - a[1]);
  if (!first || !total) return { key: null, share: 0, lead: 0 };
  const share = (first[1] / total) * 100;
  const lead = share - ((second?.[1] ?? 0) / total) * 100;
  return { key: lead > 0 ? first[0] : null, share, lead };
}
