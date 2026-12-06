# Bloomly

Your body. Your journey. Your little companion. A women's health, wellness and life companion with a bunny mascot.

## Layout

```
backend/            Spring Boot 3.5 / Java 21 REST API (JWT, generic record store)
frontend/           Vite + React + TypeScript + Tailwind app
docker-compose.yml  Postgres for the backend
assets/             Shared artwork (bunny.png)
```

## Run

1. Database (optional): `docker compose up -d` from this folder. Or skip it and use the in-memory H2 profile.
2. Backend: `cd backend && mvn spring-boot:run -Dspring-boot.run.profiles=h2` (or without the profile for Postgres). Serves on :8090.
3. Frontend: `cd frontend && npm install && npm run dev`. Serves on :5173 and proxies `/api` to :8090.

Tests: `mvn test` in `backend`, `npm test` in `frontend`.

## Plan

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: backend, design system, auth, app shell, tab hubs | Done. Part A: foundation, auth, shell. Part B: Home, Health, Nutrition and AI Buddy dashboards from Stitch, plus a My Life dashboard. Water, checklist, supplement log and symptom chips are saved to the backend; the rest is sample data in `frontend/src/data/sample.ts` |
| 2 | Splash, 10-step onboarding, Home wired to the real profile | Done. Splash routes to login, onboarding (resumes at the saved step) or Home. Onboarding saves each step with `PATCH /api/me/profile`. Home, Health, water goal and supplements read the profile; cycle figures stay estimates. Re-run it from the avatar menu (Redo onboarding) |
| 3 | Character customization | Done. Layered SVG bunny with 12 states and idle motion. Screens send reactions through the shared Reaction_Bus (`defaultBus.react` for timed, `hold` for held) on water, meals, checklist, the Buddy mic and taps; ambient states add period support and late-night sleepy. Items unlock from tracked activity. Character Customization at `/buddy/character-customization` edits the name and items and has an animation gallery. Honors reduced motion. Saved in the profile as `bunnyName`, `bunnyOutfit`, `bunnyBow`, `bunnyHat`, `bunnyAccessory`, `bunnyBackground`, `bunnyUnlocked` and the `bunny*` progress counts and dates |
| 4 | Period tracker, PCOS hub, fatty liver hub | Done. Period Tracker; PCOS Hub and Fatty Liver Hub with a daily wellness check-in, weekly and monthly trends, notes, appointments, lab history, weight, hydration, education and gentle suggestions (no diagnosis). New record types `wellness_log`, `weight_log`, `lab_result`, `health_note`, `appointment` are validated in `RecordRules` |
| 5 | Food scanner, meal diary, hydration, nutrition insights | Done. Meal Diary, Hydration and a food database with Indian dishes. The AI Food Scanner (`/nutrition/food-scanner`) shrinks a photo in the browser, sends it to the backend for recognition by OpenAI or Gemini, and shows editable estimates before anything is logged; with no key set it shows a friendly fallback with database search and manual entry. Nutrition Insights (`/nutrition/nutrition-insights`) summarises 7 or 30 days of real meals and water. See "AI food recognition" in `backend/README.md`. |
| 6 | Sleep, fitness, voice diary | Done. Mood & Journal (`/health/mood`): quick mood log, journal and gratitude, mood calendar, analytics and gentle insights, support note. Sleep (`/health/sleep`): nights, goal and bedtime reminder setting, history and trends. Fitness (`/health/fitness`): steps, workouts, guided routines with a timer, low-energy mode, weekly goals. Voice Diary (`/life/voice-diary`): record, live captions or AI transcription with a typing fallback, editable mood, symptom and sleep suggestions, optional encrypted audio, searchable history. Home has "Today at a glance" cards; Health and the PCOS and Liver hubs use the dedicated logs without double counting. New record types `mood_log`, `journal_entry`, `sleep_log`, `steps_log`, `activity_log`, `voice_entry` are validated in `WellbeingRules`. Also the encrypted Files API and speech to text. See "Phase 6" in `backend/README.md` |
| 7 | Notes, tasks, appointments, habit garden | Done. Notes (`/life/notes`) with text or checklist, colours, tags, pin and archive, and encrypted photo and PDF attachments. Tasks (`/life/tasks`) with due dates, repeats, subtasks, views, filters and undo. Habit Garden (`/life/habit-garden`): habits grow plants with streaks, and a plant gets a gentle thirsty state, never a reset. Appointments (`/life/appointments`) with questions to ask, a reminder setting (stored only; alerts come in Phase 10) and calendar export (.ics). The My Life dashboard now shows real data, and Home has "Your day" cards. New record types `note`, `task`, `habit`, `habit_log` are validated in `LifeRules`, and `appointment` has new optional fields. See "Phase 7" in `backend/README.md` |
| 8 | Medicines, medical history, private vault | Done. Medicines (`/health/medicines`): structured medicines with taken/skipped logs and a gentle adherence summary. Medicine times are stored routine times only: no reminders or notifications are sent, there is no dose field, and the app gives no medical advice. Medical History (`/health/medical-history`): user-entered conditions, allergies and other history, with links to related lab results, appointments and health notes in their own features instead of copies. Private Vault (`/life/private-vault`): private items whose files use the existing encrypted Files storage, behind a password re-check kept in memory only that locks after five minutes idle or when the tab is hidden and grants no backend privilege. New record types `medicine`, `medicine_log`, `medical_history`, `vault_item` are validated in `CareRules` and `CareIntegrity`. Verified with the full backend and frontend suites, a production build and the live smoke script `scripts/phase8-smoke.ps1`. See "Phase 8" in `backend/README.md` and `frontend/README.md` |
| 9 | Chat, voice assistant, remember this, weekly planner, daily check-in | Done. Chat (`/buddy/chat`) talks to the companion through `POST /api/ai/chat` and shows an "assistant unavailable" state when no AI provider is configured, never a made-up reply. Each request sends only the message, up to 10 recent turns and memories the user marked "Use as context", never Private Vault items, medical history, medicines, labs or passwords. Voice Assistant (`/buddy/voice-assistant`) uses browser live captions with a typed fallback; no audio is stored and there is no voice output. Remember This (`/buddy/remember-this`) is a memory store where each memory has its own "Use as context" control. Weekly Planner (`/life/weekly-planner`) shows tasks, appointments, habits and notes by reference and stores only the plans (alerts come in Phase 10). Daily Check-in (`/buddy/daily-check-in`) reuses `wellness_log`, one per day. The Buddy landing no longer fakes replies. New record types `conversation`, `memory`, `planner_note` are validated in `CompanionRules`. Verified with the full backend and frontend suites, a production build and the live smoke script `scripts/phase9-smoke.ps1`. See "Phase 9" in `backend/README.md` and `frontend/README.md` |
| 10 | Polish, offline sync, release | Done. In-app reminders, offline everyday logs, the installable PWA, and release polish and hardening |

Cycle and calorie figures in the app are estimates, not medical advice.
