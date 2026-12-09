# Bloomly frontend

Vite + React 19 + TypeScript (strict) + Tailwind CSS 3.4 + React Router 7. Tests: Vitest + Testing Library (jsdom), plus fast-check (devDependency) for property tests.

## Commands

```
npm install
npm run dev       # http://localhost:5173
npm run build     # tsc -b && vite build
npm test          # vitest run
```

## API proxy

The dev server proxies `/api` to `http://localhost:8090` (see `vite.config.ts`). Set `BLOOMLY_API` to use another backend, for example `$env:BLOOMLY_API='http://localhost:9000'; npm run dev`. Start the backend first:

```
cd ../backend
mvn spring-boot:run -Dspring-boot.run.profiles=h2
```

## Layout

- `tailwind.config.js`: design tokens from `warm_botanical_aura/DESIGN.md`, named as in the Stitch markup (`bg-surface-container-low`, `text-headline-sm`, `px-margin`, ...).
- `src/components/ui`: design-system components. `src/components/layout`: AppLayout, SideNav, AvatarMenu.
- `src/lib`: `api.ts` (fetch wrapper), `auth.tsx` (AuthProvider, ProtectedRoute), `records.ts` (generic record API), `nav.ts` (tabs and module hubs).
- `src/pages`: Login, Register, Home, tab hubs, module placeholder, 404.

Session (token + user) is kept in `localStorage` under `bloomly.token` and `bloomly.user`. A 401 from any non-auth call clears it and redirects to `/login`.

## Phase 6 (frontend)

Mood & Journal, Sleep, Fitness and Voice Diary. The record rules they rely on are in `backend/README.md` ("Phase 6").

### Routes and pages

| Route | Page |
|---|---|
| `/health/mood` | `src/pages/MoodJournal.tsx` |
| `/health/sleep` | `src/pages/SleepTracker.tsx` |
| `/health/fitness` | `src/pages/Fitness.tsx` |
| `/life/voice-diary` | `src/pages/VoiceDiary.tsx` |

### Code

- Components: `src/components/mood`, `sleep`, `fitness` and `voice`. `src/components/home/WellbeingCards.tsx` holds the "Today at a glance" cards on Home (mood, sleep, movement).
- Libs: `src/lib/{mood,journal,sleep,fitness,daily,voice,speech,filesApi}.ts`. Routines for the guided sessions are in `src/data/routines.ts`.
- Hooks in `src/lib/hooks`: `useMoodLog`, `useJournal`, `useSleepLog`, `useFitness`, `useDailyMetrics`, `useVoiceDiary`.

### Daily metrics

`src/lib/daily.ts` gives one value per day for sleep, steps and active minutes. The dedicated logs win over the wellness check-in: `sleep_log` over `sleepHours`, `steps_log` over `steps`, and the sum of the day's `activity_log` over `exerciseMin`. A day's value comes from one source, so nothing is counted twice. Home (`TodayAtAGlance`), Health (`usePcosSnapshot`) and the PCOS and Liver hubs (`useWellnessHub`) use it through `useDailyMetrics`.

### Voice Diary

- Recording: `speech.ts` wraps `MediaRecorder` and stops by itself after 10 minutes (`MAX_RECORDING_SEC`).
- Text, in this order: live captions from the browser `SpeechRecognition`; otherwise, when `GET /api/ai/status` says `transcribe` is on, server transcription (`POST /api/ai/transcribe`); otherwise the user types the entry.
- `voice.ts` uses keyword rules (some Hinglish words too) to suggest moods, symptoms and sleep quality. The user edits them on the review card before saving.
- Audio is uploaded (encrypted, files purpose `voice`) only when the user turns "Keep audio" on. If the upload fails, the words are still saved.
- A save can also add a `mood_log` with `source: 'voice'` and merge the symptoms into that day's `cycle_log` (not for future dates). Both are options on the review card.

### Bunny reactions

| Where | Reaction |
|---|---|
| Mood log (`moodReaction` in `mood.ts`) | happy or calm: `happy`; excited: `excited`; okay: none; sad, anxious, stressed, irritated, tired: `sad` with a comforting line |
| Sleep saved (`sleepReaction` in `sleep.ts`) | quality 4 or 5: `happy`; 1 or 2: `sleepy`; 3 or none: none |
| Steps saved | `celebrating` the first time today's total reaches the steps goal |
| Workout added (`fitnessReaction` in `fitness.ts`) | 30 minutes or more: `excited`; shorter: `motivational` |
| Voice entry saved | `moodReaction` of the first mood; with no mood, `happy` with a thank-you line |

### Phase 6 tests (`src/test`)

`mood.test.ts`, `journal.test.ts`, `sleep.test.ts`, `fitness.test.ts`, `daily.test.ts`, `voice.test.ts`, `mood-ui.test.tsx`, `sleep-ui.test.tsx`, `fitness-ui.test.tsx`, `home-wellbeing.test.tsx`, `voice-review.test.tsx`, `voice-recorder.test.tsx`, `voice-history.test.tsx`, `voice-diary-hook.test.tsx`, `voice-ui.test.tsx`, `phase6-routes.test.tsx`, `phase6-integration.test.tsx`.
## Phase 7 (frontend)
Notes, Tasks, Habit Garden and Appointments, plus a real My Life dashboard and a "Your day" row on Home. The record rules they rely on are in `backend/README.md` ("Phase 7").
### Routes and pages
| Route | Page |
|---|---|
| `/life/notes` | `src/pages/Notes.tsx` |
| `/life/tasks` | `src/pages/Tasks.tsx` |
| `/life/habit-garden` | `src/pages/HabitGarden.tsx` |
| `/life/appointments` | `src/pages/Appointments.tsx` |
`src/pages/Life.tsx` (My Life) shows real counts: open tasks (with how many are due today or overdue), active notes, habits watered today, and the next appointment, plus a bunny message. Each tile links to its page. Home has a "Your day" row (`YourDay` in `src/components/home/DayCards.tsx`) with up to 3 tasks due today or overdue (tap the circle to complete), habits still to water today (tap to water), and the next appointment.
### Code
- Components: `src/components/notes`, `tasks`, `habits` and `appointments`.
- Libs: `src/lib/{notes,tasks,habits,appointments}.ts`. Pure logic (validation, sorting, streaks, dates), no React.
- Hooks in `src/lib/hooks`: `useNotes`, `useTasks`, `useHabits`, `useAppointments`.
- `src/lib/dates.ts` gained `friendlyDate` (Today, Tomorrow, Yesterday, else `Mon, 9 Jun`) and `weekdayShort`. `records.ts` and `useRecordSet` accept a `null` date, so tasks and notes can have none.
### Notes
- A note is `text` or `checklist`. It has an optional title, one of six pastel colours, tags, and can be pinned or archived. Pinned notes come first. The page has Notes and Archive tabs, search and a tag filter.
- Checklist items can be ticked on the card. A text note can be turned into items, one per line.
- Attachments: photos (JPG, PNG, WebP) and PDFs, up to 10 per note and 10 MB each. They are uploaded through the Files API with purpose `note`, so the server stores them encrypted. Photos are shrunk in the browser first (longest side 1600 px, saved as JPG). Deleting a note or removing an attachment deletes the file.
### Tasks
- The due date is optional. It is the record date, so a task with no date has a `null` date. A time or a repeat needs a date.
- Views: Today (due today or overdue), Upcoming, All, No date, Done. Open tasks are grouped as Overdue, Today, Tomorrow, This week, Later and No date. Filters: search, category and a low-energy switch. Quick add takes a title and a due choice; the editor has notes, time, priority, category, energy, repeat and subtasks.
- Repeats: daily, weekdays, weekly, monthly. Completing a repeating task does not mark it done. It moves to the first date after today, counts `timesDone`, and clears its subtasks. Monthly keeps the day of month but uses the last day of a short month, and then continues from that day (Jan 31, Feb 28, Mar 28).
- Completing or reopening a task shows an Undo bar for 6 seconds, which restores the task as it was.
### Habit Garden
- A habit is a plant (sunflower, tulip, daisy, rose, lavender or cactus) with days of the week (default every day), an optional daily goal with a unit, and an optional reason. It starts on the day it was created. Habits can be archived.
- One `habit_log` per habit per day, with clientId `habit-<habitId>-<date>` (`habitLogClientId`). Saving again updates the same log. A count of 0 deletes it. A habit is done for a day when the count reaches its goal. Future days cannot be watered.
- Streaks count due days only. A day the habit is not due does not break a streak, and today does not break it while it is still unfinished.
- Growth stage comes from the number of fully done days: Seed (0), Sprout (1), Growing (3), Budding (7), In bloom (14).
- "Thirsty" means the habit has been done at least once and the last 3 due days were all missed. The plant droops and the text says it could use some water. Nothing dies and nothing resets.
- `src/components/habits`: `Plant` (SVG per kind and stage), `GardenBed`, `TodayHabits` (today's list, with a counter for goals above 1 and a "Resting today" list), `HabitForm`. `HabitDetail` shows the current streak, best streak, the 30-day rate and a 5-week day grid, with edit, archive and close actions. `HabitForm` is the add/edit dialog, with habit ideas (templates) and a delete confirmation. `src/pages/HabitGarden.tsx` joins them: the garden bed with a "watered today" summary, today's list, the detail panel for the selected plant, an Archived list (restore or delete), an empty state with habit ideas, and loading and error states.
### Appointments
- They are the same `appointment` records as the appointment cards on the PCOS and Liver hubs. The page lists every hub; new ones get hub `general`.
- New optional fields: kind, length in minutes, reminder, questions to ask, notes and phone. Existing records without them still work.
- Time-aware: an appointment is upcoming while it is not done and starts no earlier than an hour ago (one with no time counts until the end of its day). Everything else is past. The countdown reads Now, Today at 09:30, Tomorrow, In 3 days, In 2 weeks.
- "Add to calendar" downloads an `.ics` file for one appointment (`toICS`). It uses local time, 30 minutes when no length is set, and an all-day event when there is no time.
- The reminder setting is stored with the profile. Since Phase 10, Bloomly can show an in-app reminder while a tab is open once reminders are turned on in Reminders settings.
### Bunny reactions
| Where | Reaction |
|---|---|
| Task completed (`useTasks`) | `happy` with a short cheer; `celebrating` ("All done for today!") when it was the last task due |
| Habit goal reached today (`useHabits`) | `celebrating` on a streak of 3, 7, 14, 21, 30, 50, 100, 200 or 365 days, or when the whole garden is watered; otherwise `happy` |
| Appointment added | `motivational` |
Notes have no reaction.
### Phase 7 tests (`src/test`)
`notes.test.ts`, `notes-hook.test.tsx`, `notes-ui.test.tsx`, `tasks.test.ts`, `tasks-hook.test.tsx`, `tasks-ui.test.tsx`, `habits.test.ts`, `habits-hook.test.tsx`, `habits-plant.test.tsx`, `habits-ui.test.tsx`, `appointments.test.ts`, `appointments-hook.test.tsx`, `appointments-ui.test.tsx`, `phase7-routes.test.tsx`, `life-ui.test.tsx`, `home-day.test.tsx`.

## Phase 8: Medicines, Medical History, Private Vault

Three personal organizers. The record contracts, backend validation and Files storage they rely on are in `backend/README.md` ("Phase 8"). No runtime dependency was added.

### Routes and pages

| Route | Page |
|---|---|
| `/health/medicines` | `src/pages/Medicines.tsx` |
| `/health/medical-history` | `src/pages/MedicalHistory.tsx` |
| `/life/private-vault` | `src/pages/PrivateVault.tsx` |

The routes sit before the `:tab/:slug` placeholder in `src/App.tsx`. Home has a "Medicines & supplements" card (`src/components/home/MedicinesCard.tsx`).

### Code

- Libs (pure logic, no React): `src/lib/{medicines,medicalHistory,vault,careTime}.ts`. `careTime.ts` holds Local_Day helpers and `careWriteHeaders`, which adds `X-Bloomly-UTC-Offset-Minutes` to Phase 8 record writes only (`records.*(â€¦, { care: true })`).
- Hooks in `src/lib/hooks`: `useMedicines`, `useHomeMedicines`, `useMedicalHistory`, `useVaultGate`, `useVault`.
- Components: `src/components/medicines`, `medical-history`, `vault`, and `care/CareDialog.tsx` (the shared accessible dialog).

### Medicines

- Record types: `medicine` (name, kind `medicine`/`supplement`, `scheduleMode` `scheduled`/`as_needed`, `times`, `weekdays` 0 = Sunday, optional `endDate`, prescribing clinician, reason, note, `status` `active`/`archived`) and `medicine_log` (`medicineId`, optional `scheduledTime`, `taken`/`skipped`, `loggedAt`, note). The record date is the optional start date.
- **There is no dose, strength or amount field.** `buildMedicine` emits only the documented keys, so `dose`, `dosage`, `strength`, `amount`, `quantity`, `doseUnit` and `amountUnit` (`PROHIBITED_MEDICINE_FIELDS`) are dropped, and the backend rejects them with a named 400.
- Schedules (`expandSchedule`): one occurrence per stored time on each matching weekday between the start date and `endDate`, both optional and inclusive. Archived and as-needed medicines produce none. Times are local wall-clock `HH:mm` and are never turned into instants, so DST does not move them. Upcoming covers 7 days including today.
- Client ids: a scheduled log uses `medicine-log:<medicineId>:<date>:<time>` (66 characters), so marking the same occurrence twice updates one record. An as-needed log uses `medicine-log:<medicineId>:as-needed:<uuid>` (96 characters), one per entry. Edit updates the log; Undo deletes it.
- `useMedicines` loads all medicines and a rolling 30-day log window, keeps older history pages it has loaded, and recomputes at local midnight (with a 60-second guard timer). Future-dated logs are refused.
- Page sections: Today, Upcoming, As needed, Active, Archived and History (grouped by date). Deleting a medicine that has logs needs confirmation; the backend deletes the logs in the same transaction.

### Factual summaries

`adherenceSummary` gives 7-day and 30-day counts for scheduled medicines only: taken, skipped and "Not logged" among occurrences whose routine time has passed. A percentage (`taken / elapsed Ã— 100`, rounded) appears only when at least 3 occurrences have elapsed; below that only counts are shown. As-needed entries never enter the denominator. The cards state counts and draw no conclusion about health, safety, compliance or treatment.

### Structured mode and the legacy fallback

- Profile `medicines` (names) and old `med_log` checkmarks stay as they are. Phase 8 reads them but never edits or deletes them.
- Structured mode is effective when the profile has `structuredMedicines: true` or at least one `medicine` record exists. After the first create or import, `useMedicines` patches `structuredMedicines: true` once. The flag only goes from absent/false to true; a failed patch shows a retry that repeats the profile patch only, never the record write.
- In structured mode, `medicine` and `medicine_log` records are the only source for routines and marks. With no medicine left, the Home card shows an empty structured state; profile names do not come back.
- Before structured mode, the Home card lists the distinct profile names as read-only reference, links to "Set up or import medicines" (`/health/medicines`), and writes nothing (no `med_log`, no flag).

### Medicine import

- Offered when the profile has medicine names. `partitionMedicineImport` sorts every profile entry into one group: candidate, matched (same normalized name as an active or archived medicine), skipped (later duplicate) or invalid. Normalized name = trimmed, inner whitespace collapsed, lowercased.
- The wizard (`MedicineImportWizard`) makes the user choose kind and schedule mode for each selected name, and at least one time for scheduled. Nothing is invented: no time, weekday, kind, reason, clinician or note.
- Keys are deterministic (`care-mi:<hash>:<hash>`, 64 characters at most, one collision retry), so repeating an unchanged import creates no duplicate.
- Optional checkmark conversion turns an old `med_log` with a matching name, valid date and `HH:mm` time, and `taken`/`skipped` status into a `medicine_log`, keeping its `createdAt` as `loggedAt` and using the scheduled client id. Other rows are reported as not imported and left unchanged.
- The result reports Created, Matched, Skipped and Not imported. A failed request pauses the import and keeps the user's choices for Retry.

### Medical History

- Record type `medical_history`: kind (condition, allergy, procedure, surgery, hospitalization, vaccination, injury, family history, other), title, status, exact date or year, clinician, place, notes, tags, archived, `source` (`user_entered` or `profile_import`), and for allergies reaction and severity.
- Timeline (newest first, undated last) and category views, filters for kind, status, archived and tag, case-insensitive search. Summaries: Active Conditions (`active` or `ongoing`) and Allergies. Each card shows whether it was user-entered or imported. Delete needs confirmation.
- History import copies profile `conditions` and `allergies` as `status: unknown` with `source: profile_import` (allergies also `severity: unknown`), skips titles that already exist for that kind, and reports Created, Matched, Skipped and Invalid. Profile arrays are not changed.
- Related records are read-only links built from existing records (`projectRelatedHealthRecords`); nothing is copied into `medical_history`:

| Record type | Opens |
|---|---|
| `lab_result` | `/health/fatty-liver-hub` |
| `appointment` | `/life/appointments` |
| `health_note`, hub `pcos` | `/health/pcos-hub` |
| `health_note`, hub `liver` | `/health/fatty-liver-hub` |
| `health_note`, other hub | `/health` |

- The page says Medical History is not an official medical record or emergency medical ID, and that urgent or emergency care must not rely on Bloomly data.

### Private Vault

- Record type `vault_item`: title, category, provider, notes, tags, favorite, archived, and `fileIds` (1 to 10). The optional record date is the document date. Files are JPEG, PNG, WebP or PDF, 10 MiB each, uploaded through the Files API with `purpose=vault`.
- **The password gate is an on-screen privacy check, not encryption.** `useVaultGate` re-checks the current account password with `POST /api/auth/login` (`verifyCurrentPassword`), throws the returned token away, and keeps the existing session. It grants no backend privilege: every Vault request is still authorized by the normal JWT and ownership checks.
- **File encryption is done by the existing backend Files storage** (AES-256-GCM at rest after an authenticated upload), not by the gate. The page shows both facts (`VAULT_PRIVACY_NOTICE` in `src/lib/vault.ts`).
- Memory only: the gate state, the password and the unlocked session live in React state and refs. Nothing goes to localStorage, sessionStorage, IndexedDB, URLs or logs. A reload always starts locked.
- While locked, `PrivateVault.tsx` renders only the gate. `VaultUnlocked` and `useVault` mount after a successful check, so no `vault_item` list, file metadata, count or thumbnail is requested or shown before unlock. A wrong password shows one generic error.
- Locking: after 5 minutes without Vault activity (keydown, pointerdown, touchstart or click inside the Vault, each restarting the timer; a 1-second guard enforces the deadline), when the tab becomes hidden, on leaving the page, on sign-out or an expired session, when the token or user changes, and with the Lock button. Locking clears items, metadata, previews and pending state, and revokes every Object URL.
- Previews: an image or PDF opens only after the user presses Preview. Opening another file revokes the previous Object URL before creating the next; closing the preview, locking and unmounting revoke it too. Downloads fetch the file with the JWT and save it under its original name.
- Saving uploads the files first and then writes the item. If the write fails, the new uploads are deleted, with a cleanup retry if that fails. Removing a file saves the shorter `fileIds` before deleting the file; the last file can only go by deleting the item. Deleting an item asks for confirmation with the file count; the backend removes the item and its files that no other item uses.
- No OCR, AI extraction, summaries, sharing or cloud-storage controls.

### Safety boundaries

- Routine times are stored in Bloomly (`SCHEDULE_STORAGE_NOTICE`). Since Phase 10 they can drive reminders (in-app, and phone push when supported), only when the user turns reminders on in Reminders settings.
- No medical advice: no prescription, recommendation, dose or amount suggestion, diagnosis, interaction check or treatment advice. Medicines and Medical History show `MEDICAL_SAFETY_NOTICE`, and the medicine editor repeats the prescription-or-label and clinician-advice reminder. Home describes taken/skipped marks as personal logs, not confirmation that a medicine was appropriate.

### Phase 8 tests

93 focused files plus 3 touched regression files. Property tests are the `*.property.test.ts(x)` files; each starts with a `// Feature: phase-8-medical-care, Property N` comment.

| Area | Files |
|---|---|
| Medicines logic | `src/test/medicine-*.test.ts`, `src/test/medicines-{builders,calendar,import,log-projections,schedule,schedule-expansion}.test.ts`, `src/test/medicines-schedule.property.test.ts`, `src/test/legacy-medicine-import*.test.ts` |
| Medicines hook and UI | `src/test/medicines-hook-*.test.tsx`, `src/test/medicines-{page,card,accessibility}.test.tsx`, `src/test/medicines-ui-*.test.tsx`, `src/components/medicines/*.test.tsx` |
| Home card | `src/test/home-medicines*.test.tsx` |
| Medical History | `src/test/medical-history-*.test.ts(x)`, `src/components/medical-history/HistoryEditor.test.tsx` |
| Private Vault | `src/test/vault*.test.ts(x)` (gate: `vault-gate*.test.tsx`; Object URLs: `vault-hook-urls`, `vault-preview`), `src/components/vault/VaultEditor.test.tsx` |
| Shared and cross-cutting | `src/test/careTime.test.ts`, `src/test/care-dialog.test.tsx`, `src/test/phase8-*.test.ts(x)` (routes, integration routes, boundaries, copy, privacy audit, related links, reactions) |
| Touched regressions | `src/test/auth.test.tsx` (password re-check, session-clear events), `src/test/phase2.test.tsx` (`structuredMedicines` parsing), `src/test/dashboard.test.tsx` (Home write order) |

`src/test/phase8-copy-patterns.ts` is a helper for the copy tests, not a test file.

### Windows one-shot commands

Run from `bloomly/frontend`. Each command exits when done; none starts a watcher. Vitest filters are path substrings, so the first line runs every focused file above except the touched regressions.

```
node node_modules\vitest\vitest.mjs run medicine medical-history vault phase8 careTime care-dialog auth.test phase2.test dashboard.test
node node_modules\typescript\bin\tsc -b
node node_modules\vite\bin\vite.js build
node node_modules\vitest\vitest.mjs run
```

To bound a full run at 15 minutes and stop only the process it started:

```
$p = Start-Process node -ArgumentList 'node_modules\vitest\vitest.mjs','run' -NoNewWindow -PassThru
$null = $p.Handle
if (-not $p.WaitForExit(900000)) { taskkill /PID $p.Id /T /F | Out-Null; exit 1 }
exit $p.ExitCode
```

Dev proxy with a separate backend on port 8091 (leave 8080 alone):

```
cd ../backend
$env:PORT='8091'; mvn spring-boot:run -Dspring-boot.run.profiles=h2
# second terminal, in bloomly/frontend
$env:BLOOMLY_API='http://localhost:8091'; node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173
```

## Phase 9: Chat, Voice Assistant, Remember This, Weekly Planner, Daily Check-in

A text chat and a voice front end for the Bloomly Bunny, a memory store the user controls, a weekly planner and a general daily check-in. The `conversation`, `memory` and `planner_note` contracts, `POST /api/ai/chat` and its error codes are in `backend/README.md` ("Phase 9"). No runtime dependency was added.

### Routes and pages

| Route | Page |
|---|---|
| `/buddy/chat` | `src/pages/BuddyChat.tsx` |
| `/buddy/voice-assistant` | `src/pages/VoiceAssistant.tsx` |
| `/buddy/remember-this` | `src/pages/RememberThis.tsx` |
| `/buddy/daily-check-in` | `src/pages/DailyCheckIn.tsx` |
| `/life/weekly-planner` | `src/pages/WeeklyPlanner.tsx` |

The routes sit before the `:tab/:slug` placeholder in `src/App.tsx`, and the AI Buddy and My Life hub tiles keep their hrefs. The Buddy landing (`src/pages/Buddy.tsx`) links to the four Buddy tools. It no longer makes up a reply or saves a sample memory; its mic button only shows the Bunny listening and records nothing.

### Code

- Libs (pure logic, no React): `src/lib/{conversation,chatContext,memory,planner}.ts`. Fixed copy: `src/lib/companionCopy.ts` (chat, voice, Remember This) and `src/lib/plannerCopy.ts`. `src/lib/aiApi.ts` gained `chat()` and the `chat` flag of `GET /api/ai/status`.
- Hooks in `src/lib/hooks`: `useChat` (Chat and Voice Assistant), `useMemories`, `usePlanner`, `useDailyCheckIn`.
- Components: `src/components/buddy` (`ChatConversation`, `ChatComposer`, `VoicePanel`, `SafetyNotice`, `AssistantUnavailable`), `src/components/remember`, `src/components/planner`, and `src/components/wellness/DailyCheckIn.tsx`.

### Chat and the conversation record

- One `conversation` record holds one ordered list of 1 to 40 messages (`MAX_CONVERSATION_MESSAGES`). Each message is `{ mid, role, text, at }`: `mid` is a UUID unique in the conversation, `role` is `user` or `assistant`, `text` is trimmed and at most 4000 characters, `at` is a UTC ISO instant. Optional `title` (first user message, shortened) and `archived`.
- A new conversation is created with clientId `conversation:<uuid>`. The record is written once the reply arrives, with the user message and the reply together.
- Rollover: when the open conversation cannot fit both the new message and its reply (39 or 40 messages), `useChat` starts a new conversation. No message is dropped or trimmed from the old one.
- `appendMessage` ignores a `mid` that is already present. A retry reuses the same user message, `mid` and target conversation, so it never adds a duplicate and never rolls over a second time. After a save the screen uses the record the server returned.
- The page offers New chat and a switcher to open earlier conversations. Pending, reply, error and unavailable states are announced through a polite live region.
- Errors keep the typed message: `ai_failed` and network errors show "could not reply" with Try again, `rate_limited` explains the hourly limit. When the reply arrived but the save failed, the reply stays on screen and Try again only repeats the save.

### Assistant unavailable

- The backend reads `AI_PROVIDER` (`none`, `openai` or `gemini`), and the default is `none`. With `none`, `GET /api/ai/status` reports `chat: false`.
- While `chat` is false, Chat and the Voice Assistant show "Chat is not available right now" (`AssistantUnavailable`). `useChat().send` returns before any request, so `POST /api/ai/chat` is never called. The draft stays in the composer.
- A send that comes back `503 ai_disabled` switches the screen to the same state and keeps the user message.
- No reply is ever made up: every bubble comes from `useChat().messages`, and an assistant message is only built from a real `/api/ai/chat` response.

### What the assistant receives

`buildChatRequest` in `src/lib/chatContext.ts` is the only place the request body is built. It is an allow-list with exactly three fields:

| Field | Content |
|---|---|
| `message` | The current message, trimmed, at most 4000 characters |
| `history` | The last 10 messages of the open conversation, oldest first, as `{ role, text }` only (no `mid` or `at`) |
| `memories` | The text of at most 20 memories that are not archived and have `useAsContext: true`, newest first, each at most 1000 characters |

Nothing else is sent. `chatContext.ts` does not import Private Vault, Medical History, medicines, lab results or profile code, and the payload type has no field that could carry them. The account password and JWT are never part of the message content. Nothing is sent until the user presses Send.

The Chat and Voice Assistant screens show this in plain English next to the Safety_Notice, in a "What Bunny receives" notice (`ChatContextNotice`, text `CHAT_CONTEXT_NOTICE` in `src/lib/companionCopy.ts`). It says Bunny receives the message, up to the last 10 messages in the chat, and the memories marked "Use as context", and never the Private Vault, medical history, medicines, lab results or account password. Voice Assistant sends through the same `useChat().send` path, so the same notice applies. `phase9-copy.test.ts` exempts this one string from its protected-word check because it names those items only to say they are never sent.

### Remember This

- A `memory` record: `text` (trimmed, 1 to 1000 characters, stored as typed), optional `category` (`preference`, `routine`, `reminder`, `fact`, `other`), up to 12 tags (1 to 30 characters, duplicates dropped ignoring case), and the flags `pinned`, `archived` and `useAsContext`.
- A memory is created only when the user presses Save. The page has create, edit, pin, archive, restore, delete (with a confirmation dialog) and a case-insensitive search over text and tags. Pinned memories come first, then the most recently updated.
- **Context is off by default.** `buildMemory` sets `useAsContext: false` unless the user ticks "Use as context for Bunny", and each card has its own toggle. Archived memories are never used as context, even when the flag is on.
- The page says that only memories marked "Use as context" may be sent, only with a chat message the user sends, and that memories are personal notes, not medical records.
- A failed create keeps its clientId, so Try again cannot create a second memory.

### Weekly Planner

- The week starts on Monday and has 7 days (`weekStartMonday`, `plannerWeekDays`). Day arithmetic uses calendar fields, so a DST change never skips or repeats a day. The page opens on the week containing today, marks today, and has Previous week, Next week and This week.
- One `planner_note` per week, dated the week's Monday, with clientId `planner-<weekStart>`. It holds an optional `focus` (at most 500 characters) and up to 30 `blocks` (`date` inside that week, `text` 1 to 200 characters, `done`). `buildPlannerNote` rejects a block dated outside the week.
- **References, not copies.** The page reads existing `task`, `appointment`, `habit`, `habit_log` and `note` records and groups them by day (`groupPlannerReferences`): tasks by due date, appointments by date, active habits on their due days, and dated notes that are not archived. They are read-only and are never written into the planner note. Each one links to its own page: `/life/tasks`, `/life/appointments`, `/life/habit-garden` or `/life/notes`. The links carry no id or title.
- "Add task" on a day creates a real `task` through `buildTask`, with that day as its due date. It then shows up in Tasks like any other task.
- The page loads six lists (the planner note and the five reference types). If some fail, the week still renders with a notice and Try again; only when all six fail does an error state replace the week. A day with nothing on it shows a gentle empty state.
- **Storage only.** Plans and times are saved (`PLANNER_STORAGE_NOTE`). Since Phase 10 they can drive a morning reminder (in-app, and phone push when supported), only when the user turns reminders on in Reminders settings.

### Daily Check-in

- It reuses the existing `wellness_log` record; there is no new check-in record type. It writes with clientId `wellness_log-<date>` (the same key as the PCOS and Fatty Liver hub check-ins) and cleans the data with `cleanWellness`. A Buddy check-in and a hub check-in on the same day end up on one record.
- The form has mood, energy (1 to 5) and an optional reflection (at most 2000 characters). Saving starts from the stored day, so fields written by a hub check-in are kept. If the day's record already exists, it is updated.
- The page shows whether today is saved. A failed save keeps the answers and offers Try again with the same day and key.
- It is presented as a personal reflection, not a medical assessment.

### Voice Assistant

- `VoicePanel` uses only the browser's live transcription (`SpeechRecognition` or `webkitSpeechRecognition`, detected at runtime). The microphone is requested only when the user presses the mic button.
- What is heard goes into an editable text box. Nothing is sent until the user presses Send, and the message goes through the same `useChat().send` as the Chat page, so it is saved to the same conversations.
- When the browser has no speech support, the page says so and the text box still works. A blocked microphone or a speech error shows a quiet message and typing still works.
- **No audio is recorded or stored.** There is no `MediaRecorder` and no file upload. Server transcription (`/api/ai/transcribe`) is not used here, and there is no voice output or text-to-speech.
- With reduced motion, the listening dot and button do not animate.

### Bunny reactions

| Where | Reaction |
|---|---|
| Chat request in flight (`useChat`) | `thinking` hold ("Hmm, let me think about thatâ€¦") |
| Reply received | `talking` ("Thanks for chatting with me.") once, even if the save needs a retry |
| Memory created (`useMemories`) | `motivational`; edits, pins and toggles have none |
| Daily check-in saved | `motivational` with a line from the fixed Bunny lines |

Lines are fixed and never include message, memory, planner or check-in text. A failed action triggers no success reaction.

### Safety boundaries

- No medical advice: Chat and the Voice Assistant show `SAFETY_NOTICE` (Bunny is a supportive companion, not a clinician, does not give medical advice, prescribe or diagnose) and `EMERGENCY_STATEMENT` (contact local emergency services in an emergency). Assistant output is shown as assistant text, not clinical guidance. Generated copy has no diagnosis, prescription, dose or treatment instruction.
- No notifications: Phase 9 sends no browser, device or push alerts.
- Nothing from Phase 9 is kept in localStorage, sessionStorage or IndexedDB; drafts and pending sends live in React state.

### Phase 9 tests

31 focused files plus 2 touched regression files. Property tests carry a `// Feature: phase-9-assistant-planner, Property N` comment.

| Area | Files |
|---|---|
| Conversation and chat | `src/test/conversation.test.ts`, `conversation.property.test.ts`, `chat-message.property.test.ts`, `chat-context.test.ts`, `chat-context.property.test.ts`, `ai-api-chat.test.ts`, `useChat.test.tsx`, `buddy-chat-page.test.tsx`, `src/components/buddy/ChatConversation.test.tsx` |
| Voice Assistant | `src/test/voice-assistant-ui.test.tsx`, `src/components/buddy/VoicePanel.test.tsx` |
| Remember This | `src/test/memory.test.ts`, `memory.property.test.ts`, `remember-ui.test.tsx`, `remember-page.test.tsx`, `src/components/remember/RememberComponents.test.tsx` |
| Weekly Planner | `src/test/planner.test.ts`, `planner.property.test.ts`, `planner-ui.test.tsx`, `planner-page.test.tsx`, `src/components/planner/PlannerComponents.test.tsx` |
| Daily Check-in | `src/test/useDailyCheckIn.test.tsx`, `daily-check-in-page.test.tsx`, `src/components/wellness/DailyCheckIn.test.tsx` |
| Routes and cross-cutting | `src/test/buddy-routes.test.tsx`, `phase9-integration-routes.test.tsx`, `phase9-privacy-audit.test.tsx`, `phase9-copy.test.ts`, `phase9-accessibility.test.tsx`, `phase9-boundaries.test.ts` (runtime dependencies, no notification or audio-recording APIs, route registration), `phase9-reactions.property.test.tsx` |
| Touched regressions | `src/test/bunny-customization.test.tsx` and `src/test/phase8-integration-routes.test.tsx` (Voice Assistant and Weekly Planner no longer fall through to the placeholder) |

### Windows one-shot commands

Run from `bloomly/frontend`. Each command exits when done; none starts a watcher. Vitest filters are case-insensitive path substrings; the first line selects exactly the 31 focused files above, and the second runs the 2 touched regressions.

```
node node_modules\vitest\vitest.mjs run phase9 chat conversation memory planner remember buddy daily-check-in dailycheckin voice-assistant
node node_modules\vitest\vitest.mjs run bunny-customization phase8-integration-routes
node node_modules\typescript\bin\tsc -b
node node_modules\vite\bin\vite.js build
```

Dev proxy with a separate backend on port 8091 (leave 8080 alone). With the default `AI_PROVIDER=none`, Chat and the Voice Assistant show the unavailable state; Remember This, the planner and the check-in work normally.

```
cd ../backend
$env:PORT='8091'; mvn spring-boot:run -Dspring-boot.run.profiles=h2
# second terminal, in bloomly/frontend
$env:BLOOMLY_API='http://localhost:8091'; node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173
```

## Phase 10: Reminders, offline logging, installable app, polish

Browser reminders, an offline queue for four log types, a service worker, icons and manifest, code splitting, error boundaries and navigation accessibility. No runtime dependency was added.

### Reminders

- Screen: `/settings/reminders` (`src/pages/ReminderSettings.tsx`, lazy-loaded). Code is in `src/lib/reminders` (`prefs`, `occurrences`, `scheduler`, `notify`, `permission`, `device`, `data`, `copy`) and `src/components/reminders`.
- **In-app and Web Push delivery.** While Bloomly is open, the scheduler shows each reminder in its 5-minute fire window. Where the browser supports it (secure context, service worker, Push API; iPhone needs iOS 16.4+ and the app on the Home Screen), `src/lib/reminders/push.ts` also subscribes the device after `Turn on reminders` and uploads the next 7 days of occurrences (UTC instants with type, route and `reminderKey` as tag; quiet hours already applied) through `PUT /api/push/schedule`, so the phone gets a notification when Bloomly is closed. Pushes stop after 7 days without opening the app and resume at the next open; the screen says so. The service worker (`src/lib/pwa/sw.ts`) shows only the fixed generic copy for the pushed type, and the push and the in-app notification share the tag, so they replace each other. Turning reminders off or logging out clears the schedule and unsubscribes. Everywhere else it degrades to in-app only. The Push API and VAPID code is allowed only in `push.ts` and `sw.ts` (`phase10-boundaries.test.ts`). The scheduler checks every 30 s and when the page becomes visible, and reloads its data at start, every 15 minutes and on window focus. An occurrence shows only inside its 5-minute fire window, and never inside quiet hours (it is skipped, not deferred).
- **Private notification text.** Notifications use fixed generic copy and no personal details (`src/lib/reminders/copy.ts`: `REMINDER_COPY` per type, `PRIVATE_NOTICE` = "Bloomly has a reminder for you"). Titles, medicine names and other record content are never put in a notification. `TARGET_ROUTE` maps each type to the page a click opens (`NotificationNavigator`).
- **Device switch.** `bloomly.reminders.device` in `localStorage` holds `'true'` or `'false'` and is the only reminder value kept on the device. Preferences (type switches, quiet hours) are saved to the account profile.

### Offline logging

- **Allow-list** (`ALLOWED_OFFLINE_TYPES` in `src/lib/offline/queue.ts`): `water`, `meal`, `mood_log`, `activity_log`. Other record types are never queued.
- **Queue.** An unencrypted per-user IndexedDB store: database `bloomly-offline`, object store `queue` (`indexedDbStore.ts`). At most 200 entries per user (`MAX_QUEUE_PER_USER`). If IndexedDB is unavailable, `volatileStore.ts` keeps entries in memory only.
- **Clearing.** The queue is deleted only through the Log out confirmation (`LogoutConfirm`, which shows how many logs are waiting) or `clearOfflineQueue(userId)` (`queue.ts`), which an account-deletion flow must call after `DELETE /api/me` succeeds (`onAccountDeleted` in `lifecycle.ts`). An expired session (401) keeps the queue.
- **Replay.** `replay.ts` sends entries to `POST /api/records/sync` (`records.sync`) in batches of 25 (`REPLAY_BATCH_SIZE`). Triggers (`useReplayTriggers.ts`): the window `online` event, app start or sign-in, the page becoming visible, and a 60 s timer (`REPLAY_INTERVAL_MS`) while entries wait and the device is online. A 401 pauses replay until the same user signs in again. An entry the server drops is removed with a content-free toast ("One saved-offline log couldn't be synced and was removed from this device."); the toast never names the log.
- **UI.** `WaitingBadge` shows "Waiting to sync" on queued entries; `OfflineBanner` announces offline and back-online states. Bunny progress (`emitRecordSaved`) fires only after the server confirms an entry, never when it is queued.

### Service worker

- Source `src/lib/pwa/sw.ts` (routing rules in `swRouting.ts`). `vite.config.ts` has a small plugin (`bloomlyServiceWorker`, no extra dependency) that builds it into the single classic script `dist/sw.js` after the main build, with a fresh cache version per build.
- Caching: hashed `/assets/*` files and font hosts are cache-first. Navigations are network-first and fall back to the cached app shell. `/api/*` (Files included) and every non-GET request go to the network untouched and are never cached. Only status-200 GET responses are stored. Old Bloomly caches are deleted on activation.
- Update prompt (`UpdatePrompt`): when a new worker is waiting, a prompt reads `Update available` with a `Reload` button. The worker does not take over on its own.
- `src/lib/pwa/register.ts` registers the worker only in a production build (`import.meta.env.PROD`) on a secure context (`window.isSecureContext`). Dev and tests never register it.

### Icons, manifest and splitting

- Icons: `icon-192.png`, `icon-512.png` and `icon-512-maskable.png` in `public/icons`, generated once from `assets/bunny.png` by `bloomly/scripts/make-icons.ps1`. The PNGs are committed; the build does not run the script.
- `public/manifest.webmanifest`: name and short name Bloomly, `start_url` and `scope` `/`, `display: standalone`, theme and background colour `#fff7f9`, the three icons (the 512 maskable one has `purpose: maskable`).
- Code splitting: page components in `src/App.tsx` load with `React.lazy` inside `Suspense`. The last build's chunks were all under 500 kB (largest: the main `index` chunk, about 303 kB).
- Error boundaries (`src/components/app/ErrorBoundary.tsx`): `AppErrorBoundary` wraps the app, and `RouteErrorBoundary` wraps the page area of `AppLayout` and resets when the path changes, so navigation stays usable. A failed lazy chunk shows a chunk-specific message with a `Reload` button.
- Navigation accessibility: a skip link ("Skip to main content", `SkipLink`) to `main#main`; `RouteAnnouncer` moves focus to the page heading after each route change, announces the title through a polite live region and sets `document.title`; every route has a title.

### Phase 10 tests (`src/test`)

- Reminders: `reminder-data.test.ts`, `reminder-fire-decision.property.test.ts`, `reminder-fire-decision.test.ts`, `reminder-key.property.test.ts`, `reminder-notification.property.test.ts`, `reminder-notify.test.ts`, `reminder-occurrences.property.test.ts`, `reminder-occurrences.test.ts`, `reminder-permission.test.ts`, `reminder-prefs-merge.property.test.ts`, `reminder-prefs.property.test.ts`, `reminder-prefs.test.ts`, `reminder-quiet-hours.property.test.ts`, `reminder-routes.test.tsx`, `reminder-scheduler.test.ts`, `reminder-settings-ui.test.tsx`, `notification-navigator.test.tsx`.
- Offline: `offline-banner.test.tsx`, `offline-clientid.property.test.ts`, `offline-connectivity.test.ts`, `offline-create.test.ts`, `offline-hooks.test.tsx`, `offline-indexeddb-store.test.ts`, `offline-lifecycle.test.tsx`, `offline-provider-core.test.tsx`, `offline-provider.test.tsx`, `offline-queue.property.test.ts`, `offline-queue.test.ts`, `offline-replay.property.test.ts`, `offline-replay.test.ts`, `offline-unlock.test.tsx`, `offline-waiting-ui.test.tsx`.
- PWA: `pwa-manifest.test.ts`, `pwa-register.test.ts`, `pwa-sw-routing.property.test.ts`, `pwa-sw-routing.test.ts`, `pwa-sw-worker.test.ts`, `update-prompt.test.tsx`.
- Cross-cutting: `phase10-accessibility.test.tsx`, `phase10-boundaries.test.ts`, `phase10-copy.test.ts`, `phase10-permission-audit.test.tsx`, `phase10-storage-privacy.test.tsx`, `lazy-routes.test.tsx`, `error-boundary.test.tsx`, `navigation-a11y.test.tsx`, `route-titles.property.test.tsx`.

### Windows one-shot commands

Run from `bloomly/frontend`. Each command exits when done.

```
node node_modules\typescript\bin\tsc -b
node node_modules\vitest\vitest.mjs run reminder offline pwa phase10 lazy-routes error-boundary navigation-a11y route-titles update-prompt notification-navigator
node node_modules\vite\bin\vite.js build
```

The `vitest` arguments are path substrings, so the second line runs every file listed above. After the build, `dist/sw.js` sits next to `dist/index.html`.

## Send feedback

Signed-in users open the account menu and choose **Send feedback** to reach `/settings/feedback` (`src/pages/Feedback.tsx`, lazy-loaded). The form has an optional 1-5 star rating and a message of up to 2000 characters with a live remaining count. It posts to `POST /api/feedback` through `src/lib/api.ts`, keeps the text and shows a quiet error if sending fails, and shows "Thank you. Your feedback was sent." on success. Nothing is queued offline. Tests: `src/test/feedback-page.test.tsx`.

## Condition hubs
Condition hubs are private. A hub appears (Health modules, related links, search and suggestions) only for a user who chose that condition in onboarding or later in **Health profile**. The condition list (`src/lib/conditions.ts`, `CONDITION_OPTIONS`) is shown alphabetically so no condition stands out: Anaemia, Diabetes, Fatty liver, High blood pressure, Migraine, PCOS, Thyroid, followed by None and Other.

- **The 7 hubs:** PCOS (`/health/pcos-hub`), Fatty liver (`/health/fatty-liver-hub`), and the config-driven Thyroid, Diabetes, Anaemia, High blood pressure and Migraine hubs (`src/pages/ConditionHub.tsx`, copy and fields in `src/lib/conditionHubs.ts`, slugs `thyroid-hub`, `diabetes-hub`, `anaemia-hub`, `blood-pressure-hub`, `migraine-hub`). Each has a daily check-in, weekly and monthly views, notes, appointments and gentle learning cards.
- **Health profile screen:** `/settings/health-profile` (`src/pages/HealthProfile.tsx`, opened from the account menu after Reminders). Changes show immediately. Data logged in a removed hub stays on the server and returns if the condition is chosen again.
- **Unchosen hub URLs:** visiting a hub URL for a condition the user did not choose renders the normal NotFound page, with no condition name in the page or the document title. Related links to an unchosen hub fall back to `/health`.
- **Readings:** hand-entered readings (glucose, blood pressure, headache level) are shown exactly as entered, with no interpretation, target or advice.
- Tests: `conditions.test.ts`, `conditions.property.test.ts`, `condition-hubs.test.tsx`, `health-profile.test.tsx`.
## Sex-aware features
Onboarding step 4 and **Health profile** have an optional **Sex** choice (`female`, `male`, `other`, `prefer_not`; helpers in `src/lib/sex.ts`). The Period Tracker, cycle cards, the onboarding cycle step and the PCOS condition are hidden only when the value is `male`. Users with any other value, and existing users with no value, keep everything. Nothing is deleted: logged data stays on the server and returns if the value changes back. Tests: `src/test/sex-gating.test.tsx`.

## Partner sharing

My Life has a **Partner** screen at /life/partner. Two users link with an 8-character invite code (valid 24 hours); either can unlink at any time, which deletes the link, both share settings and all messages. Each person chooses what the partner sees: mood (on by default), mood notes, period and cycle (not offered to male profiles), water, steps, and whether the partner may add tasks. The partner can edit, complete or delete only the tasks they added; the owner's own tasks stay read-only to them. Medicines, medical history, vault, labs, notes and condition hubs are never shared. Partners can send short messages (1-1000 characters, online only); a new message arrives as a push notification with the generic text 'Your partner sent you a message.' and never the message itself.

Partner messages can also carry a photo (resized in the browser to at most 1600 px, JPEG) or an audio clip (up to 3 minutes), with an optional caption. Each person can pick a background theme for their own view of the messages: blush, bunny, hearts, flowers, stars, clouds, strawberry or mint.

The Partner area has its own Partner password, separate from the account password. It is set the first time Partner is opened and asked every time after that; the unlock lasts 15 minutes in memory and is dropped when the app is in the background for more than 2 minutes or on sign-out. Forgetting it can be reset with the account password, which deletes all messages, photos and audio with the partner. Screens: Partner home (one row per shared category, then Messages, then Settings), a detail page per category at `/life/partner/view/<category>`, a full-height Messages screen at `/life/partner/messages` and Partner settings at `/life/partner/settings`.
