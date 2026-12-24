import {
  type Compared,
  compareVillages,
  convertible,
  difference,
  type Side,
  sideOfCell,
} from "./comparison";
import { useData } from "./data";
import { type Metric, yearLabel } from "./model";
import { REASON } from "./Panel";
import type { Pane } from "./pane";
import { partyColor, partyShort } from "./parties";
import { LATEST, signed, successors, type Town, toVillageHash } from "./profile";
import { Scroll } from "./Scroll";

const int = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 });

/** 從地圖上的（可能是舊的）村里連到檔案頁。 */
export function ProfileLinks({
  year,
  code,
  onError,
}: {
  year: number;
  code: string;
  onError: (m: string) => void;
}) {
  const links = useData<Record<string, Record<string, string[]>>>(
    year === LATEST ? null : "profile/links.json",
    onError,
  );
  const villages = useData<Record<string, Record<string, string>>>(
    `${LATEST}/villages.json`,
    onError,
  );
  if (!villages || (year !== LATEST && !links)) return null;
  const names = villages[code.slice(0, 5)] ?? {};
  const found = successors(links ?? {}, year, code).filter((c) => names[c]);
  return (
    <p className="profile-links">
      {found.map((c) => (
        <a key={c} href={toVillageHash({ code: c, contest: "president", year: 0 })}>
          {names[c]}歷年檔案
        </a>
      ))}
    </p>
  );
}

export function CompareTable({
  panes: [a, b],
  metric,
  party,
  parties,
  selected,
  onPick,
  onError,
}: {
  panes: [Pane, Pane];
  metric: Metric;
  party: number;
  parties: Record<string, string>;
  selected: string;
  onPick: (code: string) => void;
  onError: (m: string) => void;
}) {
  const crossYear = a.meta.year !== b.meta.year;
  const usesProfile = a.inTown && crossYear;
  const possible = !usesProfile || (convertible(a.contest.id) && convertible(b.contest.id));
  const town = useData<Town>(usesProfile && possible ? `profile/${a.town}.json` : null, onError);
  const title = a.inTown ? "各村里比較" : a.county ? "各鄉鎮市區比較" : "各縣市比較";

  if (!possible)
    return (
      <section>
        <h3>{title}</h3>
        <p className="reason">
          原住民選舉多與其他村里合併計票，沒有跨年份換算，不提供村里比較。請回到鄉鎮市區以上，或選其他選舉。
        </p>
      </section>
    );
  let rows: Compared[];
  if (usesProfile) {
    if (!town) return <p>載入中…</p>;
    rows = compareVillages(
      town,
      [
        { year: a.meta.year, contest: a.contest },
        { year: b.meta.year, contest: b.contest },
      ],
      metric,
      party,
    );
  } else {
    const side = (p: Pane, code: string): Side =>
      (metric === "share" || metric === "votes") && !p.ranked.includes(party)
        ? { value: null, note: "未參選" }
        : sideOfCell(p.cells[code], p.contest.options, metric, party, REASON);
    rows = Object.keys(a.cells).map((code) => ({
      code,
      name: a.names[code] ?? code,
      a: side(a, code),
      b: side(b, code),
    }));
  }

  const show = (s: Side) => {
    if (s.value !== null)
      return metric === "votes" ? int.format(s.value) : `${s.value.toFixed(1)}%`;
    if (s.party === undefined) return "—";
    if (s.party === null) return "同票";
    return (
      <>
        <i className="swatch" style={{ background: partyColor(s.party) }} />
        {partyShort(s.party, parties)}
      </>
    );
  };
  const gap = (row: Compared) => {
    const d = difference(row);
    if (d === null) return "—";
    if (metric !== "votes") return signed(d);
    const n = Math.round(d);
    return `${n > 0 ? "+" : n < 0 ? "−" : ""}${int.format(Math.abs(n))}`;
  };
  const notes = (row: Compared) =>
    [row.a.note && `A：${row.a.note}`, row.b.note && `B：${row.b.note}`].filter(Boolean).join("；");
  const what =
    metric === "leader"
      ? "領先政黨"
      : metric === "turnout"
        ? "投票率"
        : `${partyShort(party, parties)}${metric === "votes" ? "得票數" : "得票率"}`;

  return (
    <section>
      <h3>{title}</h3>
      <p className="note">
        {what}。A 是 {yearLabel(a.meta.year)} {a.contest.name}，B 是 {yearLabel(b.meta.year)}{" "}
        {b.contest.name}
        {metric !== "leader" && `；差是 B 減 A${metric === "votes" ? "" : "，單位為百分點"}`}。
      </p>
      <Scroll label={title}>
        <table className="compare">
          <thead>
            <tr>
              <th scope="col">地區</th>
              <th scope="col">A</th>
              <th scope="col">B</th>
              {metric !== "leader" && <th scope="col">差</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code} aria-current={row.code === selected || undefined}>
                <th scope="row">
                  {usesProfile ? (
                    <a href={toVillageHash({ code: row.code, contest: a.contest.id, year: 0 })}>
                      {row.name}
                    </a>
                  ) : (
                    <button type="button" onClick={() => onPick(row.code)}>
                      {row.name}
                    </button>
                  )}
                  {notes(row) && <small>{notes(row)}</small>}
                </th>
                <td>{show(row.a)}</td>
                <td>{show(row.b)}</td>
                {metric !== "leader" && <td>{gap(row)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {usesProfile && (
        <p className="note">
          表格以 {LATEST}{" "}
          年的村里範圍比較，所以可能與地圖上當年的村里不同。里界調整過的里以人口比例換算，
          不是實際開票。
        </p>
      )}
    </section>
  );
}
