import { checkPlan, type Leader, leaderOf, tallyPlan } from "@election-lab/electoral-engine";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChallengePanel } from "./ChallengePanel";
import { useData } from "./data";
import { EnsemblePanel } from "./EnsemblePanel";
import { Header } from "./Header";
import type { Paint, Shapes } from "./MapView";
import { tint } from "./model";
import { useTitle } from "./page";
import { partyColor, partyShort } from "./parties";
import {
  COUNTIES,
  type County,
  type DrawView,
  decodePlan,
  draw,
  encodePlan,
  fromFile,
  graphOf,
  LIMITS,
  labelUnits,
  officialPlan,
  parseDraw,
  problemsOf,
  SOURCES,
  type Source,
  toDrawHash,
  toFile,
  townOf,
  unitName,
} from "./plan";
import { signed } from "./profile";
import { Scroll } from "./Scroll";

const MapView = lazy(() => import("./MapView").then((m) => ({ default: m.MapView })));

/** 選區底色：淡色，刻意避開政黨色。辨識靠地圖上的編號與粗界線，不靠顏色。 */
const TINTS = [
  "#ffffff",
  "#ecd2a8",
  "#c9c3e6",
  "#cfe0a4",
  "#f0c0b4",
  "#b9dcd2",
  "#e2bfd6",
  "#ddd3bd",
  "#eae29a",
  "#c2cfdd",
  "#e6b98f",
  "#b6cf9f",
  "#d2b7a9",
];
const UNDO = 100;
const int = new Intl.NumberFormat("zh-TW");

export function Redraw() {
  const [view, setView] = useState(() => parseDraw(location.hash));
  const [error, setError] = useState("");
  const c = useData<County>(`redraw/${view.county}.json`, setError);
  const villages = useData<Shapes>(`geo/villages/${view.county}.json`, setError);
  const counties = useData<Shapes>("geo/counties.json", setError);
  const change = useCallback((patch: Partial<DrawView>) => {
    setView((old) => ({ ...old, ...patch }));
  }, []);
  // 塗選時每秒會改很多次，合併後再寫進網址；瀏覽器會限制 replaceState 的次數
  useEffect(() => {
    const timer = setTimeout(() => history.replaceState(null, "", toDrawHash(view)), 250);
    return () => clearTimeout(timer);
  }, [view]);

  useTitle("選區重畫｜台灣選舉資料平台");

  if (error)
    return (
      <main className="message">
        <p>{error}</p>
        <button type="button" onClick={() => location.reload()}>
          重新載入
        </button>
      </main>
    );
  return (
    <div className="app">
      <Header page="draw" subtitle="把村里重新分到各選區，看同一批選票的結果" />
      {c && villages ? (
        <Editor
          key={view.county}
          c={c}
          villages={villages}
          counties={counties}
          view={view}
          change={change}
        />
      ) : (
        <main className="message">載入中…</main>
      )}
      <footer>
        得票：中央選舉委員會<a href="https://data.gov.tw/dataset/13119">選舉資料庫</a>
        ；人口：內政部戶政司
        <a href="https://data.gov.tw/dataset/77145">現住人口數按性別及原住民身分分</a>
        ，依政府資料開放授權條款第 1 版使用。界線：內政部國土測繪中心
        <a href="https://data.gov.tw/dataset/7438">村里界圖</a>
        2026 年版，由本網站還原成 2024 年的村里並簡化。
      </footer>
    </div>
  );
}

const keyParty = (key: string) => (key.startsWith("i") ? 999 : Number(key));

function Editor({
  c,
  villages,
  counties,
  view,
  change,
}: {
  c: County;
  villages: Shapes;
  counties: Shapes | undefined;
  view: DrawView;
  change: (patch: Partial<DrawView>) => void;
}) {
  const { source, limit, seed, keepTowns, goal } = view;
  const official = useMemo(() => officialPlan(c), [c]);
  const [start] = useState(() => {
    if (!view.plan) return { plan: official, notice: "" };
    const plan = view.stamp === c.stamp ? decodePlan(view.plan, c.units.length, c.seats) : null;
    return plan
      ? { plan, notice: "" }
      : { plan: official, notice: "網址裡的選區圖無法讀取，或村里資料已更新，改為顯示現行選區。" };
  });
  const [plan, setPlan] = useState<number[]>(start.plan);
  const [past, setPast] = useState<number[][]>([]);
  const [notice, setNotice] = useState(start.notice);
  const [active, setActive] = useState(1);
  const [byTown, setByTown] = useState(false);
  const [painting, setPainting] = useState(false);
  const [byParty, setByParty] = useState(false);
  const [town, setTown] = useState(() => Object.keys(c.towns)[0] ?? "");
  const file = useRef<HTMLInputElement>(null);
  const latest = useRef(plan);

  const apply = useCallback(
    (next: number[], remember: boolean) => {
      const before = latest.current;
      if (remember) setPast((p) => [...p.slice(-UNDO + 1), before]);
      latest.current = next;
      setPlan(next);
      setNotice("");
      const same = next.every((d, i) => d === c.units[i]?.d);
      change({ plan: same ? "" : encodePlan(next), stamp: c.stamp });
    },
    [c, change],
  );
  const assign = (units: number[], district: number, remember = true) => {
    const next = [...latest.current];
    for (const i of units) next[i] = district;
    if (next.some((d, i) => d !== latest.current[i])) apply(next, remember);
  };
  const inTown = (code: string) => c.units.flatMap((_, i) => (townOf(c, i) === code ? [i] : []));
  const scope = (code: string) => {
    const i = Number(code);
    return byTown ? inTown(townOf(c, i)) : [i];
  };
  // 一筆塗選只記一次復原；第一個真正改變的村里才記
  const fresh = useRef(false);
  const brush = (code: string, first: boolean) => {
    if (first) fresh.current = true;
    if (!code) return;
    const before = latest.current;
    assign(scope(code), active, fresh.current);
    if (latest.current !== before) fresh.current = false;
  };
  const undo = () => {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    apply(last, false);
  };

  const graph = useMemo(() => graphOf(c), [c]);
  const drawing = useMemo(() => draw(c, villages), [c, villages]);
  const check = useMemo(() => checkPlan(graph, plan, limit), [graph, plan, limit]);
  const problems = problemsOf(c, check, limit);
  const leaders = useMemo(
    () => tallyPlan(plan, c.votes[source], c.seats).map(leaderOf),
    [plan, c, source],
  );
  const now = useMemo(
    () => tallyPlan(official, c.votes[source], c.seats).map(leaderOf),
    [official, c, source],
  );
  const label = (key: string) =>
    key.startsWith("i") ? `無黨籍 ${c.labels[key]}` : partyShort(Number(key), c.labels);

  const colour = useCallback(
    (d: number) => {
      const l = leaders[d - 1];
      if (!byParty || !d) return TINTS[d] ?? "#ffffff";
      if (!l?.key) return "#d3d3cd";
      return tint(partyColor(keyParty(l.key)), l.lead < 5 ? 0.35 : l.lead < 15 ? 0.6 : 0.9);
    },
    [leaders, byParty],
  );
  const paint = useMemo(() => {
    const out: Record<string, Paint> = {};
    c.units.forEach((u, i) => {
      const d = plan[i] ?? 0;
      const where = `${c.towns[townOf(c, i)]}${unitName(c, i)}`;
      out[i] = {
        color: colour(d),
        radius: null,
        label: "",
        detail: `${where}：${d ? `第 ${d} 選區` : "未指定"}，${int.format(u.p)} 人`,
        weight: u.p,
      };
    });
    return out;
  }, [c, plan, colour]);
  const borders = useMemo(
    () => drawing.shared.filter((s) => plan[s.a] !== plan[s.b]).flatMap((s) => s.lines),
    [drawing, plan],
  );
  const marks = useMemo(() => {
    const centre = new Map(drawing.shapes.features.map((f) => [f.properties.code, f.properties.c]));
    return labelUnits(c, drawing, check).map(([d, unit]) => ({
      at: centre.get(String(unit)) ?? ([0, 0] as [number, number]),
      text: String(d),
    }));
  }, [c, drawing, check]);

  const save = () => {
    const { name, text } = toFile(c, plan, check, limit);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const open = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      const next = fromFile(await chosen.text(), c);
      apply(next, true);
      setNotice("已讀入選區圖，並重新檢查。");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  };

  const keys = [...new Set([...now, ...leaders].flatMap((l) => (l.key ? [l.key] : [])))];
  const count = (list: Leader[], key: string) => list.filter((l) => l.key === key).length;
  const total = (key: string) => c.votes[source].reduce((s, v) => s + (v[key] ?? 0), 0);
  keys.sort((a, b) => total(b) - total(a));
  const chosen = inTown(town);

  return (
    <>
      <section className="controls" aria-label="選擇縣市與設定">
        <label>
          縣市
          <select
            id="county"
            value={c.county}
            onChange={(e) => change({ county: e.target.value, plan: "", stamp: "" })}
          >
            {Object.entries(COUNTIES).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          票源
          <select
            id="source"
            value={source}
            onChange={(e) => change({ source: e.target.value as Source })}
          >
            {Object.entries(SOURCES).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          人口偏差上限
          <select
            id="limit"
            value={limit}
            onChange={(e) => change({ limit: Number(e.target.value) })}
          >
            {LIMITS.map((l) => (
              <option key={l} value={l}>
                ±{l}%
              </option>
            ))}
          </select>
        </label>
        <label>
          地圖顏色
          <select
            id="colour"
            value={byParty ? "party" : "district"}
            onChange={(e) => setByParty(e.target.value === "party")}
          >
            <option value="district">依選區</option>
            <option value="party">依領先政黨</option>
          </select>
        </label>
      </section>

      <main>
        <div className="stage">
          <fieldset className="palette">
            <legend>點地圖指定到</legend>
            {Array.from({ length: c.seats + 1 }, (_, i) => (i + 1) % (c.seats + 1)).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={active === d}
                aria-label={d ? `第 ${d} 選區` : "清除，改為未指定"}
                style={{ background: TINTS[d] }}
                onClick={() => setActive(d)}
              >
                {d || "清除"}
              </button>
            ))}
            <button type="button" className="undo" disabled={!past.length} onClick={undo}>
              復原
            </button>
            <label className="check">
              <input
                id="by-town"
                type="checkbox"
                checked={byTown}
                onChange={(e) => setByTown(e.target.checked)}
              />
              一次整個鄉鎮市區
            </label>
            <label className="check">
              <input
                id="painting"
                type="checkbox"
                checked={painting}
                onChange={(e) => setPainting(e.target.checked)}
              />
              拖曳塗選
            </label>
          </fieldset>
          <Suspense fallback={<div className="map loading">載入地圖中…</div>}>
            <MapView
              title="選區圖，也可以用下方「用清單指定」操作"
              base={counties}
              shapes={drawing.shapes}
              paint={paint}
              selected=""
              showLabels={false}
              onPick={(code) => assign(scope(code), active)}
              borders={borders}
              marks={marks}
              brush={painting ? brush : undefined}
            />
          </Suspense>
          <div className="legend">
            <strong>數字是選區編號，粗線是選區界線</strong>
            {byParty &&
              keys.map((k) => (
                <span key={k}>
                  <i className="swatch" style={{ background: partyColor(keyParty(k)) }} />
                  {label(k)}
                </span>
              ))}
            {byParty && <small>顏色由淺到深：領先未滿 5、5 至 15、15 個百分點以上</small>}
            {painting && <small>塗選時地圖不會跟著移動；用右上角按鈕或滾輪縮放。</small>}
          </div>
        </div>

        <aside>
          <h2>
            {c.name}：{c.seats} 個選區
          </h2>
          <div className="verdict" role="status">
            {problems.length ? (
              <>
                <strong>尚未通過檢查，只能存成草稿</strong>
                <ul>
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </>
            ) : (
              <strong>通過檢查：村里沒有遺漏、各區連續、人口偏差在 ±{limit}% 以內</strong>
            )}
          </div>
          {notice && <p className="note">{notice}</p>}
          <div className="actions">
            <button type="button" id="export" disabled={problems.length > 0} onClick={save}>
              匯出選區圖
            </button>
            {problems.length > 0 && (
              <button type="button" id="draft" onClick={save}>
                存成草稿
              </button>
            )}
            <button type="button" onClick={() => file.current?.click()}>
              讀取檔案
            </button>
            <input
              ref={file}
              id="file"
              type="file"
              accept=".json,application/json"
              aria-label="讀取選區圖檔案"
              hidden
              onChange={(e) => {
                open(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>
          <div className="actions">
            <button type="button" onClick={() => apply(official, true)}>
              回到現行選區
            </button>
            <button
              type="button"
              onClick={() =>
                apply(
                  c.units.map(() => 0),
                  true,
                )
              }
            >
              全部清空
            </button>
          </div>
          <p className="note">網址會記住目前的選區圖，複製網址就能分享。</p>

          <h3>各選區</h3>
          <Scroll label="各選區">
            <table className="districts">
              <thead>
                <tr>
                  <th scope="col">選區</th>
                  <th scope="col">人口</th>
                  <th scope="col">偏差</th>
                  <th scope="col">連續</th>
                  <th scope="col">領先</th>
                </tr>
              </thead>
              <tbody>
                {check.districts.map((d, i) => {
                  const l = leaders[i];
                  return (
                    <tr key={i} aria-current={active === i + 1 || undefined}>
                      <th scope="row">
                        <button type="button" onClick={() => setActive(i + 1)}>
                          第 {i + 1}
                        </button>
                      </th>
                      <td>{int.format(d.population)}</td>
                      <td>
                        {signed(d.deviation)}%{check.uneven.includes(i + 1) && <small>超過</small>}
                      </td>
                      <td>
                        {d.pieces.length > 1
                          ? `分成 ${d.pieces.length} 塊`
                          : d.pieces.length
                            ? "是"
                            : "沒有村里"}
                      </td>
                      <td>
                        {l?.key ? (
                          <>
                            <i
                              className="swatch"
                              style={{ background: partyColor(keyParty(l.key)) }}
                            />
                            {label(l.key)} {l.share.toFixed(1)}%
                            <small>領先 {l.lead.toFixed(1)}</small>
                          </>
                        ) : d.pieces.length ? (
                          "同票"
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
          <p className="note">
            平均每區 {int.format(Math.round(graph.population.reduce((s, n) => s + n, 0) / c.seats))}{" "}
            人（2024 年 1 月戶籍人口，扣除原住民）。偏差是與平均相差的比例，領先是百分點。
          </p>

          <h3>領先的選區數</h3>
          <table className="districts">
            <thead>
              <tr>
                <th scope="col">政黨</th>
                <th scope="col">現行選區</th>
                <th scope="col">你的選區圖</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k}>
                  <th scope="row">
                    <i className="swatch" style={{ background: partyColor(keyParty(k)) }} />
                    {label(k)}
                  </th>
                  <td>{count(now, k)}</td>
                  <td>{count(leaders, k)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            {source === "ly_party"
              ? "用 2024 年不分區政黨票代替區域票，兩欄都是，所以「現行選區」不等於當年的當選結果。政黨票包含原住民選舉人投的票。"
              : "把 2024 年區域立委的票依政黨重新加總，僅供參考。各區候選人不同，換選區後票會受候選人影響；該黨沒提名的地方是 0 票。"}
          </p>
          <p className="limit">
            這是「選票不變、規則改變」的計算。實際換選區時，政黨提名和選民投票方式也會改變，所以這不是預測。
          </p>

          <ChallengePanel
            c={c}
            plan={plan}
            valid={problems.length === 0}
            source={source}
            limit={limit}
            seed={seed}
            keepTowns={keepTowns}
            goal={goal}
            label={label}
            onGoal={(next) => change({ goal: next })}
            onLoad={(next, message) => {
              apply(next, true);
              setNotice(message);
            }}
          />

          <EnsemblePanel
            c={c}
            plan={plan}
            complete={!check.unassigned.length}
            source={source}
            limit={limit}
            seed={seed}
            keepTowns={keepTowns}
            now={now}
            mine={leaders}
            label={label}
            onSettings={change}
            onLoad={(next, max, message) => {
              apply(next, true);
              change({ limit: max });
              setNotice(message);
            }}
          />

          <h3>用清單指定</h3>
          <label className="pick">
            鄉鎮市區
            <select id="town" value={town} onChange={(e) => setTown(e.target.value)}>
              {Object.entries(c.towns).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button type="button" onClick={() => assign(chosen, active)}>
              {c.towns[town]}全部指定到{active ? `第 ${active} 選區` : "「未指定」"}
            </button>
          </div>
          <ul className="assign">
            {chosen.map((i) => (
              <li key={i}>
                <label>
                  <span>
                    {unitName(c, i)}
                    {c.units[i]?.why && <small>{c.units[i]?.why}，必須在同一選區</small>}
                  </span>
                  <select value={plan[i]} onChange={(e) => assign([i], Number(e.target.value))}>
                    <option value={0}>未指定</option>
                    {check.districts.map((_, d) => (
                      <option key={d} value={d + 1}>
                        第 {d + 1}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>

          <h3>檢查方式</h3>
          <ul className="rules">
            <li>連續：村里必須共用一段界線才算相鄰，只有一個點相接不算。</li>
            {c.links.map((l) => (
              <li key={l}>人工定義為相鄰：{l}。</li>
            ))}
            <li>
              人口偏差：法律沒有訂上限。中選會 2018 年檢討選區時以 ±15% 為原則，這裡可以自行調整。
              {(() => {
                const over = checkPlan(graph, official, limit).uneven;
                return over.length
                  ? `以 2024 年 1 月人口計算，現行第 ${over.join("、")} 選區超過 ±${limit}%。`
                  : "";
              })()}
            </li>
            <li>只列應選兩席以上的縣市；應選一席的縣市整個就是一個選區。</li>
          </ul>
        </aside>
      </main>
    </>
  );
}
