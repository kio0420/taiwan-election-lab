/**
 * 自動產生選區圖：ReCom（DeFord、Duchin、Solomon）。
 * 每一步把兩個相鄰選區合併，取一棵隨機生成樹，再切斷一條邊分成人口相近的兩區。
 * 切斷生成樹的一條邊，兩側必定各自連續。種子相同，結果就相同。
 */
import type { DistrictGraph, Plan } from "./districts";

/** mulberry32：以 32 位元整數運算，各瀏覽器結果一致。回傳 [0, 1)。 */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GenerateOptions {
  seed: number;
  /** 與平均人口相差的百分比上限 */
  maxDeviation: number;
  /** 各單位所屬的鄉鎮市區；有值時盡量不切開 */
  towns?: readonly string[];
}

/** 重試這麼多次仍切不出來就放棄 */
const TRIES = 20000;

/** 以 units 裡的位置（不是單位索引）表示的生成樹。 */
interface Tree {
  /** 由根到葉的走訪順序 */
  order: Int32Array;
  /** 各位置的上層位置；根是 -1 */
  parent: Int32Array;
}

const SLOTS = 65536;
const STEPS = 4294967296;

/** 隨機權重的最小生成樹。跨鄉鎮市區的邊權重一律較大，因此同一鄉鎮市區會盡量連在一起。 */
function spanningTree(
  graph: DistrictGraph,
  units: readonly number[],
  next: () => number,
  towns: readonly string[] | undefined,
): Tree | null {
  const size = units.length;
  const place = new Int32Array(graph.population.length).fill(-1);
  units.forEach((u, i) => {
    place[u] = i;
  });
  const from: number[] = [];
  const to: number[] = [];
  const keys: number[] = [];
  for (const u of units)
    for (const v of graph.neighbours[u] ?? []) {
      const there = place[v] as number;
      if (u >= v || there < 0) continue;
      // 權重放在高位、邊的編號放在低位，一起排序；總和小於 2^53，不會失真
      const crosses = towns !== undefined && towns[u] !== towns[v] ? STEPS : 0;
      keys.push((next() * STEPS + crosses) * SLOTS + from.length);
      from.push(place[u] as number);
      to.push(there);
    }
  if (from.length >= SLOTS) throw new RangeError("相鄰關係太多");
  const sorted = Float64Array.from(keys).sort();

  const root = Int32Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (root[r] !== r) {
      root[r] = root[root[r] as number] as number;
      r = root[r] as number;
    }
    return r;
  };
  const links: number[][] = units.map(() => []);
  let joined = 1;
  for (const key of sorted) {
    if (joined === size) break;
    const e = key % SLOTS;
    const [a, b] = [from[e] as number, to[e] as number];
    const [x, y] = [find(a), find(b)];
    if (x === y) continue;
    root[x] = y;
    links[a]?.push(b);
    links[b]?.push(a);
    joined++;
  }
  if (joined !== size) return null; // 不連通

  const order = new Int32Array(size);
  const parent = new Int32Array(size).fill(-1);
  order[0] = Math.floor(next() * size);
  let end = 1;
  for (let i = 0; i < end; i++) {
    const u = order[i] as number;
    for (const v of links[u] ?? [])
      if (v !== parent[u]) {
        parent[v] = u;
        order[end++] = v;
      }
  }
  return { order, parent };
}

export class Generator {
  private readonly next: () => number;
  private readonly average: number;
  private readonly low: number;
  private readonly high: number;
  private plan: number[];

  private readonly graph: DistrictGraph;
  private readonly options: GenerateOptions;

  constructor(graph: DistrictGraph, options: GenerateOptions) {
    this.graph = graph;
    this.options = options;
    if (graph.districts < 2) throw new RangeError("至少要有兩個選區");
    if (!(options.maxDeviation > 0)) throw new RangeError("人口偏差上限須大於 0");
    this.next = random(options.seed);
    this.average = graph.population.reduce((s, n) => s + n, 0) / graph.districts;
    this.low = this.average * (1 - options.maxDeviation / 100);
    this.high = this.average * (1 + options.maxDeviation / 100);
    this.plan = this.start();
  }

  current(): Plan {
    return this.plan;
  }

  /** 改從另一張圖繼續走。 */
  jump(plan: Plan): void {
    this.plan = [...plan];
  }

  private fits(people: number): boolean {
    return people >= this.low && people <= this.high;
  }

  /** 從頭切出第一張圖，不以現行選區為起點，結果才不會偏向現行選區。 */
  private start(): number[] {
    for (let attempt = 0; attempt < 50; attempt++) {
      const plan = this.graph.population.map(() => this.graph.districts);
      let rest = plan.map((_, i) => i);
      let d = 1;
      for (; d < this.graph.districts; d++) {
        const left = this.graph.districts - d;
        const total = rest.reduce((s, u) => s + (this.graph.population[u] ?? 0), 0);
        const cut = this.split(
          rest,
          200,
          (part) =>
            this.fits(part) && total - part >= this.low * left && total - part <= this.high * left,
        );
        if (!cut) break;
        for (const u of cut) plan[u] = d;
        rest = rest.filter((u) => !cut.has(u));
      }
      if (d === this.graph.districts) return plan;
    }
    throw new Error("在這個人口偏差上限下，找不到可行的選區圖");
  }

  /** 切出一塊人口符合 ok 的單位；兩側都可能是「這一塊」。切不出來時回傳 null。 */
  private split(
    units: readonly number[],
    tries: number,
    ok: (part: number) => boolean,
  ): Set<number> | null {
    const total = units.reduce((s, u) => s + (this.graph.population[u] ?? 0), 0);
    for (let i = 0; i < tries; i++) {
      const tree = spanningTree(this.graph, units, this.next, this.options.towns);
      if (!tree) return null;
      // 各位置以下（含自己）的人口
      const { order, parent } = tree;
      const below = Float64Array.from(units, (u) => this.graph.population[u] ?? 0);
      for (let k = order.length - 1; k > 0; k--) {
        const at = order[k] as number;
        const up = parent[at] as number;
        below[up] = (below[up] as number) + (below[at] as number);
      }
      const cuts: { top: number; inside: boolean }[] = [];
      for (const at of order.subarray(1)) {
        const part = below[at] as number;
        if (ok(part)) cuts.push({ top: at, inside: true });
        if (ok(total - part)) cuts.push({ top: at, inside: false });
      }
      const cut = cuts[Math.floor(this.next() * cuts.length)];
      if (!cut) continue;
      const branch = new Uint8Array(units.length);
      branch[cut.top] = 1;
      for (const at of order) if (branch[parent[at] as number]) branch[at] = 1;
      return new Set(units.filter((_, k) => Boolean(branch[k]) === cut.inside));
    }
    return null;
  }

  /** 隨機挑一條跨選區的邊，等於依共用界線的長短挑一對相鄰選區。 */
  private pair(): [number, number] | null {
    const a = Math.floor(this.next() * this.plan.length);
    const around = this.graph.neighbours[a] ?? [];
    const b = around[Math.floor(this.next() * around.length)];
    if (b === undefined) return null;
    const [one, two] = [this.plan[a] as number, this.plan[b] as number];
    return one === two ? null : [one, two];
  }

  private redraw(
    one: number,
    two: number,
    tries: number,
    ok: (part: number, total: number) => boolean,
  ) {
    const units = this.plan.flatMap((d, i) => (d === one || d === two ? [i] : []));
    const total = units.reduce((s, u) => s + (this.graph.population[u] ?? 0), 0);
    const part = this.split(units, tries, (n) => ok(n, total));
    if (!part) return null;
    const plan = [...this.plan];
    for (const u of units) plan[u] = part.has(u) ? one : two;
    this.plan = plan;
    return plan;
  }

  /** 走一步，回傳新的選區圖。 */
  step(): Plan {
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const pair = this.pair();
      const plan = pair && this.redraw(...pair, 20, (n, all) => this.fits(n) && this.fits(all - n));
      if (plan) return plan;
    }
    throw new Error("在這個人口偏差上限下，無法繼續產生選區圖");
  }

  /** 重切一對相鄰選區，只接受人口差距比原本小的結果。回傳是否有改善。 */
  balance(): boolean {
    const pair = this.pair();
    if (!pair) return false;
    const [one] = pair;
    let before = 0;
    let all = 0;
    this.plan.forEach((d, i) => {
      if (d === one) before += this.graph.population[i] ?? 0;
      if (d === pair[0] || d === pair[1]) all += this.graph.population[i] ?? 0;
    });
    const gap = Math.abs(2 * before - all);
    if (gap === 0) return false;
    return this.redraw(...pair, 5, (n, total) => Math.abs(2 * n - total) < gap) !== null;
  }
}

export interface Shape {
  /** 各區與平均人口相差最多的百分比 */
  deviation: number;
  /** 被分到兩個以上選區的鄉鎮市區數 */
  splits: number;
  /** 分屬不同選區的相鄰單位組數；越少，選區形狀越方整 */
  cuts: number;
}

/** 選區圖的外形指標，用來和產生的圖比較。未指定的單位不列入。 */
export function shapeOf(graph: DistrictGraph, plan: Plan, towns: readonly string[]): Shape {
  const average = graph.population.reduce((s, n) => s + n, 0) / graph.districts;
  const people = new Array<number>(graph.districts + 1).fill(0);
  const seen = new Map<string, Set<number>>();
  let cuts = 0;
  plan.forEach((d, i) => {
    if (!d) return;
    people[d] = (people[d] ?? 0) + (graph.population[i] ?? 0);
    const town = towns[i] ?? "";
    seen.set(town, (seen.get(town) ?? new Set()).add(d));
    for (const j of graph.neighbours[i] ?? []) if (i < j && plan[j] && plan[j] !== d) cuts++;
  });
  return {
    deviation: Math.max(...people.slice(1).map((n) => Math.abs(n / average - 1) * 100)),
    splits: [...seen.values()].filter((s) => s.size > 1).length,
    cuts,
  };
}
