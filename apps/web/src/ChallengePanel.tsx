import { useState } from "react";
import { useBackground } from "./background";
import { EVEN, type Goal, goalsOf, resultOf, type search } from "./challenge";
import { type County, officialPlan, renumber, type Source } from "./plan";
import { Scroll } from "./Scroll";

interface Found {
  key: string;
  goal: Goal;
  plan: number[];
}

/** 挑戰：自己畫，或讓電腦找一張參考答案。目標一律由使用者選，不預設任何政黨。 */
export function ChallengePanel({
  c,
  plan,
  valid,
  source,
  limit,
  seed,
  keepTowns,
  goal,
  label,
  onGoal,
  onLoad,
}: {
  c: County;
  plan: number[];
  valid: boolean;
  source: Source;
  limit: number;
  seed: number;
  keepTowns: boolean;
  goal: Goal;
  label: (key: string) => string;
  onGoal: (goal: Goal) => void;
  onLoad: (plan: number[], message: string) => void;
}) {
  const { done, error, run, stop } = useBackground<ReturnType<typeof search>>();
  const [found, setFound] = useState<Found[]>([]);
  const goals = goalsOf(c, source);
  const chosen = goal === EVEN || goals.includes(goal) ? goal : "";
  const settings = `${source},${limit},${seed},${keepTowns}`;
  const title = (g: Goal) => (g === EVEN ? "人口偏差最小" : `${label(g)}領先最多區`);
  const show = (g: Goal, p: number[]) => {
    const n = resultOf(c, source, g, p);
    return g !== EVEN ? `${n} 區` : n > 0 && n < 0.01 ? "小於 0.01%" : `${n.toFixed(2)}%`;
  };
  // 不同票源或條件的結果不能放在一起比
  const current = found.filter((f) => f.key === settings);
  const rows = chosen && !current.some((f) => f.goal === chosen) ? [chosen] : [];

  const start = () =>
    run(
      { task: "search", county: c, source, goal: chosen, options: { seed, limit, keepTowns } },
      (result) =>
        setFound((old) => [
          ...old.filter((f) => f.key !== settings || f.goal !== chosen),
          { key: settings, goal: chosen, plan: renumber(c, result) },
        ]),
    );

  return (
    <section className="challenge">
      <h3>挑戰</h3>
      <p>選一個目標自己畫畫看，再和電腦找到的圖比較。選不同政黨，可以看到同一批選票能差多少。</p>
      <label className="pick">
        目標
        <select id="goal" value={chosen} onChange={(e) => onGoal(e.target.value)}>
          <option value="">請選擇</option>
          <option value={EVEN}>人口偏差最小</option>
          <optgroup label="領先最多區（依得票排列）">
            {goals.map((g) => (
              <option key={g} value={g}>
                {label(g)}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <div className="actions">
        {done === undefined ? (
          <button type="button" id="search" disabled={!chosen} onClick={start}>
            讓電腦找一張
          </button>
        ) : (
          <button type="button" onClick={stop}>
            取消
          </button>
        )}
      </div>
      {done !== undefined && (
        <p className="note" role="status">
          <progress max={1} value={done} /> 搜尋中 {Math.round(done * 100)}%
        </p>
      )}
      {error && <p className="reason">{error}。可以放寬人口偏差上限後再試。</p>}
      {(rows.length > 0 || current.length > 0) && (
        <>
          <Scroll label="挑戰">
            <table className="districts">
              <thead>
                <tr>
                  <th scope="col">目標</th>
                  <th scope="col">現行</th>
                  <th scope="col">你的</th>
                  <th scope="col">電腦找到</th>
                </tr>
              </thead>
              <tbody>
                {[...current, ...rows.map((g) => ({ goal: g, plan: null }))].map((f) => (
                  <tr key={f.goal}>
                    <th scope="row">{title(f.goal)}</th>
                    <td>{show(f.goal, officialPlan(c))}</td>
                    <td>{valid ? show(f.goal, plan) : "未通過檢查"}</td>
                    <td>
                      {f.plan ? (
                        <>
                          {show(f.goal, f.plan)}{" "}
                          <button
                            type="button"
                            aria-label={`載入${title(f.goal)}的圖`}
                            onClick={() =>
                              f.plan && onLoad(f.plan, `已載入電腦找到的圖：${title(f.goal)}。`)
                            }
                          >
                            載入
                          </button>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
          <p className="note">
            電腦的圖都通過檢查（人口偏差 ±{limit}%
            以內、各區連續），但只是搜尋到的最好結果，不保證沒有更好的。現行選區不一定符合這個上限。
          </p>
        </>
      )}
    </section>
  );
}
