/** Voice Diary: record or type an entry, review it, save it; history with search, playback, edit and delete. */
import { useEffect, useMemo, useState } from 'react'
import { ReviewCard, type ReviewValues } from '../components/voice/ReviewCard'
import { VoiceHistory } from '../components/voice/VoiceHistory'
import { VoiceRecorder, type CapturedVoice } from '../components/voice/VoiceRecorder'
import { Card, ErrorState, SectionHeader, useToast } from '../components/ui'
import { aiApi } from '../lib/aiApi'
import { addDays, parseISO, todayISO, toISO } from '../lib/dates'
import { useVoiceDiary } from '../lib/hooks/useVoiceDiary'
import { hhmm } from '../lib/voice'
export function VoiceDiary() {
  const today = useMemo(() => todayISO(), [])
  const range = useMemo(() => ({ from: toISO(addDays(parseISO(today), -365)) }), [today])
  const diary = useVoiceDiary(range)
  const toast = useToast()
  const [aiTranscribe, setAiTranscribe] = useState(false)
  const [capture, setCapture] = useState<{ voice: CapturedVoice; time: string; key: number } | null>(null)
  const [seq, setSeq] = useState(0)
  useEffect(() => {
    let live = true
    aiApi
      .status()
      .then((s) => live && setAiTranscribe(!!s.transcribe))
      .catch(() => live && setAiTranscribe(false))
    return () => {
      live = false
    }
  }, [])
  const onSave = async (v: ReviewValues): Promise<boolean> => {
    if (!capture) return false
    const res = await diary.save({
      date: today,
      entry: {
        transcript: v.transcript,
        time: capture.time,
        durationSec: capture.voice.durationSec,
        moods: v.moods,
        symptoms: v.symptoms,
        sleep: v.sleep ?? undefined,
        tags: v.tags,
        language: capture.voice.language,
      },
      audio: v.keepAudio ? capture.voice.audio : null,
      alsoLogMood: v.alsoLogMood,
      alsoLogSymptoms: v.alsoLogSymptoms,
    })
    if (!res.entry) {
      if (res.warnings.length) toast.show(res.warnings.join(' '), 'error')
      return false
    }
    // The toast shows one message, so the extras are joined into it.
    const parts = ['Entry saved.']
    if (res.moodLogged) parts.push('Added to your mood log.')
    if (res.symptomsLogged) parts.push('Added to your cycle log.')
    parts.push(...res.warnings)
    toast.show(parts.join(' '))
    setCapture(null)
    return true
  }
  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Voice Diary</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Say it out loud, keep it close.</p>
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-space-lg">
          <Card>
            <SectionHeader icon="mic" title="New entry" accent="peach" />
            {capture ? (
              <ReviewCard
                key={capture.key}
                initialTranscript={capture.voice.transcript}
                audio={capture.voice.audio?.blob ?? null}
                notice={capture.voice.notice}
                saving={diary.saving}
                onSave={onSave}
                onDiscard={() => setCapture(null)}
              />
            ) : (
              <VoiceRecorder
                aiTranscribe={aiTranscribe}
                onCaptured={(voice) => {
                  setSeq((n) => n + 1)
                  setCapture({ voice, time: hhmm(), key: seq + 1 })
                }}
              />
            )}
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-space-lg">
          {diary.error ? (
            <ErrorState message="We could not load your voice diary." onRetry={() => void diary.reload()} />
          ) : (
            <VoiceHistory
              entries={diary.entries}
              loading={diary.loading}
              today={today}
              onUpdate={diary.update}
              onRemove={diary.remove}
              audioUrl={diary.audioUrl}
            />
          )}
        </div>
      </div>
      <p className="font-body-sm text-body-sm text-on-surface-variant">
        Your entries are private to your account. Bunny reads moods and symptoms from your words with simple keyword rules, so please check them. This is not
        medical advice.
      </p>
    </>
  )
}
