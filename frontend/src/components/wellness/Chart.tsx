import { cn } from '../../lib/cn'

export interface ChartPoint {
  label: string
  value: number | null
}

const W = 300
const H = 120
const PAD = 16

const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString()

/**
 * Small SVG bar or line chart. The picture is decorative; the same numbers are in the figure's accessible
 * name and in a visually hidden table, so nothing depends on seeing the chart.
 */
export function Chart({ title, unit = '', points, kind = 'bar', max, className }: { title: string; unit?: string; points: ChartPoint[]; kind?: 'bar' | 'line'; max?: number; className?: string }) {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null)
  const hi = max ?? Math.max(1, ...vals)
  const lo = kind === 'line' && vals.length ? Math.min(...vals) : 0
  const span = hi - lo || 1
  const step = (W - 2 * PAD) / Math.max(1, points.length)
  const x = (i: number) => PAD + step * i + step / 2
  const y = (v: number) => H - PAD - ((v - lo) / span) * (H - 2 * PAD)
  const summary = points.map((p) => `${p.label}: ${p.value === null ? 'no data' : `${fmt(p.value)}${unit ? ` ${unit}` : ''}`}`).join('; ')
  const line = points
    .map((p, i) => (p.value === null ? null : `${x(i)},${y(p.value)}`))
    .filter(Boolean)
    .join(' ')
  return (
    <figure className={cn('m-0 flex flex-col gap-1', className)} aria-label={`${title}. ${vals.length ? summary : 'No data yet'}`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" aria-hidden="true" focusable="false">
        <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="stroke-hairline" strokeWidth="1" />
        {kind === 'bar' &&
          points.map((p, i) =>
            p.value === null ? (
              <circle key={i} cx={x(i)} cy={H - PAD - 2} r="2" className="fill-surface-container-highest" />
            ) : (
              <rect key={i} x={x(i) - step * 0.3} width={step * 0.6} y={y(p.value)} height={Math.max(2, H - PAD - y(p.value))} rx="4" className="fill-primary-container" />
            ),
          )}
        {kind === 'line' && vals.length > 1 && <polyline points={line} fill="none" className="stroke-primary" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {kind === 'line' && points.map((p, i) => p.value !== null && <circle key={i} cx={x(i)} cy={y(p.value)} r="3.5" className="fill-primary" />)}
      </svg>
      <div className="flex justify-between px-1 font-label-sm text-label-sm text-secondary" aria-hidden="true">
        <span>{points[0]?.label}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Value{unit ? ` (${unit})` : ''}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.label}</th>
              <td>{p.value === null ? 'no data' : fmt(p.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
