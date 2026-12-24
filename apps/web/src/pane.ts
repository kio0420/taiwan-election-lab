import { useMemo } from "react";
import { useData } from "./data";
import type { Shapes } from "./MapView";
import {
  type Cell,
  type Contest,
  type Meta,
  partyVotes,
  type Station,
  type Tally,
  toCell,
  villageCells,
} from "./model";

/** 一張地圖需要的全部資料：某年、某項選舉、某個地區。 */
export interface Pane {
  meta: Meta;
  contest: Contest;
  county: string;
  town: string;
  village: string;
  inTown: boolean;
  totals: Record<string, Tally> | undefined;
  counties: Shapes | undefined;
  shapes: Shapes | undefined;
  /** 該區當年的里都沒有可用圖形，地圖只畫區的範圍 */
  outlineOnly: boolean;
  names: Record<string, string>;
  villageNames: Record<string, string>;
  stations: Station[];
  cells: Record<string, Cell>;
  /** 依全國得票數排列的政黨 */
  ranked: number[];
}

/** year 為 0 時不載入，回傳 undefined。 */
export function usePane(
  year: number,
  contestId: string,
  area: string,
  onError: (m: string) => void,
): Pane | undefined {
  const meta = useData<Meta>(year ? `${year}/meta.json` : null, onError);
  const contest = meta?.contests.find((c) => c.id === contestId) ?? meta?.contests[0];
  const county = meta?.areas[area.slice(0, 5)] ? area.slice(0, 5) : "";
  const townCode = area.slice(0, 8);
  const inTown = Boolean(county && townCode.length === 8 && meta?.areas[townCode]);
  const town = inTown ? townCode : "";
  const results = contest && `${year}/results/${contest.id}`;

  const totals = useData<Record<string, Tally>>(results ? `${results}.json` : null, onError);
  const counties = useData<Shapes>("geo/counties.json", onError);
  const towns = useData<Shapes>(county ? `geo/towns/${county}.json` : null, onError);
  const villageShapes = useData<Shapes>(inTown ? `geo/villages/${county}.json` : null, onError);
  const allStations = useData<Station[]>(
    inTown && results && totals?.[county] ? `${results}/${county}.json` : null,
    onError,
  );
  const allVillages = useData<Record<string, Record<string, string>>>(
    inTown ? `${year}/villages.json` : null,
    onError,
  );

  const villageNames = useMemo(() => {
    const all = allVillages?.[county] ?? {};
    return Object.fromEntries(Object.entries(all).filter(([c]) => c.startsWith(town)));
  }, [allVillages, county, town]);
  const stations = useMemo(
    () => (allStations ?? []).filter((s) => s.t === town),
    [allStations, town],
  );
  const shapes = useMemo(() => {
    if (!inTown) return county ? towns : counties;
    if (!villageShapes || !allVillages) return undefined;
    const features = villageShapes.features.filter(
      ({ properties: { code } }) => villageNames[code] && !meta?.noShape.includes(code),
    );
    if (features.length) return { ...villageShapes, features };
    // 整個區的里都沒有可用圖形，只畫出這個區的範圍
    return (
      towns && { ...towns, features: towns.features.filter((f) => f.properties.code === town) }
    );
  }, [inTown, county, town, counties, towns, villageShapes, allVillages, villageNames, meta]);
  const outlineOnly = inTown && shapes?.features[0]?.properties.code === town;

  const cells = useMemo(() => {
    const out: Record<string, Cell> = {};
    if (!meta || !contest) return out;
    if (inTown) {
      if (!allStations && totals?.[county]) return out;
      const found = villageCells(contest.id, stations);
      for (const code of Object.keys(villageNames)) out[code] = found[code] ?? { kind: "none" };
      return out;
    }
    if (!totals) return out;
    const length = county ? 8 : 5;
    for (const code of Object.keys(meta.areas).sort()) {
      if (code.length === length && code.startsWith(county))
        out[code] = toCell(contest.id, totals[code]);
    }
    return out;
  }, [inTown, allStations, stations, villageNames, totals, county, meta, contest]);

  const ranked = useMemo(() => {
    const nation = totals?.["00000"];
    if (!nation || !contest) return [];
    return [...partyVotes(nation, contest.options)].sort((a, b) => b[1] - a[1]).map(([p]) => p);
  }, [totals, contest]);

  if (!meta || !contest) return undefined;
  return {
    ...{ meta, contest, county, town, inTown, totals, counties, shapes, stations, cells, ranked },
    village: villageNames[area] ? area : "",
    outlineOnly,
    names: outlineOnly
      ? { ...villageNames, [town]: meta.areas[town] ?? "" }
      : inTown
        ? villageNames
        : meta.areas,
    villageNames,
  };
}
