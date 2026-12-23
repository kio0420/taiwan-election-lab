import { type Leader, type Shape, shapeOf } from "@election-lab/electoral-engine";
import { useEffect, useMemo, useRef, useState } from "react";
import { distribution, type Ensemble, summary, TOTAL } from "./ensemble";
import type { Reply, Request } from "./ensemble.worker";
import { partyColor } from "./parties";
import {
  type County,
  landOf,
  MAX_SEED,
  officialPlan,
  renumber,
  type Source,
  townsOf,
} from "./plan";

const int = new Intl.NumberFormat("zh-TW");
const METRICS: { key: keyof Shape; name: string; show: (n: number) => string }[] = [
  { key: "deviation", name: "最大人口偏差", show: (n) => `${n.toFixed(1)}%` },
  { key: "splits", name: "被切開的鄉鎮市區", show: String },
  { key: "cuts", name: "跨選區的相鄰村里", show: (n) => `${int.format(n)} 組` },
];

/** 自動產生一批選區圖，和現行選區、使用者的選區圖比較。 */
export function EnsemblePanel({
  c,
  plan,
  complete,
  source,
  limit,
  seed,
  keepTowns,
  now,
  mine,
  label,
  onSettings,
  onLoad,
}: {
  c: County;
  plan: number[];
  /** 使用者的圖是否已指定全部村里；沒有就不拿來比較 */
  complete: boolean;
  source: Source;
  limit: number;
  seed: number;
  keepTowns: boolean;
  now: Leader[];
  mine: Leader[];
  label: (key: string) => string;
  onSettings: (patch: { seed?: number; keepTowns?: boolean }) => void;
  onLoad: (plan: number[], limit: number, message: string) => void;
}) {
  const [done, setDone] = useState<number>();
  const [result, setResult] = useState<Ensemble>();
  const [error, setError] = useState("");
  const worker = useRef<Worker>(null);
  const turn = useRef(0);
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setDone(undefined);
  };
  useEffect(() => () => worker.current?.terminate(), []);

  const start = () => {
    stop();
    setError("");
    setDone(0);
    const w = new Worker(new URL("./ensemble.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    const fail = (message: string) => {
      setError(message);
      stop();
    };
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("done" in data) setDone(data.done);
      else if ("error" in data) fail(data.error);
      else {
        setResult(data.result);
        stop();
      }
    };
    w.onerror = () => fail("這個瀏覽器無法在背景計算");
    w.postMessage({ county: c, options: { seed, limit, keepTowns } } satisfies Request);
  };

  const shapes = useMemo(() => {
    const [land, towns] = [landOf(c), townsOf(c)];
    return { now: shapeOf(land, officialPlan(c), towns), mine: shapeOf(land, plan, towns) };
  }, [c, plan]);
  const votes = useMemo(() => {
    const total: Record<string, number> = {};
    for (const v of c.votes[source])
      for (const [k, n] of Object.entries(v)) total[k] = (total[k] ?? 0) + n;
    return total;
  }, [c, source]);

  const leaders = result?.leaders[source] ?? [];
  const keys = [
    ...new Set([...leaders.flat(), ...now.map((l) => l.key), ...mine.map((l) => l.key)]),
  ]
    .filter((k) => k !== null)
    .sort((a, b) => (votes[b] ?? 0) - (votes[a] ?? 0));
  const count = (list: Leader[], key: string) => list.filter((l) => l.key === key).length;

  const load = (plans: number[], key: string, n: number) => {
    const at = plans[turn.current++ % plans.length];
    const chosen = at === undefined ? undefined : result?.plans[at];
    if (!chosen || !result || at === undefined) return;
    onLoad(
      renumber(c, [...chosen]),
      result.options.limit,
      `已載入自動產生的第 ${at + 1} 張：${label(key)}領先 ${n} 區。`,
    );
  };

  return (
    <section className="ensemble">
      <h3>和自動產生的選區圖比較</h3>
      <p>隨機產生 {int.format(TOTAL)} 張都通過檢查的選區圖，看同一批選票在各張圖上由誰領先幾區。</p>
      <label className="check">
        <input
          id="keep-towns"
          type="checkbox"
          checked={keepTowns}
          onChange={(e) => onSettings({ keepTowns: e.target.checked })}
        />
        盡量不切開鄉鎮市區
      </label>
      <label className="seed">
        隨機種子
        <input
          id="seed"
          type="number"
          min={1}
          max={MAX_SEED}
          value={seed}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 1 && n <= MAX_SEED) onSettings({ seed: n });
          }}
        />
      </label>
      <div className="actions">
        {done === undefined ? (
          <button type="button" id="generate" onClick={start}>
            產生 {int.format(TOTAL)} 張（人口偏差 ±{limit}% 以內）
          </button>
        ) : (
          <button type="button" onClick={stop}>
            取消
          </button>
        )}
      </div>
      {done !== undefined && (
        <p className="note" role="status">
          <progress max={TOTAL} value={done} /> 已產生 {int.format(done)} 張
        </p>
      )}
      {error && <p className="reason">{error}。可以放寬人口偏差上限後再試。</p>}

      {result && (
        <>
          <p className="note">
            結果的設定：人口偏差 ±{result.options.limit}%，種子 {result.options.seed}，
            {result.options.keepTowns ? "盡量不切開" : "不考慮"}鄉鎮市區。
            {shapes.now.deviation > result.options.limit &&
              `現行選區的最大人口偏差是 ${shapes.now.deviation.toFixed(1)}%，超過這個上限，兩者條件不同。`}
          </p>
          {keys.map((key) => {
            const [a, b] = [count(now, key), count(mine, key)];
            const bins = distribution(leaders, key, complete ? [a, b] : [a]);
            const color = partyColor(key.startsWith("i") ? 999 : Number(key));
            return (
              <table key={key} className="spread">
                <caption>
                  <i className="swatch" style={{ background: color }} />
                  {label(key)}領先幾區
                </caption>
                <thead>
                  <tr>
                    <th scope="col">領先</th>
                    <th scope="col">佔產生的圖</th>
                    <th scope="col">看一張</th>
                  </tr>
                </thead>
                <tbody>
                  {bins.map((bin) => {
                    const part = (bin.plans.length / leaders.length) * 100;
                    return (
                      <tr key={bin.count}>
                        <th scope="row">{bin.count} 區</th>
                        <td>
                          <span className="spread-bar">
                            <i style={{ width: `${part * 0.6}%`, background: color }} />
                            <b>{part.toFixed(1)}%</b>
                          </span>
                          {bin.count === a && <em>現行選區</em>}
                          {complete && bin.count === b && <em>你的選區圖</em>}
                        </td>
                        <td>
                          {bin.plans.length > 0 && (
                            <button
                              type="button"
                              aria-label={`載入一張${label(key)}領先 ${bin.count} 區的圖`}
                              onClick={() => load(bin.plans, key, bin.count)}
                            >
                              載入
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })}
          <div className="scroll">
            <table className="districts">
              <thead>
                <tr>
                  <th scope="col">選區圖的外形</th>
                  <th scope="col">現行</th>
                  <th scope="col">你的</th>
                  <th scope="col">產生的圖</th>
                </tr>
              </thead>
              <tbody>
                {METRICS.map(({ key, name, show }) => {
                  const s = summary(result.shapes.map((x) => x[key]));
                  return (
                    <tr key={key}>
                      <th scope="row">{name}</th>
                      <td>{show(shapes.now[key])}</td>
                      <td>{complete ? show(shapes.mine[key]) : "—"}</td>
                      <td>
                        中位數 {show(s.middle)}
                        <small>
                          {show(s.low)} 至 {show(s.high)}
                        </small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="rules note">
            <li>
              只檢查連續、人口與（可選）鄉鎮市區，沒有考慮交通、地理環境與歷史淵源，所以少見不代表不當。
            </li>
            <li>
              這是抽樣，不是全部可能的選區圖，也不是每張機會均等。換種子重跑，各比例可能相差約 10
              個百分點。
            </li>
            <li>相同種子與設定會產生相同的圖。跨選區的相鄰村里越少，選區形狀越完整。</li>
          </ul>
        </>
      )}
    </section>
  );
}
