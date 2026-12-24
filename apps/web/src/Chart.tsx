import { useEffect, useRef, useState } from "react";
import { axis } from "./profile";

export interface Series {
  name: string;
  color: string;
  /** 沒有資料的年份不要放進來，線會斷開 */
  points: { year: number; value: number; converted: boolean }[];
}

/** 線尾的名稱最多四個字，全名在圖例。 */
const brief = (name: string) => (name.length > 4 ? `${name.slice(0, 3)}…` : name);

const HEIGHT = 240;
const PAD = { top: 14, right: 92, bottom: 28, left: 44 };

/** 折線圖。空心點是換算值；完整數字在圖下的表格。 */
export function LineChart({
  title,
  years,
  series,
  zero,
}: {
  title: string;
  years: number[];
  series: Series[];
  zero: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number>();
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => e && setWidth(Math.max(260, e.contentRect.width)));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const ticks = axis(
    series.flatMap((s) => s.points.map((p) => p.value)),
    zero,
  );
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 100;
  const first = years[0] ?? 0;
  const span = (years.at(-1) ?? 0) - first || 1;
  const inner = width - PAD.left - PAD.right - 24;
  const x = (year: number) => PAD.left + 12 + ((year - first) / span) * inner;
  const y = (value: number) =>
    PAD.top + (1 - (value - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);

  // 相鄰兩次選舉都有資料才連線
  const segments = (s: Series, own: number[]) =>
    own.slice(1).flatMap((year, i) => {
      const a = s.points.find((p) => p.year === own[i]);
      const b = s.points.find((p) => p.year === year);
      return a && b ? [{ a, b }] : [];
    });
  // 線尾標數值；同一年的標籤太近時只留排在前面的
  const placed: { year: number; at: number }[] = [];
  const ends = series.flatMap((s) => {
    const last = s.points.at(-1);
    if (!last) return [];
    const at = y(last.value);
    if (placed.some((p) => p.year === last.year && Math.abs(p.at - at) < 15)) return [];
    placed.push({ year: last.year, at });
    return [{ name: s.name, last, at }];
  });
  const here = series.flatMap((s) => {
    const p = s.points.find((q) => q.year === hover);
    return p ? [{ ...p, name: s.name, color: s.color }] : [];
  });
  const slot = inner / Math.max(1, years.length - 1);

  return (
    <figure className="chart" ref={box}>
      <figcaption>
        <strong>{title}</strong>
        {series.map((s) => (
          <span key={s.name}>
            <i className="line-key" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </figcaption>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${title}，數字見下方表格`}
        onPointerLeave={() => setHover(undefined)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {t}%
            </text>
          </g>
        ))}
        {years.map((year) => (
          <text key={year} x={x(year)} y={HEIGHT - 8} textAnchor="middle">
            {year === 2010 ? "2009／10" : year}
          </text>
        ))}
        {hover !== undefined && (
          <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(low)} className="cross" />
        )}
        {series.map((s) => (
          <g key={s.name}>
            {segments(
              s,
              years.filter((v) => v % 4 === (s.points[0]?.year ?? 0) % 4),
            ).map(({ a, b }) => (
              <line
                key={a.year}
                x1={x(a.year)}
                y1={y(a.value)}
                x2={x(b.year)}
                y2={y(b.value)}
                stroke={s.color}
                strokeWidth={2}
                strokeLinecap="round"
              />
            ))}
            {s.points.map((p) => (
              <g key={p.year}>
                <circle cx={x(p.year)} cy={y(p.value)} r={7} fill="#fff" />
                <circle
                  cx={x(p.year)}
                  cy={y(p.value)}
                  r={p.converted ? 4 : 5}
                  fill={p.converted ? "#fff" : s.color}
                  stroke={s.color}
                  strokeWidth={p.converted ? 2 : 0}
                />
              </g>
            ))}
          </g>
        ))}
        {ends.map((e) => (
          <text key={e.name} x={x(e.last.year) + 12} y={e.at + 4} className="end">
            {brief(e.name)} {e.last.value.toFixed(1)}%
          </text>
        ))}
        {years.map((year) => (
          <rect
            key={year}
            x={x(year) - slot / 2}
            y={0}
            width={slot}
            height={HEIGHT}
            fill="transparent"
            onPointerEnter={() => setHover(year)}
            onPointerDown={() => setHover(year)}
          />
        ))}
      </svg>
      {here.length > 0 && hover !== undefined && (
        <div
          className="chart-tip"
          style={x(hover) > width / 2 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }}
        >
          <b>{hover} 年</b>
          {here
            .sort((a, b) => b.value - a.value)
            .map((p) => (
              <span key={p.name}>
                <i className="line-key" style={{ background: p.color }} />
                {p.name} {p.value.toFixed(1)}%{p.converted && "（換算）"}
              </span>
            ))}
        </div>
      )}
    </figure>
  );
}
