import { type Goal, search } from "./challenge";
import { type Ensemble, type EnsembleOptions, ensemble } from "./ensemble";
import type { County, Source } from "./plan";

export type Request = { county: County; options: EnsembleOptions } & (
  | { task: "ensemble" }
  | { task: "search"; source: Source; goal: Goal }
);
export type Result = Ensemble | number[];
/** done 是完成的比例，0 到 1 */
export type Reply = { done: number } | { result: Result } | { error: string };

const reply = (message: Reply) => postMessage(message);
const progress = (done: number) => reply({ done });

addEventListener("message", ({ data }: MessageEvent<Request>) => {
  try {
    const { county, options } = data;
    reply({
      result:
        data.task === "ensemble"
          ? ensemble(county, options, progress)
          : search(county, data.source, data.goal, options, progress),
    });
  } catch (e) {
    reply({ error: e instanceof Error ? e.message : String(e) });
  }
});
