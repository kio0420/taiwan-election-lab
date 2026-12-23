import { type Ensemble, type EnsembleOptions, ensemble } from "./ensemble";
import type { County } from "./plan";

export interface Request {
  county: County;
  options: EnsembleOptions;
}
export type Reply = { done: number } | { result: Ensemble } | { error: string };

const reply = (message: Reply) => postMessage(message);

addEventListener("message", ({ data }: MessageEvent<Request>) => {
  try {
    reply({ result: ensemble(data.county, data.options, (done) => reply({ done })) });
  } catch (e) {
    reply({ error: e instanceof Error ? e.message : String(e) });
  }
});
