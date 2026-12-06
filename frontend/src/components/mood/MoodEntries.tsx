import { useState } from 'react'
import { cn } from '../../lib/cn'
import { moodDef, tagLabel, type MoodData, type MoodEntry } from '../../lib/mood'
import { WaitingBadge } from '../offline/WaitingBadge'
import { PillButton } from '../ui'
import { MoodForm, type MoodFormValue } from './MoodForm'

/** One logged mood: time, emoji and label, intensity, tags and note. */
export function MoodEntryView({ entry }: { entry: MoodEntry }) {
  const def = moodDef(entry.mood)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-label-lg text-label-lg text-on-surface', def?.color)}>
          <span aria-hidden="true">{def?.emoji}</span>
          {def?.label ?? entry.mood}
        </span>
        {entry.time && <span className="font-label-md text-label-md text-secondary">{entry.time}</span>}
        {entry.intensity && <span className="font-label-md text-label-md text-on-surface-variant">Intensity {entry.intensity}/5</span>}
      </div>
      {entry.tags && entry.tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-1.5">
          {entry.tags.map((t) => (
            <li key={t} className="rounded-full bg-lavender px-2.5 py-0.5 font-label-sm text-label-sm text-on-surface">
              {tagLabel(t)}
            </li>
          ))}
        </ul>
      )}
      {entry.note && <p className="whitespace-pre-wrap break-words font-body-md text-body-md text-on-surface-variant">{entry.note}</p>}
    </div>
  )
}

/**
 * A mood log still waiting on this device (Requirement 13.1): the same view as a saved entry plus the
 * Waiting_Marker text (Requirement 13.4). It has no edit or delete controls.
 */
export function WaitingMoodEntry({ entry }: { entry: MoodEntry }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <MoodEntryView entry={entry} />
      <WaitingBadge className="self-start" />
    </div>
  )
}

interface Props {
  entries: MoodEntry[]
  onUpdate: (id: string, date: string, data: Partial<MoodData>) => Promise<unknown>
  onRemove: (id: string) => Promise<boolean>
}

/** Today's entries with inline edit and a two-step delete. */
export function TodayEntries({ entries, onUpdate, onRemove }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  return (
    <ul aria-label="Today's moods" className="flex flex-col gap-3">
      {entries.map((e) => (
        <li key={e.id} className="rounded-2xl bg-surface-container-low p-3">
          {editing === e.id ? (
            <MoodForm
              initial={e}
              submitLabel="Save changes"
              onCancel={() => setEditing(null)}
              onSubmit={async (v: MoodFormValue) => {
                const saved = await onUpdate(e.id, e.date, { ...v, time: e.time, source: e.source })
                if (saved) setEditing(null)
                return !!saved
              }}
            />
          ) : (
            <div className="flex flex-col gap-2">
              <MoodEntryView entry={e} />
              {confirming === e.id ? (
                <div role="group" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2">
                  <span className="font-label-md text-label-md text-on-surface">Delete this entry?</span>
                  <PillButton
                    variant="dark"
                    className="!h-9 !py-0"
                    onClick={async () => {
                      if (await onRemove(e.id)) setConfirming(null)
                    }}
                  >
                    Yes, delete
                  </PillButton>
                  <PillButton variant="ghost" className="!py-1" onClick={() => setConfirming(null)}>
                    Keep it
                  </PillButton>
                </div>
              ) : (
                <div className="flex gap-2">
                  <PillButton variant="micro" icon="edit" aria-label={`Edit ${moodDef(e.mood)?.label ?? ''} entry`} onClick={() => setEditing(e.id)}>
                    Edit
                  </PillButton>
                  <PillButton variant="micro" icon="delete" aria-label={`Delete ${moodDef(e.mood)?.label ?? ''} entry`} onClick={() => setConfirming(e.id)}>
                    Delete
                  </PillButton>
                </div>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
