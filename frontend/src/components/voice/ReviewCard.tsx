import { useEffect, useId, useState } from 'react'
import { interpretTranscript, MAX_TRANSCRIPT } from '../../lib/voice'
import { Card, PillButton } from '../ui'
import { EntryFields, type EntryFieldValues } from './EntryFields'

export interface ReviewValues extends EntryFieldValues {
  transcript: string
  keepAudio: boolean
  alsoLogMood: boolean
  alsoLogSymptoms: boolean
}

const fromText = (text: string): Omit<EntryFieldValues, 'tags'> => {
  const r = interpretTranscript(text)
  return { moods: r.moods, symptoms: r.symptoms, sleep: r.sleep ?? null }
}

export function ReviewCard({
  initialTranscript,
  audio,
  notice,
  saving,
  onSave,
  onDiscard,
}: {
  initialTranscript: string
  audio: Blob | null
  notice?: string | null
  saving: boolean
  onSave: (v: ReviewValues) => Promise<boolean>
  onDiscard: () => void
}) {
  const uid = useId()
  const [transcript, setTranscript] = useState(initialTranscript)
  const [fields, setFields] = useState<EntryFieldValues>(() => ({ ...fromText(initialTranscript), tags: [] }))
  const [keepAudio, setKeepAudio] = useState(false)
  const [alsoMood, setAlsoMood] = useState(true)
  const [alsoSymptoms, setAlsoSymptoms] = useState(false)
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!audio || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      setAudioUrl(null)
      return
    }
    const url = URL.createObjectURL(audio)
    setAudioUrl(url)
    return () => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
    }
  }, [audio])

  const hasMood = fields.moods.length > 0
  const hasSymptom = fields.symptoms.length > 0

  const save = async () => {
    const text = transcript.trim()
    if (!text) {
      setError('Add a few words before saving.')
      return
    }
    setError('')
    await onSave({
      ...fields,
      transcript: text,
      keepAudio: !!audio && keepAudio,
      alsoLogMood: hasMood && alsoMood,
      alsoLogSymptoms: hasSymptom && alsoSymptoms,
    })
  }

  return (
    <Card aria-labelledby={`${uid}-h`} className="flex flex-col gap-space-md">
      <h2 id={`${uid}-h`} className="font-headline-md text-headline-md text-on-surface">
        Check your entry
      </h2>
      {notice && (
        <p role="status" className="rounded-2xl bg-blush px-4 py-2 font-body-md text-body-md text-on-surface">
          {notice}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${uid}-t`} className="font-label-lg text-label-lg text-on-surface">
          What you said
        </label>
        <textarea
          id={`${uid}-t`}
          value={transcript}
          maxLength={MAX_TRANSCRIPT}
          rows={5}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${uid}-err` : undefined}
          onChange={(e) => {
            setTranscript(e.target.value)
            if (error) setError('')
          }}
          className="w-full rounded-2xl border border-hairline bg-surface-container-lowest p-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
        />
        {transcript.length > 18000 && (
          <p className="text-right font-body-sm text-body-sm text-secondary">
            {transcript.length} / {MAX_TRANSCRIPT}
          </p>
        )}
        {error && (
          <p id={`${uid}-err`} role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
        <div>
          <PillButton variant="micro" icon="auto_awesome" onClick={() => setFields((f) => ({ ...f, ...fromText(transcript) }))}>
            Suggest from my words
          </PillButton>
        </div>
      </div>

      <p className="font-body-sm text-body-sm text-secondary">Bunny picked these from your words. Check them before saving. This is not medical advice.</p>
      <EntryFields value={fields} onChange={setFields} />

      {audio && (
        <div className="flex flex-col gap-2">
          {audioUrl && <audio controls src={audioUrl} className="w-full" />}
          <div className="flex items-center justify-between gap-3">
            <span id={`${uid}-ka`} className="font-label-lg text-label-lg text-on-surface">
              Keep audio
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={keepAudio}
              aria-labelledby={`${uid}-ka`}
              onClick={() => setKeepAudio((v) => !v)}
              className={`relative h-7 w-12 rounded-full transition-colors ${keepAudio ? 'bg-primary-container' : 'bg-surface-container-high'}`}
            >
              <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${keepAudio ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          <p className="font-body-sm text-body-sm text-secondary">Audio is saved only if you turn this on. Saved audio is encrypted.</p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
          <input type="checkbox" className="h-5 w-5 accent-primary-container" checked={hasMood && alsoMood} disabled={!hasMood} onChange={(e) => setAlsoMood(e.target.checked)} />
          Also add my mood to the mood log
        </label>
        <label className="flex items-center gap-2 font-body-md text-body-md text-on-surface">
          <input type="checkbox" className="h-5 w-5 accent-primary-container" checked={hasSymptom && alsoSymptoms} disabled={!hasSymptom} onChange={(e) => setAlsoSymptoms(e.target.checked)} />
          Also add symptoms to my cycle log
        </label>
      </div>

      {confirming ? (
        <div role="alertdialog" aria-label="Discard this entry?" className="flex flex-col gap-2 rounded-2xl bg-blush p-4">
          <p className="font-label-lg text-label-lg text-on-surface">Discard this entry?</p>
          <div className="flex flex-wrap gap-2">
            <PillButton variant="dark" onClick={onDiscard}>
              Yes, discard
            </PillButton>
            <PillButton variant="ghost" onClick={() => setConfirming(false)}>
              Keep editing
            </PillButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <PillButton disabled={saving} onClick={save}>
            {saving ? 'Saving…' : 'Save entry'}
          </PillButton>
          <PillButton variant="ghost" onClick={() => setConfirming(true)}>
            Discard
          </PillButton>
        </div>
      )}
    </Card>
  )
}
