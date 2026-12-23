import { useEffect, useRef, useState } from "react";
import type { Reply, Request } from "./background.worker";

/** 在背景執行緒計算。done 是完成比例；沒有在算時是 undefined。 */
export function useBackground<T>() {
  const [done, setDone] = useState<number>();
  const [error, setError] = useState("");
  const worker = useRef<Worker>(null);
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setDone(undefined);
  };
  useEffect(() => () => worker.current?.terminate(), []);

  const run = (request: Request, onResult: (result: T) => void) => {
    stop();
    setError("");
    setDone(0);
    const w = new Worker(new URL("./background.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const fail = (message: string) => {
      setError(message);
      stop();
    };
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("done" in data) setDone(data.done);
      else if ("error" in data) fail(data.error);
      else {
        onResult(data.result as T);
        stop();
      }
    };
    w.onerror = () => fail("這個瀏覽器無法在背景計算");
    w.postMessage(request);
  };
  return { done, error, run, stop };
}
