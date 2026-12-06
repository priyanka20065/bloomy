/**
 * Food Scanner at /nutrition/food-scanner: photo in, editable estimate out. The photo is shrunk in the browser, sent
 * to the server for recognition and never stored. Every number is an estimate the person checks before logging.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, ErrorState, Icon, PillButton, SectionHeader } from '../components/ui'
import { Disclaimer, SelectField } from '../components/wellness/Fields'
import { TextInput } from '../components/ui/TextInput'
import { FoodSearch } from '../components/nutrition/FoodSearch'
import { ScanItemRow, rowFromFood, type ScanRow } from '../components/nutrition/ScanItemRow'
import { MEAL_DIARY_PATH, useOpenMealEditor } from '../components/nutrition/openMealEditor'
import { aiApi, type ScannedItem } from '../lib/aiApi'
import { ApiError } from '../lib/api'
import { pickLine } from '../lib/bunny/lines'
import { useBunnyBus } from '../lib/bunny/reactionBus'
import { toMealItem } from '../lib/foodScan'
import { useMeals } from '../lib/hooks/useMeals'
import { isQueuedSave } from '../lib/offline/offlineCreate'
import { MAX_UPLOAD_BYTES, checkImageFile, resizeImage } from '../lib/imageResize'
import { LIMITS, MEAL_LABEL, MEAL_TYPES, guessMealType, perServing, sumMacros, type MealDraft, type MealType } from '../lib/nutrition'

type Phase = 'idle' | 'scanning' | 'done' | 'error'
type AiState = 'checking' | 'on' | 'off'

export const PRIVACY_NOTE = 'Your photo is sent to the AI service for recognition and is not stored by Bloomly.'
const MAX_HINT = 200

export function FoodScanner() {
  const bus = useBunnyBus()
  const meals = useMeals()
  const openMealEditor = useOpenMealEditor()
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const seq = useRef(0)
  const resized = useRef<Blob | null>(null)

  const [ai, setAi] = useState<AiState>('checking')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [hint, setHint] = useState('')
  const [mealType, setMealType] = useState<MealType>(() => guessMealType())
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<ScanRow[]>([])
  const [notes, setNotes] = useState('')
  const [scanned, setScanned] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [logged, setLogged] = useState<MealType | null>(null)
  // True when the logged meal is stored on this device and waits to sync (offline create was queued).
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    let alive = true
    aiApi
      .status()
      .then((s) => alive && setAi(s.foodScan ? 'on' : 'off'))
      // Could not ask: try anyway. A real failure shows up as an error with a retry.
      .catch(() => alive && setAi('on'))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') {
      setPreview(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL?.(url)
  }, [file])

  const onFile = (f: File | undefined | null) => {
    if (!f) return
    const bad = checkImageFile(f)
    if (bad) {
      setFileError(bad)
      return
    }
    setFileError(null)
    setFile(f)
    resized.current = null
    setPhase('idle')
    setError(null)
    setRows([])
    setNotes('')
    setScanned(false)
    setLogged(null)
  }

  const scan = useCallback(async () => {
    if (!file) return
    setPhase('scanning')
    setError(null)
    setProblems([])
    const release = bus.hold('thinking', { line: pickLine('thinking') })
    try {
      const blob = resized.current ?? (await resizeImage(file))
      if (blob.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'That photo is still too large after shrinking. Please try another one.')
      resized.current = blob
      const res = await aiApi.foodScan(blob, { hint, mealType })
      const found: ScanRow[] = (res.items as ScannedItem[]).map((s) => {
        const item = toMealItem(s)
        return { key: ++seq.current, item, base: perServing(item), baseGrams: item.grams, confidence: s.confidence, servingLabel: s.servingLabel || undefined }
      })
      setRows(found)
      setNotes(res.notes ?? '')
      setScanned(found.length > 0)
      setPhase('done')
      bus.react('curious', { line: pickLine('curious') })
    } catch (e) {
      if (e instanceof ApiError && e.status === 503 && e.code === 'ai_disabled') {
        setAi('off')
        setPhase('idle')
      } else {
        setError(e instanceof ApiError ? e.message : 'We could not read that photo. Please try again or choose another one.')
        setPhase('error')
      }
    } finally {
      release()
    }
  }, [bus, file, hint, mealType])

  const draft = (): MealDraft => ({
    mealType,
    items: rows.map((r) => r.item),
    source: scanned ? 'scan' : rows.some((r) => r.item.foodId) ? 'database' : 'manual',
  })

  const confirm = async () => {
    const errs: string[] = []
    if (rows.length === 0) errs.push('Add at least one food.')
    for (const r of rows) {
      const label = r.item.name.trim() || 'A food'
      if (!r.item.name.trim()) errs.push('Every food needs a name.')
      if (r.item.kcal > LIMITS.itemKcalMax) errs.push(`${label}: calories per food can be at most ${LIMITS.itemKcalMax}. Try fewer servings.`)
      if (Math.max(r.item.protein, r.item.carbs, r.item.fat, r.item.fiber) > LIMITS.itemMacroMax) errs.push(`${label}: a nutrient is above ${LIMITS.itemMacroMax} g. Try fewer servings.`)
    }
    setProblems([...new Set(errs)])
    if (errs.length) return
    setSaving(true)
    const saved = await meals.log(draft(), meals.today)
    setSaving(false)
    if (!saved) return
    setWaiting(isQueuedSave(saved))
    setLogged(mealType)
  }

  const reset = () => {
    setFile(null)
    resized.current = null
    setRows([])
    setNotes('')
    setScanned(false)
    setPhase('idle')
    setError(null)
    setLogged(null)
    setHint('')
  }

  const totals = sumMacros(rows.map((r) => r.item))
  const off = ai === 'off'
  const showMeal = phase === 'done' || phase === 'error' || off || rows.length > 0
  const addFood = (f: Parameters<typeof rowFromFood>[1]) => {
    if (rows.length >= LIMITS.maxItems) return setProblems([`A meal can hold at most ${LIMITS.maxItems} foods.`])
    setProblems([])
    setRows((l) => [...l, rowFromFood(++seq.current, f)])
  }

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Food Scanner</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Snap your meal. Let's understand what's on your plate!</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <div className="flex flex-col gap-space-md">
          <div className="overflow-hidden rounded-lg bg-surface-container shadow-[0_12px_32px_-6px_rgba(111,87,110,0.12)]">
            <div className="relative h-72 w-full overflow-hidden bg-gradient-to-br from-peach via-blush to-tertiary-fixed sm:h-80">
              {preview ? (
                <img src={preview} alt="Your meal photo" className="h-full w-full object-cover" />
              ) : (
                <>
                  <span aria-hidden="true" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 select-none text-[72px] opacity-80">🍽️</span>
                  <div aria-hidden="true" className="pointer-events-none absolute inset-6 rounded-2xl border-2 border-dashed border-primary-container/90 bg-primary/5">
                    <i className="absolute -left-1 -top-1 h-3 w-3 border-l-2 border-t-2 border-primary-fixed" />
                    <i className="absolute -right-1 -top-1 h-3 w-3 border-r-2 border-t-2 border-primary-fixed" />
                    <i className="absolute -bottom-1 -left-1 h-3 w-3 border-b-2 border-l-2 border-primary-fixed" />
                    <i className="absolute -bottom-1 -right-1 h-3 w-3 border-b-2 border-r-2 border-primary-fixed" />
                  </div>
                  <p className="absolute inset-x-0 bottom-4 text-center font-label-md text-label-md text-on-surface">Place your plate inside the frame</p>
                </>
              )}
              {phase === 'scanning' && (
                <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-inverse-surface/60 text-white backdrop-blur-[2px]">
                  <Icon name="auto_awesome" className="animate-pulse text-[36px]" />
                  <span className="font-label-lg text-label-lg">Looking at your plate…</span>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-space-sm bg-surface-container-lowest p-space-md">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <PillButton variant="primary" icon="photo_camera" className="!py-2.5" onClick={() => camera.current?.click()}>
                  Take photo
                </PillButton>
                <PillButton variant="micro" icon="photo_library" className="!h-11 !bg-surface-container-high" onClick={() => gallery.current?.click()}>
                  Upload from gallery
                </PillButton>
                <PillButton variant="micro" icon="edit_note" className="!h-11 !bg-surface-container-high" onClick={() => openMealEditor({ mealType, items: [], source: 'manual' })}>
                  Manual entry
                </PillButton>
              </div>
              <input ref={camera} type="file" accept="image/*" capture="environment" aria-label="Take a photo" data-testid="camera-input" className="sr-only" tabIndex={-1} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
              <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Upload a photo from your gallery" data-testid="gallery-input" className="sr-only" tabIndex={-1} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
              {fileError && (
                <p role="alert" className="font-body-sm text-body-sm text-error">
                  {fileError}
                </p>
              )}
              <Disclaimer>{off ? 'Your photo stays on this device. It is only shown here for reference.' : PRIVACY_NOTE}</Disclaimer>
            </div>
          </div>

          {file && !off && (
            <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg" aria-label="Scan options">
              <SectionHeader icon="tune" accent="lavender" title="Before you scan" className="!mb-0" />
              <TextInput label="What is it? (optional)" value={hint} maxLength={MAX_HINT} placeholder="e.g. homemade rajma chawal" onChange={(e) => setHint(e.target.value)} />
              <SelectField label="Meal" value={mealType} onChange={(v) => setMealType(v as MealType)}>
                {MEAL_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {MEAL_LABEL[t]}
                  </option>
                ))}
              </SelectField>
              <PillButton variant="primary" icon="auto_awesome" fullWidth disabled={phase === 'scanning'} onClick={() => void scan()}>
                {phase === 'scanning' ? 'Analysing…' : phase === 'idle' ? 'Analyse photo' : 'Analyse again'}
              </PillButton>
            </Card>
          )}
        </div>

        <div className="flex flex-col gap-space-md">
          {off && (
            <Card variant="soft" className="flex flex-col gap-2 !rounded-xl !p-space-lg" aria-label="AI not switched on">
              <div className="flex items-center gap-2">
                <Icon name="info" className="text-[22px] text-secondary" />
                <h3 className="font-title-md text-title-md text-on-surface">AI food recognition isn't switched on yet</h3>
              </div>
              <p className="font-body-md text-body-md text-on-surface-variant">
                You can still log this meal: search the food database below, or add it by hand.
                {file ? ' Your photo is shown for reference.' : ''}
              </p>
            </Card>
          )}
          {phase === 'error' && error && <ErrorState message={error} onRetry={() => void scan()} />}
          {phase === 'done' && rows.length === 0 && (
            <Card variant="soft" className="!rounded-xl !p-space-lg">
              <p className="font-body-md text-body-md text-on-surface">We could not spot any food in that photo. Try a closer, brighter shot, or add the foods below.</p>
            </Card>
          )}

          {logged ? (
            <Card className="flex flex-col items-center gap-3 !rounded-xl !p-space-lg text-center" aria-label="Meal logged">
              <Icon name="check_circle" filled className="text-[40px] text-tertiary" />
              <h3 className="font-title-md text-title-md text-on-surface">Logged to {MEAL_LABEL[logged].toLowerCase()}</h3>
              {waiting && <p className="font-body-md text-body-md text-on-surface-variant">Saved on this device. Waiting to sync.</p>}
              <div className="flex flex-wrap justify-center gap-2">
                <Link to={MEAL_DIARY_PATH} className="inline-flex h-9 items-center rounded-full bg-primary-container px-3.5 font-label-lg text-label-lg text-on-primary-container shadow-glow-sm">
                  Open meal diary
                </Link>
                <PillButton variant="compactWhite" icon="photo_camera" onClick={reset}>
                  Scan another meal
                </PillButton>
              </div>
            </Card>
          ) : (
            showMeal && (
              <Card className="flex flex-col gap-space-sm !rounded-xl !p-space-lg" aria-label="Your meal">
                <SectionHeader icon="restaurant" accent="peach" title={scanned ? 'What we found' : 'Your meal'} className="!mb-0" />
                {notes && <p className="font-body-sm text-body-sm text-secondary">{notes}</p>}
                {rows.length === 0 ? (
                  <p className="font-body-md text-body-md text-on-surface-variant">Nothing here yet. Search the database or add a food by hand.</p>
                ) : (
                  <ul className="flex flex-col gap-2" aria-label="Detected foods">
                    {rows.map((r) => (
                      <ScanItemRow
                        key={r.key}
                        row={r}
                        onChange={(next) => setRows((l) => l.map((x) => (x.key === r.key ? next : x)))}
                        onSwap={(f) => setRows((l) => l.map((x) => (x.key === r.key ? rowFromFood(r.key, f) : x)))}
                        onRemove={() => setRows((l) => l.filter((x) => x.key !== r.key))}
                      />
                    ))}
                  </ul>
                )}
                <p className="font-label-lg text-label-lg text-on-surface" data-testid="scan-total">
                  Total: ~{totals.kcal} kcal · Protein {totals.protein} g · Carbs {totals.carbs} g · Fat {totals.fat} g · Fibre {totals.fiber} g
                </p>
                <FoodSearch label="Add a food from the database" onPick={addFood} />
                <div>
                  <PillButton variant="compactPlum" icon="edit_note" onClick={() => openMealEditor(draft())}>
                    Add by hand or review in the full editor
                  </PillButton>
                </div>
                <SelectField label="Log to" value={mealType} onChange={(v) => setMealType(v as MealType)}>
                  {MEAL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {MEAL_LABEL[t]}
                    </option>
                  ))}
                </SelectField>
                <Disclaimer>Values are estimates from a photo or the food database, not exact and not medical advice. Please check them before you log.</Disclaimer>
                {problems.length > 0 && (
                  <ul role="alert" className="list-disc rounded-2xl bg-error-container p-3 pl-7 font-body-sm text-body-sm text-on-error-container">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                )}
                <PillButton variant="primary" icon="check_circle" fullWidth disabled={saving} onClick={() => void confirm()}>
                  {saving ? 'Saving…' : `Confirm & log to ${MEAL_LABEL[mealType].toLowerCase()}`}
                </PillButton>
              </Card>
            )
          )}
        </div>
      </div>
    </>
  )
}
