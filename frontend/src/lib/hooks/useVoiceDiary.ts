import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { ApiError } from '../api'
import { useBunnyBus } from '../bunny/reactionBus'
import { todayISO } from '../dates'
import { filesApi } from '../filesApi'
import { moodReaction, saveMoodLog, type MoodId } from '../mood'
import type { CycleLogData } from '../period'
import { records } from '../records'
import { extensionFor } from '../speech'
import { buildVoiceEntry, hhmm, type VoiceEntry, type VoiceEntryData, type VoiceEntryInput } from '../voice'
import { writeCycleLogDay } from './usePeriodTracker'
import { useRecordSet } from './useRecordSet'

export interface SaveVoiceInput {
  date: string
  entry: VoiceEntryInput
  audio?: { blob: Blob; mimeType: string } | null
  alsoLogMood?: boolean
  alsoLogSymptoms?: boolean
}
export interface SaveVoiceResult {
  entry: VoiceEntry | null
  audioSaved: boolean
  moodLogged: boolean
  symptomsLogged: boolean
  warnings: string[]
}

const desc = (a: string, b: string) => (a === b ? 0 : a < b ? 1 : -1)

export function useVoiceDiary(range: { from?: string; to?: string } = {}) {
  const set = useRecordSet<VoiceEntryData>('voice_entry', range)
  const toast = useToast()
  const bus = useBunnyBus()
  const [saving, setSaving] = useState(false)
  const urls = useRef(new Map<string, string>())

  useEffect(() => {
    const cache = urls.current
    return () => {
      for (const u of cache.values()) URL.revokeObjectURL?.(u)
      cache.clear()
    }
  }, [])

  const entries = useMemo<VoiceEntry[]>(
    () =>
      set.items
        .filter((r) => !!r.date && typeof r.data?.transcript === 'string' && r.data.transcript.length > 0)
        .map((r) => ({ ...r.data, id: r.id, date: r.date as string, createdAt: r.createdAt || undefined }))
        .sort((a, b) => desc(a.date, b.date) || desc(a.time ?? '', b.time ?? '') || desc(a.createdAt ?? '', b.createdAt ?? '')),
    [set.items],
  )

  const { create, update: setUpdate, remove: setRemove } = set

  const save = useCallback(
    async (input: SaveVoiceInput): Promise<SaveVoiceResult> => {
      const { date, audio } = input
      const result: SaveVoiceResult = { entry: null, audioSaved: false, moodLogged: false, symptomsLogged: false, warnings: [] }
      const data = buildVoiceEntry(input.entry)
      if (!data) {
        result.warnings.push('Add a few words before saving.')
        return result
      }
      setSaving(true)
      try {
        let uploadedId: string | null = null
        if (audio) {
          try {
            const name = `voice-${date}-${(data.time ?? hhmm()).replace(':', '')}.${extensionFor(audio.mimeType)}`
            const meta = await filesApi.upload(audio.blob, 'voice', name)
            uploadedId = meta.id
            data.audioFileId = meta.id
          } catch (e) {
            const big = e instanceof ApiError && (e.code === 'quota_exceeded' || e.code === 'too_large')
            result.warnings.push(big ? 'Your audio is too large to keep. Your words were saved.' : 'Your audio could not be saved, but your words were.')
          }
        }
        const saved = await create(date, data)
        if (!saved) {
          if (uploadedId) await filesApi.remove(uploadedId).catch(() => {})
          result.warnings = result.warnings.filter((w) => !w.startsWith('Your audio'))
          return result
        }
        result.entry = { ...saved.data, id: saved.id, date, createdAt: saved.createdAt || undefined }
        result.audioSaved = !!uploadedId

        const mood = data.moods?.[0]
        if (input.alsoLogMood && mood) {
          try {
            await saveMoodLog(date, { mood: mood as MoodId, time: data.time, source: 'voice', tags: data.tags })
            result.moodLogged = true
          } catch {
            result.warnings.push('Your mood could not be added to the mood log.')
          }
        }
        if (input.alsoLogSymptoms && data.symptoms?.length && date <= todayISO()) {
          try {
            const existing = (await records.list<CycleLogData>('cycle_log', { from: date, to: date }))[0]
            const prev = existing?.data
            const merged: CycleLogData = {
              ...prev,
              flow: prev?.flow ?? 'none',
              symptoms: [...new Set([...(prev?.symptoms ?? []), ...data.symptoms])],
            }
            await writeCycleLogDay(date, merged)
            result.symptomsLogged = true
          } catch {
            result.warnings.push('Your symptoms could not be added to your cycle log.')
          }
        }
        const r = mood ? moodReaction(mood as MoodId) : null
        if (r) bus.react(r.state, { line: r.line, durationMs: 4000 })
        else bus.react('happy', { line: 'Thank you for sharing that with me.', durationMs: 4000 })
        return result
      } finally {
        setSaving(false)
      }
    },
    [create, bus],
  )

  const update = useCallback(
    async (entry: VoiceEntry, input: VoiceEntryInput): Promise<VoiceEntry | null> => {
      const data = buildVoiceEntry({
        time: entry.time,
        durationSec: entry.durationSec,
        moods: entry.moods,
        symptoms: entry.symptoms,
        sleep: entry.sleep,
        tags: entry.tags,
        audioFileId: entry.audioFileId,
        language: entry.language,
        ...input,
        edited: true,
      })
      if (!data) return null
      const saved = await setUpdate(entry.id, entry.date, data)
      return saved ? { ...saved.data, id: saved.id, date: saved.date ?? entry.date, createdAt: saved.createdAt || entry.createdAt } : null
    },
    [setUpdate],
  )

  const remove = useCallback(
    async (entry: VoiceEntry): Promise<boolean> => {
      const ok = await setRemove(entry.id)
      const fileId = entry.audioFileId
      if (ok && fileId) {
        void filesApi.remove(fileId).catch(() => {})
        const cached = urls.current.get(fileId)
        if (cached) {
          URL.revokeObjectURL?.(cached)
          urls.current.delete(fileId)
        }
      }
      return ok
    },
    [setRemove],
  )

  const audioUrl = useCallback(
    async (fileId: string): Promise<string | null> => {
      const cached = urls.current.get(fileId)
      if (cached) return cached
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null
      try {
        const blob = await filesApi.download(fileId)
        const u = URL.createObjectURL(blob)
        urls.current.set(fileId, u)
        return u
      } catch (e) {
        toast.show(e instanceof Error ? e.message : 'That recording could not be loaded.', 'error')
        return null
      }
    },
    [toast],
  )

  return { entries, loading: set.loading, error: set.error, reload: set.reload, saving, save, update, remove, audioUrl }
}
