import { useMemo } from "react";

/* Lightweight dependency-free SVG charts (works offline, no bundle bloat) */

export interface SeriesPoint {
  label: string;
  value: number;
}

export function BarChart({ data, height = 180, tone = "#2563EB", suffix = "" }: { data: SeriesPoint[]; height?: number; tone?: string; suffix?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="w-full overflow-x-auto">
      <div className="flex min-w-full items-end gap-1.5" style={{ height }}>
        {data.map((d) => (
          <div key={d.label} className="group flex min-w-[26px] flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[10px] font-medium tabular-nums text-slate-500 opacity-0 transition-opacity group-hover:opacity-100">
              {Math.round(d.value * 10) / 10}
              {suffix}
            </span>
            <div
              className="w-full rounded-t-md transition-all"
              style={{ height: `${(d.value / max) * (height - 34)}px`, background: `linear-gradient(180deg, ${tone}, ${tone}55)`, minHeight: d.value > 0 ? 3 : 0 }}
            />
            <span className="w-full truncate text-center text-[9px] text-slate-500">{d.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AreaChart({ data, height = 170, tone = "#38BDF8" }: { data: SeriesPoint[]; height?: number; tone?: string }) {
  const { path, area, max } = useMemo(() => {
    const max = Math.max(1, ...data.map((d) => d.value));
    const w = Math.max(320, data.length * 42);
    const h = height - 24;
    const pts = data.map((d, i) => [((i / Math.max(1, data.length - 1)) * (w - 20)) + 10, h - (d.value / max) * (h - 12) - 6]);
    const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const area = `${path} L${w - 10},${h} L10,${h} Z`;
    return { path, area, max, w, h };
  }, [data, height]);
  const w = Math.max(320, data.length * 42);
  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${height}`} width={w} height={height} className="min-w-full">
        <defs>
          <linearGradient id="areaGrad" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={tone} stopOpacity="0.35" />
            <stop offset="100%" stopColor={tone} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1="0" x2={w} y1={height - 24 - f * (height - 36)} y2={height - 24 - f * (height - 36)} stroke="#e2e8f0" strokeWidth="1" />
        ))}
        <path d={area} fill="url(#areaGrad)" />
        <path d={path} fill="none" stroke={tone} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (
          <text key={d.label + i} x={((i / Math.max(1, data.length - 1)) * (w - 20)) + 10} y={height - 6} textAnchor="middle" fontSize="9" fill="#64748B">
            {d.label}
          </text>
        ))}
      </svg>
      <p className="sr-only">max {max}</p>
    </div>
  );
}

const DONUT_COLORS = ["#2563EB", "#16A36A", "#E9A23B", "#DC4545", "#38BDF8", "#7C5CDB", "#64748B"];

export function DonutChart({ data, size = 150, thickness = 18, center }: { data: SeriesPoint[]; size?: number; thickness?: number; center?: string }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex items-center gap-4">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          {data.map((d, i) => {
            const len = (d.value / total) * c;
            const el = (
              <circle
                key={d.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={DONUT_COLORS[i % DONUT_COLORS.length]}
                strokeWidth={thickness}
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                strokeLinecap="butt"
              />
            );
            offset += len;
            return el;
          })}
        </g>
        <text x="50%" y="49%" textAnchor="middle" fontSize="20" fontWeight="600" fill="#172033">
          {center ?? total}
        </text>
        <text x="50%" y="62%" textAnchor="middle" fontSize="9" fill="#64748B">
          TOTAL
        </text>
      </svg>
      <ul className="space-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.label} className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
            <span className="text-slate-600">{d.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HBar({ items, tone = "#2563EB" }: { items: SeriesPoint[]; tone?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.label}>
          <div className="mb-1 flex justify-between text-xs">
            <span className="truncate text-slate-600">{i.label}</span>
            <span className="font-semibold tabular-nums text-slate-900">{i.value}</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full" style={{ width: `${(i.value / max) * 100}%`, background: tone }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

