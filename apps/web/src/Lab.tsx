import { OFFICIAL_ELECTIONS } from "@election-lab/electoral-engine";
import { useMemo, useState } from "react";
import { Header } from "./Header";
import {
  CURRENT,
  FORMULAS,
  type LabView,
  MAX_LIST,
  MAX_THRESHOLD,
  OVERHANGS,
  parseLab,
  type Row,
  SYSTEMS,
  simulate,
  smallestChanges,
  toLabHash,
} from "./lab";
import { useTitle } from "./page";
import { partyColor, partyShort } from "./parties";
import { Scroll } from "./Scroll";

const short = (r: Row) => partyShort(r.party, { [r.party]: r.name });
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** 席次長條。scale 讓上下兩條用同一比例。 */
function SeatBar({
  title,
  rows,
  seats,
  empty,
  scale,
}: {
  title: string;
  rows: Row[];
  seats: (r: Row) => number;
  empty: number;
  scale: number;
}) {
  const total = rows.reduce((s, r) => s + seats(r), 0) + empty;
  const width = (n: number) => `${(n / scale) * 100}%`;
  // 色塊太窄時不寫數字，避免重疊；完整數字在下方表格
  const fits = (n: number) => n / scale > (n < 10 ? 0.04 : n < 100 ? 0.065 : 0.1);
  return (
    <div className="seatbar">
      <h2>
        {title}
        <small>共 {total} 席</small>
      </h2>
      <div className="segments">
        {rows
          .filter((r) => seats(r) > 0)
          .map((r) => (
            <div
              key={r.party}
              style={{ width: width(seats(r)) }}
              title={`${r.name} ${seats(r)} 席`}
            >
              <i style={{ background: partyColor(r.party) }} />
              <span>
                {seats(r) / scale > 0.12 && <small>{short(r)}</small>}
                {fits(seats(r)) && seats(r)}
              </span>
            </div>
          ))}
        {empty > 0 && (
          <div style={{ width: width(empty) }} title={`無人遞補 ${empty} 席`}>
            <i className="empty-seat" />
            <span>
              {empty / scale > 0.15 && <small>缺額</small>}
              {fits(empty) && empty}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** 挑戰：讓使用者選的政黨多一席，最少要改什麼。 */
function OneMore({ view, change }: { view: LabView; change: (patch: Partial<LabView>) => void }) {
  const [picked, setPicked] = useState(0);
  const { election } = useMemo(() => simulate(view), [view]);
  // 換年份後，前一屆的政黨可能沒有參選
  const party = election.parties.find((p) => p.id === picked);
  const changes = useMemo(() => (party ? smallestChanges(view, party.id) : []), [view, party]);
  return (
    <section className="one-more">
      <h3>挑戰：讓某黨多一席</h3>
      <p>從上面的設定出發，一次只改一項，最少要改多少才能讓這個政黨多至少一席？</p>
      <label className="pick">
        政黨
        <select
          id="one-more"
          value={party?.id ?? 0}
          onChange={(e) => setPicked(Number(e.target.value))}
        >
          <option value={0}>請選擇</option>
          {election.parties
            .filter((p) => p.votes)
            .toSorted((a, b) => b.votes - a.votes)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
      {party && !changes.length && (
        <p className="reason">在可調整的範圍內，只改一項無法讓{party.name}增加席次。</p>
      )}
      {changes.length > 0 && (
        <Scroll label="挑戰：讓某黨多一席">
          <table>
            <thead>
              <tr>
                <th scope="col">改哪一項</th>
                <th scope="col">該黨席次</th>
                <th scope="col">總席次</th>
                <th scope="col">試試看</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((x) => (
                <tr key={x.item + x.to}>
                  <th scope="row">
                    {x.item}
                    <small>
                      {x.from} → {x.to}
                    </small>
                  </th>
                  <td>
                    {x.before} → {x.after}
                  </td>
                  <td>{x.total}</td>
                  <td>
                    <button
                      type="button"
                      aria-label={`套用：${x.item}改為${x.to}`}
                      onClick={() => change(x.patch)}
                    >
                      套用
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {changes.length > 0 && (
        <p className="note">
          門檻以 0.5 個百分點、席次以 1 席為單位尋找。不同項目無法比較大小，所以逐項列出。
        </p>
      )}
    </section>
  );
}

export function Lab() {
  const [view, setView] = useState(() => parseLab(location.hash));
  const [copied, setCopied] = useState(false);
  const change = (patch: Partial<LabView>) => {
    const next = { ...view, ...patch };
    setView(next);
    setCopied(false);
    // 拉動滑桿時不留下一長串上一頁紀錄
    history.replaceState(null, "", toLabHash(next));
  };

  const { election, rows, result, error } = useMemo(() => simulate(view), [view]);
  useTitle(`${election.year} 年｜選制實驗室`);
  const names = new Map(election.parties.map((p) => [String(p.id), p.name]));
  const readable = (line: string) => line.replace(/\{(\w+)\}/g, (_, id) => names.get(id) ?? id);
  const overhang = Object.entries(result?.overhang ?? {});
  const empty = result ? result.vacantListSeats + result.undecidedSeats : 0;
  const total = rows.reduce((s, r) => s + r.total, 0) + empty;
  const others = election.parties.filter(
    (p) => p.votes && !rows.some((r) => r.party === p.id),
  ).length;

  return (
    <div className="app">
      <Header page="lab" subtitle="同一批選票，換一種規則，席次會怎麼變？" />
      <main className="lab">
        <form className="settings" onSubmit={(e) => e.preventDefault()}>
          <label>
            使用哪一屆的選票
            <select
              id="year"
              value={view.year}
              onChange={(e) => change({ year: Number(e.target.value) })}
            >
              {OFFICIAL_ELECTIONS.toReversed().map((e) => (
                <option key={e.year} value={e.year}>
                  {e.year} 年立委選舉
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>制度</legend>
            {Object.entries(SYSTEMS).map(([k, label]) => (
              <label key={k} className="check">
                <input
                  type="radio"
                  name="system"
                  checked={view.system === k}
                  onChange={() => change({ system: k as LabView["system"] })}
                />
                {label}
              </label>
            ))}
            <p className="note">
              {view.system === "parallel"
                ? "政黨票只分配不分區席次，和區域當選數分開計算。"
                : "政黨票決定區域加不分區的總席次，扣掉區域當選數後，由不分區補足。"}
            </p>
          </fieldset>
          <label>
            政黨票門檻 <output>{view.threshold}%</output>
            <input
              id="threshold"
              type="range"
              min={0}
              max={MAX_THRESHOLD}
              step={0.5}
              value={view.threshold}
              onChange={(e) => change({ threshold: Number(e.target.value) })}
            />
          </label>
          <label>
            不分區席次 <output>{view.listSeats} 席</output>
            <input
              id="list"
              type="range"
              min={0}
              max={MAX_LIST}
              value={view.listSeats}
              onChange={(e) => change({ listSeats: Number(e.target.value) })}
            />
          </label>
          <label>
            分配公式
            <select
              id="formula"
              value={view.formula}
              onChange={(e) => change({ formula: e.target.value as LabView["formula"] })}
            >
              {Object.entries(FORMULAS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {view.system === "mmp" && (
            <label>
              超額席次
              <select
                id="overhang"
                value={view.overhang}
                onChange={(e) => change({ overhang: e.target.value as LabView["overhang"] })}
              >
                {Object.entries(OVERHANGS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="check">
            <input
              id="cap-list"
              type="checkbox"
              checked={view.capList}
              onChange={(e) => change({ capList: e.target.checked })}
            />
            名單人數照當年登記，不足就缺額
          </label>
          <div className="actions">
            <button type="button" onClick={() => change(CURRENT)}>
              還原現行制度
            </button>
            <button
              type="button"
              onClick={() =>
                navigator.clipboard
                  .writeText(new URL(toLabHash(view), location.href).href)
                  .then(() => setCopied(true))
              }
            >
              {copied ? "已複製" : "複製連結"}
            </button>
          </div>
        </form>

        <section className="outcome" aria-live="polite">
          {error && <p className="problem">{error}</p>}
          {result && (
            <>
              <SeatBar
                title="這組規則"
                rows={rows}
                seats={(r) => r.total}
                empty={empty}
                scale={Math.max(total, 113)}
              />
              <SeatBar
                title={`${election.year} 年實際結果`}
                rows={rows}
                seats={(r) => r.actual}
                empty={0}
                scale={Math.max(total, 113)}
              />
              {result.vacantListSeats > 0 && (
                <p className="note">
                  有 {result.vacantListSeats} 席沒有人遞補：名單人數不足，或沒有政黨達到門檻。
                </p>
              )}
              {result.undecidedSeats > 0 && (
                <p className="note">有 {result.undecidedSeats} 席因數值相同，須抽籤決定。</p>
              )}
              <Scroll label="各政黨席次">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">政黨</th>
                      <th scope="col">區域</th>
                      <th scope="col">原住民</th>
                      <th scope="col">不分區</th>
                      <th scope="col">合計</th>
                      <th scope="col">與實際差</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.party}>
                        <th scope="row">
                          <i className="swatch" style={{ background: partyColor(r.party) }} />
                          {short(r)}
                          <small>{r.share ? `${r.share.toFixed(1)}%` : "無政黨票"}</small>
                        </th>
                        <td>{r.district}</td>
                        <td>{r.indigenous}</td>
                        <td>{r.list}</td>
                        <td>
                          <b>{r.total}</b>
                        </td>
                        <td>{signed(r.total - r.actual)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
              <p className="note">
                政黨名稱旁是政黨票得票率。
                {others > 0 && `另有 ${others} 個政黨參選但沒有席次。`}
              </p>
              <dl className="facts">
                <div>
                  <dt>總席次</dt>
                  <dd>{total}</dd>
                </div>
                <div>
                  <dt>過半需要</dt>
                  <dd>{Math.floor(total / 2) + 1}</dd>
                </div>
                <div>
                  <dt>不成比例指數</dt>
                  <dd>{result.gallagherIndex.toFixed(1)}</dd>
                </div>
                {view.system === "mmp" && (
                  <div>
                    <dt>超額席次</dt>
                    <dd>{overhang.reduce((s, [, n]) => s + n, 0)}</dd>
                  </div>
                )}
              </dl>
              <p className="note">
                不成比例指數（Gallagher 指數）比較政黨票得票率與席次率，0 代表完全一致。
                {overhang.length > 0 &&
                  `超額席次：${overhang.map(([p, n]) => `${names.get(p)} ${n} 席`).join("、")}。`}
              </p>
              <details className="station">
                <summary>計算過程</summary>
                <ol className="trace">
                  {result.trace.map((line, i) => (
                    <li key={i}>{readable(line)}</li>
                  ))}
                </ol>
              </details>
            </>
          )}
          {result && <OneMore view={view} change={change} />}
          <p className="limit">
            這是「選票不變、規則改變」的計算。實際換制度時，政黨提名和選民投票方式也會改變，所以這不是預測。
          </p>
          <p className="note">
            區域 73 席與原住民 6 席沿用當年當選結果。
            {view.system === "mmp" &&
              "聯立制的假設：原住民席次不參與補償；無黨籍與未達門檻政黨保留區域席次，並先從總額扣除。"}
          </p>
        </section>
      </main>
      <footer>
        得票與當選結果：中央選舉委員會
        <a href="https://data.gov.tw/dataset/13119">選舉資料庫</a>
        ，依政府資料開放授權條款第 1 版使用。現行制度依《公職人員選舉罷免法》第 67 條計算。
      </footer>
    </div>
  );
}
