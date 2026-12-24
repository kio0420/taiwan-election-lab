import { useMemo, useState } from "react";
import { useData } from "./data";
import type { Meta } from "./model";

const normalize = (s: string) => s.trim().replaceAll("台", "臺");

export function Search({
  meta,
  onPick,
  onError,
}: {
  meta: Meta;
  onPick: (code: string) => void;
  onError: (m: string) => void;
}) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(false);
  const villages = useData<Record<string, Record<string, string>>>(
    active ? `${meta.year}/villages.json` : null,
    onError,
  );

  const places = useMemo(() => {
    const areas = Object.entries(meta.areas).map(([code, name]) => ({
      code,
      name: code.length === 8 ? `${meta.areas[code.slice(0, 5)]}${name}` : name,
    }));
    const small = Object.values(villages ?? {}).flatMap((group) =>
      Object.entries(group).map(([code, name]) => ({
        code,
        name: `${meta.areas[code.slice(0, 5)]}${meta.areas[code.slice(0, 8)]}${name}`,
      })),
    );
    return [...areas, ...small];
  }, [meta, villages]);

  const query = normalize(text);
  const found = query
    ? places
        .filter((p) => normalize(p.name).includes(query))
        .sort((a, b) => a.code.length - b.code.length)
    : [];
  const hits = found.slice(0, 8);

  const choose = (code: string) => {
    setText("");
    onPick(code);
  };

  return (
    <form
      className="search"
      onKeyDown={(e) => e.key === "Escape" && setText("")}
      onSubmit={(e) => {
        e.preventDefault();
        if (hits[0]) choose(hits[0].code);
      }}
    >
      <input
        id="search"
        type="search"
        aria-label="搜尋縣市、鄉鎮市區或村里"
        placeholder="搜尋村里，例如：光復里"
        autoComplete="off"
        value={text}
        onFocus={() => setActive(true)}
        onChange={(e) => setText(e.target.value)}
      />
      <span className="sr-only" role="status">
        {query && (villages || hits.length > 0) ? `找到 ${found.length} 個地名` : ""}
      </span>
      {query && (
        <ul>
          {hits.map((h) => (
            <li key={h.code}>
              <button type="button" onClick={() => choose(h.code)}>
                {h.name}
              </button>
            </li>
          ))}
          {found.length > hits.length && (
            <li className="empty">還有 {found.length - hits.length} 個，請加上縣市或鄉鎮名稱</li>
          )}
          {!hits.length && <li className="empty">{villages ? "找不到這個地名" : "載入地名中…"}</li>}
        </ul>
      )}
    </form>
  );
}
