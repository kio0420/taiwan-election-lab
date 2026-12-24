import type { ReactNode } from "react";
import {
  byDistrict,
  type Cell,
  type Contest,
  lead,
  type Meta,
  partyVotes,
  type Station,
  share,
  type Tally,
  toCell,
  turnout,
} from "./model";
import { partyColor, partyShort } from "./parties";
import { Scroll } from "./Scroll";

const int = new Intl.NumberFormat("zh-TW");
const pct = (n: number) => `${n.toFixed(1)}%`;

export const REASON: Record<Exclude<Cell["kind"], "ok">, string> = {
  merged: "與其他村里合併計票",
  few: "有效票少於 10，不顯示",
  none: "沒有這項選舉的投票所",
};

const Swatch = ({ party }: { party: number }) => (
  <i className="swatch" style={{ background: partyColor(party) }} />
);

interface Bar {
  key: string;
  name: string | undefined;
  tags: string[];
  won: string;
  party: number;
  pct: number;
  n: number;
}

const Bars = ({ rows }: { rows: Bar[] }) => (
  <ol className="bars">
    {rows.map((r) => (
      <li key={r.key}>
        <span className="who">
          {r.name}
          {r.tags.map((t) => (
            <small key={t}>{t}</small>
          ))}
          {r.won && <b className="won">{r.won}</b>}
        </span>
        <span className="num">
          {pct(r.pct)}
          <small>{int.format(r.n)} 票</small>
        </span>
        <span className="track">
          <span style={{ width: `${r.pct}%`, background: partyColor(r.party) }} />
        </span>
      </li>
    ))}
  </ol>
);

/** 全國有多個選舉區時，候選人太多，改以政黨合計呈現。 */
function PartyTotals({ tally, contest, meta }: { tally: Tally; contest: Contest; meta: Meta }) {
  const seats = new Map<number, number>();
  for (const o of contest.options) seats.set(o.party, (seats.get(o.party) ?? 0) + o.seats);
  const rows = [...partyVotes(tally, contest.options)]
    .sort((a, b) => b[1] - a[1])
    .map(([party, n]) => ({
      key: String(party),
      name: meta.parties[party],
      tags: [],
      won: seats.get(party) ? `${seats.get(party)} 席` : "",
      party,
      pct: share(n, tally),
      n,
    }));
  return (
    <>
      <Bars rows={rows} />
      <p className="note">各選舉區同黨候選人得票合計。選擇縣市可看候選人。</p>
    </>
  );
}

export function Result({
  cell,
  contest,
  meta,
  nation = false,
}: {
  cell: Cell;
  contest: Contest;
  meta: Meta;
  nation?: boolean;
}) {
  if (cell.kind !== "ok") return <p className="reason">{REASON[cell.kind]}</p>;
  const { tally } = cell;
  const isList = contest.id === "ly_party";
  return (
    <>
      <dl className="facts">
        <div>
          <dt>投票率</dt>
          <dd>{pct(turnout(tally))}</dd>
        </div>
        <div>
          <dt>選舉人數</dt>
          <dd>{int.format(tally.e)}</dd>
        </div>
        <div>
          <dt>有效票</dt>
          <dd>{int.format(tally.v)}</dd>
        </div>
        <div>
          <dt>無效票</dt>
          <dd>{int.format(tally.i)}</dd>
        </div>
      </dl>
      {nation && contest.scope !== "nation" ? (
        <PartyTotals tally={tally} contest={contest} meta={meta} />
      ) : (
        byDistrict(tally, contest.options).map((g) => (
          <div key={g.district}>
            {g.district && contest.scope !== "county" && <h4>{g.district}</h4>}
            <Bars
              rows={g.rows.map(({ option, n, pct }) => ({
                key: String(option.no),
                name: isList ? meta.parties[option.party] : option.name,
                tags: isList ? [] : [partyShort(option.party, meta.parties)],
                won: option.seats ? (isList ? `全國 ${option.seats} 席` : "當選") : "",
                party: option.party,
                pct,
                n,
              }))}
            />
          </div>
        ))
      )}
    </>
  );
}

export interface Child {
  code: string;
  name: string;
  cell: Cell;
  hasShape: boolean;
}

export function Children({
  items,
  title,
  contest,
  meta,
  selected,
  onPick,
}: {
  items: Child[];
  title: string;
  contest: Contest;
  meta: Meta;
  selected: string;
  onPick: (code: string) => void;
}) {
  return (
    <section>
      <h3>{title}</h3>
      <Scroll label={title}>
        <table>
          <thead>
            <tr>
              <th scope="col">地區</th>
              <th scope="col">領先政黨</th>
              <th scope="col">差距</th>
              <th scope="col">投票率</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ code, name, cell, hasShape }) => {
              const l = cell.kind === "ok" ? lead(cell.tally, contest.options) : null;
              return (
                <tr key={code} aria-current={code === selected || undefined}>
                  <th scope="row">
                    <button type="button" onClick={() => onPick(code)}>
                      {name}
                    </button>
                    {!hasShape && <small>地圖無圖形</small>}
                  </th>
                  {cell.kind === "ok" && l ? (
                    <>
                      <td>
                        {l.party === null ? (
                          "同票"
                        ) : (
                          <>
                            <Swatch party={l.party} />
                            {partyShort(l.party, meta.parties)}
                          </>
                        )}
                      </td>
                      <td className="n">{l.margin.toFixed(1)}</td>
                      <td className="n">{pct(turnout(cell.tally))}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="reason">
                      {cell.kind !== "ok" && REASON[cell.kind]}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </Scroll>
      <p className="note">差距是前兩名政黨得票率相差的百分點。</p>
    </section>
  );
}

export function Stations({
  title,
  stations,
  contest,
  meta,
  names,
}: {
  title: string;
  stations: Station[];
  contest: Contest;
  meta: Meta;
  names: Record<string, string>;
}): ReactNode {
  return (
    <section>
      <h3>{title}</h3>
      {stations.some((s) => !s.p) && (
        <p className="note">官方沒有提供這一年的投票所名稱與地址檔。</p>
      )}
      {stations.map((s) => {
        const cell = toCell(contest.id, s);
        return (
          <details key={s.n} className="station">
            <summary>
              第 {Number(s.n)} 投票所{s.p && `　${s.p}`}
              {s.a && <small>{s.a}</small>}
            </summary>
            {s.m && (
              <p className="note">
                合併 {s.g.length} 個村里：{s.g.map((c) => names[c]).join("、")}
              </p>
            )}
            <Result cell={cell} contest={contest} meta={meta} />
          </details>
        );
      })}
    </section>
  );
}
