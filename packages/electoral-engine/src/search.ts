/** 挑戰模式：在合法的選區圖中搜尋。找到的是目前最好的，不保證是理論上的最佳解。 */
import { type DistrictGraph, type Plan, tallyPlan } from "./districts";
import { type GenerateOptions, Generator } from "./recom";

export interface Found {
  plan: Plan;
  /** 越大越好 */
  score: number;
}

/**
 * 短程連跑（Cannon 等人的 short bursts）：從目前最好的圖出發走幾步，有更好或一樣好的就從那裡繼續。
 * 分成幾個獨立起點，避免卡在同一處。
 */
export function searchPlans(
  graph: DistrictGraph,
  options: GenerateOptions,
  score: (plan: Plan) => number,
  { starts = 4, bursts = 100, length = 10 } = {},
  onProgress: (part: number) => void = () => {},
): Found {
  let best: Found | undefined;
  for (let s = 0; s < starts; s++) {
    const generator = new Generator(graph, { ...options, seed: options.seed * 1000 + s });
    let here: Found = { plan: generator.current(), score: score(generator.current()) };
    for (let b = 0; b < bursts; b++) {
      const from = here.plan;
      generator.jump(from);
      for (let i = 0; i < length; i++) {
        const plan = generator.step();
        const value = score(plan);
        if (value >= here.score) here = { plan, score: value };
      }
      onProgress((s + (b + 1) / bursts) / starts);
    }
    if (!best || here.score > best.score) best = here;
  }
  return best as Found;
}

/**
 * 某一方領先的選區數，加上 0 到 1 之間的零頭：離領先最近的那一區差多少。
 * 沒有零頭時，多數改動分數都不變，搜尋沒有方向。
 */
export function partyScore(
  votes: readonly Record<string, number>[],
  districts: number,
  key: string,
): (plan: Plan) => number {
  return (plan) => {
    let led = 0;
    let nearest = -1;
    for (const tally of tallyPlan(plan, votes, districts)) {
      let total = 0;
      let rival = 0;
      for (const [k, n] of Object.entries(tally)) {
        total += n;
        if (k !== key && n > rival) rival = n;
      }
      const margin = total ? ((tally[key] ?? 0) - rival) / total : -1;
      if (margin > 0) led++;
      else nearest = Math.max(nearest, margin);
    }
    return led + (1 + nearest) * 0.99;
  };
}

/** 人口偏差最小的選區圖。score 是最大偏差（%）的負值。 */
export function searchEven(
  graph: DistrictGraph,
  options: GenerateOptions,
  { starts = 4, steps = 8000 } = {},
  onProgress: (part: number) => void = () => {},
): Found {
  const average = graph.population.reduce((s, n) => s + n, 0) / graph.districts;
  const worst = (plan: Plan) => {
    const people = new Array<number>(graph.districts).fill(0);
    plan.forEach((d, i) => {
      people[d - 1] = (people[d - 1] ?? 0) + (graph.population[i] ?? 0);
    });
    return -Math.max(...people.map((n) => Math.abs(n / average - 1) * 100));
  };
  let best: Found | undefined;
  for (let s = 0; s < starts; s++) {
    const generator = new Generator(graph, { ...options, seed: options.seed * 1000 + s });
    for (let i = 0; i < steps; i++) generator.balance();
    const plan = generator.current();
    const score = worst(plan);
    if (!best || score > best.score) best = { plan, score };
    onProgress((s + 1) / starts);
  }
  return best as Found;
}
