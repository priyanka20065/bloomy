import { ProgressBar, ProgressRing } from '../ui'
import { MACRO_KEYS, type Macros } from '../../lib/nutrition'

const LABEL: Record<(typeof MACRO_KEYS)[number], string> = { protein: 'Protein', carbs: 'Carbs', fat: 'Fat', fiber: 'Fibre' }
const COLOR: Record<(typeof MACRO_KEYS)[number], string> = {
  protein: 'bg-secondary-fixed',
  carbs: 'bg-primary-container',
  fat: 'bg-tertiary-container',
  fiber: 'bg-peach',
}

/** Calorie ring and macro bars for a day. Every number is an estimate and says so. */
export function MacroSummary({ totals, targets, ringLabel = 'Calories eaten, estimated' }: { totals: Macros; targets: Macros; ringLabel?: string }) {
  const left = Math.round(targets.kcal - totals.kcal)
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row">
      <ProgressRing value={totals.kcal / targets.kcal} size={120} label={ringLabel}>
        <span className="font-label-sm text-label-sm uppercase text-on-surface-variant">{left >= 0 ? 'Left' : 'Over'}</span>
        <span className="font-title-md text-title-md font-bold text-on-surface" data-testid="kcal-left">
          {Math.abs(left).toLocaleString()}
        </span>
      </ProgressRing>
      <div className="flex w-full flex-1 flex-col gap-2.5">
        <p className="font-body-md text-body-md text-on-surface">
          <strong data-testid="kcal-total">{Math.round(totals.kcal).toLocaleString()}</strong> of about {Math.round(targets.kcal).toLocaleString()} kcal (estimate)
        </p>
        {MACRO_KEYS.map((k) => (
          <div key={k}>
            <div className="mb-1 flex justify-between font-label-sm text-label-sm text-on-surface-variant">
              <span>{LABEL[k]}</span>
              <span className="font-semibold text-on-surface" data-testid={`macro-${k}`}>
                {totals[k]} g / {targets[k]} g
              </span>
            </div>
            <ProgressBar value={totals[k] / targets[k]} color={COLOR[k]} label={`${LABEL[k]}, estimated`} />
          </div>
        ))}
      </div>
    </div>
  )
}
