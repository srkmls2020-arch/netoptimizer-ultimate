import type { PingSample } from '@netoptimizer/core';

interface LiveChartProps {
  samples: PingSample[];
  height?: number;
  title?: string;
}

export function LiveChart({ samples, height = 190, title = 'Latencia en tiempo real (ms)' }: LiveChartProps) {
  const width = 640;
  const pad = { top: 20, right: 16, bottom: 26, left: 42 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const valid = samples.map((s) => s.latencyMs).filter((v): v is number => v !== null);
  const maxVal = Math.max(60, ...valid.map((v) => v * 1.18));

  const xAt = (i: number) => {
    if (samples.length <= 1) return pad.left + plotW / 2;
    return pad.left + (i / (samples.length - 1)) * plotW;
  };
  const yAt = (val: number) => pad.top + plotH - Math.min(1, val / maxVal) * plotH;

  const linePoints = samples
    .map((s, i) => (s.latencyMs !== null ? `${xAt(i).toFixed(1)},${yAt(s.latencyMs).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const areaPath =
    samples.length > 1 && linePoints
      ? `M ${pad.left},${pad.top + plotH} L ${linePoints.replace(/ /g, ' L ')} L ${xAt(samples.length - 1).toFixed(1)},${pad.top + plotH} Z`
      : '';

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span className="kpi-label">{title}</span>
        <span className="kpi-sub">
          {samples.length} muestras · pérdida: {samples.filter((s) => s.latencyMs === null).length}
        </span>
      </div>
      {samples.length === 0 ? (
        <div style={{ height, display: 'grid', placeItems: 'center', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
          Ejecuta un diagnóstico o inicia el Modo Gaming para graficar latencia real.
        </div>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          <defs>
            <linearGradient id="latGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((t) => {
            const y = pad.top + plotH * t;
            const label = Math.round(maxVal * (1 - t));
            return (
              <g key={t}>
                <line x1={pad.left} y1={y} x2={width - pad.right} y2={y} stroke="rgba(148,163,184,0.16)" strokeDasharray="4 4" />
                <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#8ea0c0">
                  {label}
                </text>
              </g>
            );
          })}

          {areaPath && <path d={areaPath} fill="url(#latGrad)" />}
          {linePoints && (
            <polyline fill="none" stroke="#38bdf8" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" points={linePoints} />
          )}

          {samples.map((s, i) =>
            s.latencyMs === null ? (
              <line
                key={s.seq}
                x1={xAt(i)}
                y1={pad.top}
                x2={xAt(i)}
                y2={pad.top + plotH}
                stroke="#ef4444"
                strokeWidth="2"
                opacity="0.7"
              />
            ) : (
              <circle
                key={s.seq}
                cx={xAt(i)}
                cy={yAt(s.latencyMs)}
                r="2.8"
                fill={s.latencyMs > 120 ? '#f59e0b' : '#22d3ee'}
              />
            )
          )}
        </svg>
      )}
    </div>
  );
}
