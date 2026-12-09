# Bloomly backend

Spring Boot 3.5 / Java 21 REST API. Auth is a JWT bearer token. Every module stores its data through one generic record API (`type` + `date` + JSON `data`).

## Run

With the in-memory H2 database (no Docker needed):

```
mvn spring-boot:run -Dspring-boot.run.profiles=h2
```

With Postgres:

```
cd ..            # c:\rewardon\heal\bloomly
docker compose up -d
cd backend
mvn spring-boot:run
```

The API listens on http://localhost:8090 (override with `PORT`).

Tests (H2): `mvn test`. Build the jar: `mvn -DskipTests package`, then `java -jar target/bloomly-backend-1.0.0.jar --spring.profiles.active=h2`.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8090` | HTTP port (8080 is avoided on purpose) |
| `DB_URL` | `jdbc:postgresql://localhost:5432/bloomly` | JDBC URL |
| `DB_USER` | `bloomly` | Database user |
| `DB_PASSWORD` | `bloomly` | Database password |
| `JWT_SECRET` | dev value | HMAC secret, at least 32 bytes. Set a long random value in production |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed origins |
| `AI_PROVIDER` | `none` | `none`, `openai` or `gemini`. Anything else behaves as `none` |
| `AI_API_KEY` | empty | Provider API key. Blank means AI is off. Server-side only: never sent to the browser and never logged |
| `AI_MODEL` | provider default | Vision-capable model name. Defaults: `gpt-4o-mini` (openai), `gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite` (gemini). For Gemini, `AI_MODEL` may be a comma-separated ordered list: chat, food scan and transcription try each model in turn and fall back on HTTP 404, 429, 500, 503, a timeout or an empty reply (not on 400, 401 or 403). Each attempt times out after 12 s and the whole chain stays under 25 s. Logs carry only the model name and status code |
| `AI_TRANSCRIBE_MODEL` | provider default | Speech-to-text model for OpenAI. Default `whisper-1`. Gemini uses `AI_MODEL` |
| `FILES_KEY` | dev value | Base64 of a 32-byte AES-256 key that encrypts stored files. The default is for local use only: set your own in production. Changing it makes stored files unreadable |
| `R2_ENDPOINT` | empty | Cloudflare R2 endpoint `https://<accountid>.r2.cloudflarestorage.com`. R2 is used only when `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are all set; otherwise file bytes stay in the database |
| `R2_BUCKET` | empty | R2 bucket name |
| `R2_ACCESS_KEY_ID` | empty | R2 API token access key id. Never logged |
| `R2_SECRET_ACCESS_KEY` | empty | R2 API token secret. Never logged |
| `R2_REGION` | `auto` | SigV4 signing region |
| `AI_BASE_URL` | provider default | Optional override (`https://api.openai.com/v1`, `https://generativelanguage.googleapis.com`), for proxies or compatible gateways |

## API

All endpoints except `/api/auth/*` and `/api/health` need `Authorization: Bearer <token>`. Errors are JSON: `{"error": "..."}`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Public health check |
| POST | `/api/auth/register` | `{name, email, password (min 8)}`. 201 `{token, user}`; 409 if the email exists (case-insensitive) |
| POST | `/api/auth/login` | `{email, password}`. 200 `{token, user}`; 401 on bad credentials |
| GET | `/api/me` | Current user |
| PUT | `/api/me` | `{name?, profile?}` updates name and replaces the profile JSON (same validation as PATCH) |
| PATCH | `/api/me/profile` | JSON object shallow-merged into the profile; a key set to `null` is removed. Returns the user. Used to save onboarding step by step |
| DELETE | `/api/me` | Deletes the account and all its records. 204 |
| GET | `/api/export` | `{user, records, attachments}` with everything the user owns; `attachments` is file metadata only |
| GET | `/api/records/{type}` | List records of a type. Optional `from` and `to` (ISO dates, inclusive) filter on `date` |
| POST | `/api/records/{type}` | `{clientId?, date?, data}`. `clientId` at most 96 characters. A repeated `clientId` returns the existing record |
| PUT | `/api/records/{type}/{id}` | `{date?, data}`. 404 if not yours |
| DELETE | `/api/records/{type}/{id}` | 204; 404 if not yours |
| POST | `/api/records/sync` | `{items: [{type, clientId, date, data}]}`. Safe to retry; returns `{records}` |
| GET | `/api/ai/status` | `{foodScan, transcribe, chat}`. Each flag is true when a provider and key are configured. Requires login |
| POST | `/api/ai/food-scan` | Multipart: `image` (jpeg, png or webp, at most 6 MB), optional `hint` (200 chars) and `mealType`. 200 `{provider, items, notes, estimate: true}`; see below |
| POST | `/api/ai/chat` | `{message, history?, memories?}`. 200 `{reply, provider}`; see Phase 9 below |

`type` must match `^[a-z][a-z0-9_]{1,39}$`. `data` is limited to 256KB (413 above that).

Profile validation (PUT /api/me and PATCH /api/me/profile): serialized profile at most 64KB (413 above); at most 200 top-level keys; keys match `^[A-Za-z][A-Za-z0-9_]{0,59}$` (else 400). Known keys are checked when present and non-null, with a 400 naming the field: `age` 10..120 (integer), `heightCm` 50..260, `weightKg` 20..400, `cycleLength` 15..60 (integer), `periodLength` 1..15 (integer), `waterGoalMl` 500..6000 (integer), `onboardingStep` 0..20 (integer), `onboardingCompleted` boolean, `lastPeriodStart` ISO date not in the future, `wakeTime` and `bedTime` `HH:mm`. Unknown keys are allowed.

Bunny keys follow the same rule: `bunnyOutfit`, `bunnyBow`, `bunnyHat`, `bunnyAccessory` and `bunnyBackground` are strings of at most 40 characters; `bunnyName` is 1..30 characters after trimming; `bunnyUnlocked` is a list of at most 100 ids, each one of the unlockable ids in `BunnyItems.java` (kept in sync with `frontend/src/lib/bunny/catalog.ts`); `bunnyActiveDays`, `bunnyWaterGoalDays`, `bunnyMealsLogged` and `bunnyPeriodDaysLogged` are integers 0..100000; `bunnyLastActiveDay` and `bunnyCountedThrough` are ISO dates (future dates allowed).

`waterReminders` (profile, optional; null removes it) is an object with all four fields required: `enabled` boolean, `everyMin` whole 30..240, `from` and `to` `HH:mm`; a 400 names the failing field (e.g. `waterReminders.everyMin`). Reminders are only stored; notifications arrive in Phase 10.

A repeated `clientId` is idempotent even under concurrent requests: if the insert loses the unique-constraint race, the existing record is returned.
Record validation for the Period Tracker types (create, update and sync; other types are not checked). A failure is a 400 with `{error}` naming the problem:
- `period`: `data.start` is required and must be an ISO date; `data.end` is optional, an ISO date on or after `start`, and the period spans at most 15 days (inclusive); the record `date`, when sent, must equal `data.start`.
- `cycle_log`: `date` is required; `data.flow` is one of `none`, `spotting`, `light`, `medium`, `heavy`; `data.symptoms` (optional) is a list of at most 20 ids from `cramps`, `bloating`, `headache`, `acne`, `breast_tenderness`, `mood_changes`, `fatigue`, `backache`, `nausea`, `cravings`, `insomnia` (kept in sync with `frontend/src/lib/period.ts`); optional text limits: `other` 500, `mood` 40, `notes` 2000 characters.


Phase 4B record validation (same rules on create, update and sync; unknown ids in `data` are ignored, numbers must be JSON numbers, `date` is required for all five):
- `wellness_log`: all fields optional. `energy`, `sleepQuality` whole 1..5; `sleepHours` 0..24; `acne`, `hairFall`, `skin`, `bloating` whole 0..3; `exerciseMin` 0..600; `steps` whole 0..100000; `mood` an id matching `^[a-z][a-z0-9_]{0,39}$`; `nutrition` object with `veg` 0..20, `sugaryDrinks` 0..20, `friedMeals` 0..10, `alcoholUnits` 0..50; `notes` at most 2000 characters.
- `meal`: `mealType` one of breakfast/lunch/dinner/snack and `name` (1..120 chars) and `kcal` 0..20000 are required; `protein`, `carbs`, `fat`, `fiber` 0..3000; `source` manual/database/scan; `time` `HH:mm`; `notes` at most 1000 characters; `photo` is rejected. Optional `items` (at most 30): `name` 1..120, `foodId` `^[a-z0-9][a-z0-9_-]{0,59}$`, `servings` 0.25..20, `grams` 0..10000, `kcal` 0..5000 (required), macros 0..1000. When items are present, each total must equal the sum of the items within max(2, 2%). Counts toward the Meals_Logged unlock.
- `weight_log`: `data.kg` required, 20..400.
- `lab_result`: `data.test` one of `alt`, `ast`, `ggt`, `alp`, `bilirubin`, `albumin`, `platelets`, `triglycerides`, `hba1c`, `fasting_glucose`, `fibroscan_cap`, `fibroscan_kpa`; `value` required number 0..1,000,000; `unit` required text up to 20; optional `labName` (120) and `notes` (1000).
- `health_note`: `hub` is `pcos` or `liver`; `title` required (120); `body` required (5000).
- `appointment`: `doctor` required (120) (Phase 7 adds more optional fields, see below); optional `time` `HH:mm`, `place` (200), `reason` (500), `hub` (`pcos`, `liver` or `general`) and `done` (boolean).

## AI food recognition (Phase 5)

`POST /api/ai/food-scan` sends a meal photo to a vision model and returns estimated foods. Code lives in `com.bloomly.ai`: an `AiClient` interface (`enabled()`, `analyzeFood(...)`) with `OpenAiClient`, `GeminiClient` and `NoopAiClient`. Phase 9 adds `chat(...)` to the same interface. Clients use Spring's `RestClient` with a 30 s timeout; no provider SDKs.

- Keys stay on the server. They are read only from `AI_API_KEY` / `bloomly.ai.api-key`, sent only to the provider as a header, and never returned or logged. Provider errors are logged by exception type only.
- The image is analysed in memory and **not stored**. Nothing about it is written to the database or disk.
- Enable it in PowerShell before starting the backend:
  ```powershell
  $env:AI_PROVIDER='openai'; $env:AI_API_KEY='sk-...'
  # or: $env:AI_PROVIDER='gemini'; $env:AI_API_KEY='...'
  # optional: $env:AI_MODEL='gpt-4o-mini'; $env:AI_BASE_URL='...'
  mvn spring-boot:run -Dspring-boot.run.profiles=h2
  ```
- Output is validated server-side: at most 15 items, names up to 120 characters, numbers clamped to the meal record ranges (kcal 0..5000, macros 0..1000, grams 0..10000), `confidence` 0..1. Items without a name or calories are dropped. All values are estimates.
- Errors are JSON `{error, code}`: 400 `invalid_image` / `invalid_hint` / `invalid_meal_type`, 413 `image_too_large`, 415 `unsupported_type` (the file's first bytes must match its type), 429 `rate_limited`, 502 `ai_failed`, 503 `ai_disabled` ("AI food recognition is not set up yet"). File checks run first, so a bad file is rejected even when AI is off.
- Rate limit: 20 scans per user per hour (`bloomly.ai.scans-per-hour`), in memory, so it resets on restart and is per instance. Only calls that reach the provider count.
- The request body size limit in `application.yml` stays 8 MB; the endpoint itself caps the image at 6 MB.

## Phase 6: wellbeing, sleep, activity, voice and files

### Record validation

Same rules on create, update and sync (`WellbeingRules`). `date` is required for all six types; unknown keys in `data` are ignored; a 400 names the failing field. "Whole" means an integer.

- `mood_log`: `mood` is required, one of happy, excited, calm, okay, sad, anxious, stressed, irritated, tired. Optional: `intensity` whole 1..5, `time` `HH:mm`, `tags` (at most 12, unique, `^[a-z][a-z0-9_-]{0,29}$`), `note` (2000), `source` manual/voice/checkin.
- `journal_entry`: `kind` is required, `journal` or `gratitude`; optional `title` (120). `journal` needs `text` of 1..10000 characters after trimming. `gratitude` needs `items`, 1 to 5 strings of 1..200 characters after trimming, and may have `text` (2000).
- `sleep_log`: `bedTime` and `wakeTime` (`HH:mm`, required, must differ) and `durationMin` (whole, required) which must equal `(wake - bed + 1440) mod 1440` (so at least 1; 23:30 to 07:00 is 450). Optional: `quality` and `morningEnergy` whole 1..5, `awakenings` whole 0..20, `notes` (1000).
- `steps_log`: `steps` whole 0..100000 (required); optional `distanceKm` 0..200, `source` manual/device.
- `activity_log`: `category` one of walking, yoga, stretching, beginner, home, relaxation, other; `name` 1..120 characters after trimming; `durationMin` whole 1..600 (all three required). Optional: `intensity` light/moderate/vigorous, `time` `HH:mm`, `distanceKm` 0..200, `kcal` whole 0..3000, `routineId` `^[a-z0-9-]{1,40}$`, `notes` (1000).
- `voice_entry`: `transcript` 1..20000 characters after trimming (required). Optional: `time` `HH:mm`, `durationSec` whole 0..3600, `moods` (at most 5, unique, same ids as `mood_log`), `symptoms` (at most 20, same ids as `cycle_log`), `sleep` good/okay/poor, `tags` (same rule as `mood_log`), `audioFileId` (a UUID; it is not checked against stored files), `language` (a code like `en` or `en-US`, at most 20 characters), `edited` boolean.

### Profile keys

`sleepGoalMin` whole 240..720. `bedtimeReminder` is an object with all of `enabled` boolean, `time` `HH:mm`, `minutesBefore` whole 0..120. `activityGoals` is an object with all of `stepsPerDay` 1000..50000, `activeMinPerWeek` 30..1500, `workoutsPerWeek` 0..21 (whole numbers). With `PATCH /api/me/profile`, a null value removes the key. A 400 names the field (e.g. `activityGoals.stepsPerDay`).

### Files API (`/api/files`)

Per-user attachments for the Voice Diary (`voice`), Notes (`note`) and Private Vault (`vault`). All endpoints need the bearer token. A file belonging to another user is a 404.

| Method | Path | Description |
|---|---|---|
| POST | `/api/files` | Multipart: `file`, `purpose` (`voice`, `note` or `vault`). 201 `{id, purpose, contentType, sizeBytes, originalName, createdAt}` |
| GET | `/api/files` | List, newest first, optional `?purpose=`. Same JSON shape. Reads metadata columns only, never the encrypted bytes |
| GET | `/api/files/{id}` | Decrypted bytes with the stored `Content-Type`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `Content-Disposition: inline; filename=...` |
| DELETE | `/api/files/{id}` | 204 |

- Allowed types: `voice` takes audio (`audio/webm`, `ogg`, `mp4`, `mpeg`, `wav`, `x-wav`, `aac`); `note` and `vault` take `image/jpeg`, `image/png`, `image/webp` and `application/pdf`. Codec parameters in the content type are dropped. The file's first bytes must match the declared type.
- The stored `originalName` is cleaned: base name only, odd characters become `_`, at most 200 characters.
- Limits: 10 MB per file; per-user quota `bloomly.files.quota-bytes` (default 250 MB = 262144000). The quota check is not atomic, so two parallel uploads can overshoot by one file. Multipart requests are capped at 12 MB in `application.yml`.
- Encryption: each file is encrypted with AES-256-GCM (random 12-byte IV per file, file id bound in as authenticated data) using `FILES_KEY`, a 32-byte key in base64. The backend refuses to start if the key does not decode to 32 bytes. The default is a fixed dev-only value; set your own in production. **Changing the key makes every stored file unreadable.** The SHA-256 of the plaintext is stored next to the ciphertext.
- Storage: by default the encrypted bytes live in the database (`attachment.data`), not on disk. When the four `R2_*` variables are set, the same ciphertext is uploaded to Cloudflare R2 instead (path-style `PUT/GET/DELETE {endpoint}/{bucket}/files/<userId>/<attachmentId>`, AWS Signature V4 with the JDK only, 10 s connect / 30 s read timeout, one retry on I/O error or 5xx). The row then holds only metadata plus `storage_key`, and quota still uses `sizeBytes`. A failed R2 upload returns 503 `storage_unavailable` and saves nothing. Deleting a file, a vault item, a partner link or the account deletes the R2 objects after the database commit (best effort; failures log only host and status). A job moves old database rows to R2 every 2 minutes (20 per pass; `bloomly.files.migrate=false` disables it, and the `h2` profile does). `StorageSchemaMigration` runs `ALTER TABLE attachment ALTER COLUMN data DROP NOT NULL` once at startup on PostgreSQL only, because `ddl-auto: update` does not relax an existing NOT NULL; errors are ignored. Back up the database, the bucket and the key together. `GET /api/export` lists attachment metadata only. Deleting the account deletes its files.
- Errors are `{error, code}`: 400 `bad_purpose` / `empty_file`, 413 `too_large` / `quota_exceeded`, 415 `unsupported_type`, 404 for an unknown or foreign id.

### Speech to text: `POST /api/ai/transcribe`

Multipart: `audio` (same audio types and magic-byte check as `voice` files, at most 10 MB), optional `language` (a code like `en` or `en-US`). 200 `{text, provider}`. Text is trimmed and cut at 20000 characters. The audio is transcribed in memory and **not stored**; save it separately through `/api/files` if the user wants to keep it.

- Rate limit: 30 per user per hour (`bloomly.ai.transcribes-per-hour`), in memory and per instance. Only calls that reach the provider count.
- Models: OpenAI uses `AI_TRANSCRIBE_MODEL` (default `whisper-1`); Gemini uses `AI_MODEL`.
- Errors `{error, code}`: 400 `invalid_audio` / `invalid_language`, 413 `too_large`, 415 `unsupported_type`, 429 `rate_limited`, 502 `ai_failed`, 503 `ai_disabled`. File checks run first, so a bad file is rejected even when AI is off.
- `GET /api/ai/status` returns `{foodScan, transcribe, chat}`; `foodScan` and `transcribe` are true when a provider and key are set.
## Phase 7: notes, tasks, habits, appointments

Same rules on create, update and sync (`LifeRules`, plus `RecordRules.appointment`). Strings are length-checked after trimming; unknown keys in `data` are ignored; a 400 names the failing field. "Whole" means an integer. Dates are `yyyy-MM-dd`, times `HH:mm`. `tags` use the `mood_log` rule (at most 12, unique, `^[a-z][a-z0-9_-]{0,29}$`). A PUT sets the record `date` to the request's date, so a null date clears it.
- `note` (record date optional): `kind` is required, `text` or `checklist`. Optional: `title` (120), `body` (20000), `items` (at most 100 objects `{text 1..200 (required), done boolean}`), `color` (cream, peach, lavender, mist, sage, blush), `pinned`, `archived` (booleans), `tags`, `attachments` (at most 10 unique UUIDs, ids from `/api/files` with purpose `note`; not checked against stored files). At least one of a non-blank title, a non-blank body or one item is required, else 400 `note needs a title, some text or a checklist item`.
- `task` (record date optional, it is the due date): `title` required 1..200. Optional: `notes` (2000), `done` boolean, `doneOn` date, `dueTime` `HH:mm` (needs a record date, else 400 `dueTime needs a due date`), `priority` low/medium/high, `category` (personal, health, work, home, errands, self_care, other), `energy` low/medium/high, `repeat` (none, daily, weekdays, weekly, monthly; anything but `none` needs a record date, else 400 `repeat needs a due date`), `subtasks` (at most 30 objects `{text 1..200, done}`), `timesDone` whole 0..100000, `lastDoneOn` date.
- `habit` (record date optional, the start day): `name` required 1..60; `plant` required, one of sunflower, tulip, daisy, rose, lavender, cactus. Optional: `days` (1 to 7 unique whole numbers 0..6, 0 = Sunday; missing means every day), `target` whole 1..20, `unit` (20), `reminderTime` `HH:mm`, `archived` boolean, `why` (200).
- `habit_log` (date required): `habitId` required UUID; `count` required whole 0..20; optional `note` (300). The app uses clientId `habit-<habitId>-<date>`; the server does not enforce it.
- `appointment`: the existing rules are unchanged. New optional fields: `kind` (doctor, dentist, therapy, lab_test, scan, vaccination, checkup, other), `durationMin` whole 5..600, `remindBefore` whole 0..10080 (minutes), `questions` (at most 20 strings of 1..200), `notes` (2000), `phone` matching `^[+0-9() .-]{3,30}$`.

## Phase 8: Medicines, Medical History, Private Vault

Four new record types use the generic record API: `medicine`, `medicine_log`, `medical_history` and `vault_item`. Validation runs on create, update and every sync item, in two steps:

1. **Static rules** (`CareRules`, dispatched from `RecordRules.check` before the older validators). They check shape, enums, lengths and field relationships, and canonicalize a few fields. They do not touch the database or the clock.
2. **Owned-reference and clock rules** (`CareIntegrity`). They look up referenced rows for the current user and compare dates with the injected `Clock` (`TimeConfig`, `Clock.systemUTC()` by default).

A failure is a 400 `{error}` that names the field. Unknown keys in `data` are kept. The 256KB `data` limit and all pre-Phase-8 rules are unchanged. Records return `{id, type, clientId, date, data, createdAt, updatedAt}` with status 200, and `data` holds the canonical values.

### UTC offset header

Create, update and sync accept an optional `X-Bloomly-UTC-Offset-Minutes` header: whole minutes east of UTC, `-840` through `840` (the frontend sends `-Date.getTimezoneOffset()`, so UTC+1 is `60`). It sets the "current local day" used for future-date checks. Without the header the offset is `0` (UTC). A non-integer or out-of-range value is a 400: `X-Bloomly-UTC-Offset-Minutes must be a whole number from -840 through 840`.

### Client ids

`clientId` is at most 96 characters (entity column and both DTOs); older, shorter ids stay valid. An id of 97 or more characters is a 400 on both create and sync: `POST /api/records/{type}` reports `clientId size must be between 0 and 96`, and `POST /api/records/sync` reports the item's path, for example `items[0].clientId size must be between 0 and 96`. The app uses `medicine-log:<medicineId>:<YYYY-MM-DD>:<HH:mm>` (66 characters) for a scheduled occurrence and `medicine-log:<medicineId>:as-needed:<UUID>` (96 characters) for an as-needed entry. A retry with the same `clientId` is still validated and then returns the existing record unchanged.

### `medicine`

The record `date` (optional) is the schedule start date.

- `name` required, 1..120 characters after trimming (stored trimmed).
- `kind` `medicine` or `supplement`; `scheduleMode` `scheduled` or `as_needed`; `status` `active` or `archived` (all required).
- `times`: with `scheduled`, 1 to 12 unique `HH:mm` values, stored sorted; with `as_needed`, it must be omitted.
- `weekdays` (optional): 1 to 7 unique whole numbers 0..6, `0` = Sunday, stored sorted. Missing means every day.
- `endDate` (optional) `YYYY-MM-DD`, on or after the record date when both are set.
- Optional text: `prescribingClinician` 120, `reason` 500, `note` 2000 characters.
- Dose fields are rejected. If `data` contains any of `dose`, `dosage`, `strength`, `amount`, `quantity`, `doseUnit` or `amountUnit` (exact key names, any value, including `null`), the request is a 400 such as `medicine dose is not supported`.

```http
POST /api/records/medicine
X-Bloomly-UTC-Offset-Minutes: 60

{"date": "2026-03-01", "data": {"name": "  Morning medicine ", "kind": "medicine",
  "scheduleMode": "scheduled", "times": ["20:00", "08:00"], "weekdays": [5, 1, 3], "status": "active"}}
```

```json
{"id": "3f1c…", "type": "medicine", "clientId": null, "date": "2026-03-01",
 "data": {"name": "Morning medicine", "kind": "medicine", "scheduleMode": "scheduled",
          "times": ["08:00", "20:00"], "weekdays": [1, 3, 5], "status": "active"},
 "createdAt": "…", "updatedAt": "…"}
```

### `medicine_log`

- `date` required, not after the current local day (`medicine_log date must not be after the current local day`).
- `medicineId` required UUID of a `medicine` record owned by the caller. A missing id, another user's id and the id of a different record type all get the same 400: `medicineId does not identify an owned medicine`.
- `scheduledTime` `HH:mm`. Required when the referenced medicine is `scheduled` (`medicine_log scheduledTime is required for a scheduled medicine`), optional for `as_needed`.
- `status` `taken` or `skipped` (required).
- `loggedAt` required ISO-8601 instant (`Z` or an offset), at most five minutes after backend time. It is stored in UTC: `2026-03-11T09:15:00+01:00` becomes `2026-03-11T08:15:00Z`.
- `note` optional, 1000 characters.

```json
{"clientId": "medicine-log:3f1c…:2026-03-11:08:15", "date": "2026-03-11",
 "data": {"medicineId": "3f1c…", "scheduledTime": "08:15", "status": "taken",
          "loggedAt": "2026-03-11T09:15:00+01:00"}}
```

### `medical_history`

- `kind` one of `condition`, `allergy`, `procedure`, `surgery`, `hospitalization`, `vaccination`, `injury`, `family_history`, `other`; `title` 1..160 characters after trimming (stored trimmed). Both required.
- `status` optional: `active`, `resolved`, `ongoing` or `unknown`.
- `archived` boolean and `source` (`user_entered` or `profile_import`) are required.
- Date: an optional record `date` not after the current local day, or an optional `year` (whole number, 1000 up to the current local year). Sending both is a 400 naming `year`. `dateUncertain` (boolean) set to `true` needs a date or a year.
- Optional text: `clinician` 120, `place` 200, `notes` 5000 characters.
- `tags`: at most 12 unique strings, each 1..30 characters after trimming (stored trimmed).
- Allergy only: `reaction` (1000 characters) and `severity` (`mild`, `moderate`, `severe`, `unknown`). Either key on another kind is a 400 naming it.

```json
{"date": null, "data": {"kind": "condition", "title": "Seasonal history", "archived": false, "source": "user_entered"}}
```

### `vault_item`

- `title` 1..160 characters after trimming; `category` one of `report`, `prescription`, `scan`, `lab`, `vaccination`, `insurance`, `identity`, `bill`, `other`; `favorite` and `archived` booleans. All required. The record `date` (optional) is the document date.
- Optional: `provider` 200, `notes` 5000 characters, `tags` (same rule as `medical_history`).
- `fileIds`: 1 to 10 unique UUIDs. Every id must be a file the caller owns, checked through a metadata-only lookup (`findMetaByIdAndUserId`) that never loads file bytes. Missing and foreign ids get the same 400 (`fileIds contains a file that is not owned by the current user`). An owned file with another purpose is a 400 `fileIds must reference purpose vault`. An update checks every id that remains in the list.

Upload the files first, then create the item:

```http
POST /api/files          (multipart: file=report.pdf, purpose=vault)
-> 201 {"id": "9b2e…", "purpose": "vault", "contentType": "application/pdf", "sizeBytes": 48213,
        "originalName": "report.pdf", "createdAt": "…"}

POST /api/records/vault_item
{"data": {"title": "Insurance document", "category": "insurance", "favorite": false,
          "archived": false, "fileIds": ["9b2e…"]}}
```

### Sync

`POST /api/records/sync` applies the same static and integrity rules to each item in array order. Each item commits on its own: the first invalid item stops the request with its 400, and the items before it stay saved. A `medicine_log` can only reference a medicine id that already exists; ids created earlier in the same request are not known to the caller. Field constraints on the items (`type` not blank, `clientId` at most 96 characters) are checked for the whole request before any item is saved, so one too-long `clientId` returns 400 naming `items[<index>].clientId` and saves nothing from that request.

### Deletion cascades

`DELETE /api/records/{type}/{id}` runs one transaction for these two types; any failure rolls back every row in it, and 204 means the whole delete committed.

- `medicine`: deletes the caller's `medicine_log` records whose `medicineId` equals the medicine id, then the medicine. Other logs and other users' data are untouched.
- `vault_item`: deletes the item, then each linked file that no other `vault_item` of the same user still lists in `fileIds`. A file shared by two items survives until the last item that lists it is deleted. Other users' files are never touched.

Other record types keep the plain single-row delete.

### Profile flag `structuredMedicines`

Optional boolean in the profile (wrong type: 400 `structuredMedicines must be a boolean`). The frontend sets it to `true` when the first `medicine` is created or imported. The change is one-way: absent or `false` may become `true`, but once the stored value is `true`, both `PUT /api/me` and `PATCH /api/me/profile` reject setting it to `false`, removing it (`null` in a patch) or omitting it from a full PUT profile, with 400 `structuredMedicines cannot be changed or removed after it is true`. The legacy `medicines`, `conditions` and `allergies` arrays are never changed by the backend.

```http
PATCH /api/me/profile   {"structuredMedicines": true}    -> 200
PATCH /api/me/profile   {"structuredMedicines": null}    -> 400
```

### Files, privacy gate and export

- Vault files use the Phase 6 Files API unchanged: `purpose=vault` takes only `image/jpeg`, `image/png`, `image/webp` and `application/pdf`, the first bytes must match the declared type (415 `unsupported_type`), at most 10 MB (10 MiB) per file (413 `too_large`), and the per-user quota `bloomly.files.quota-bytes` (default 262144000 bytes = 250 MiB, 413 `quota_exceeded`) covers voice, note and vault files together. Bytes are encrypted with AES-256-GCM using `FILES_KEY`, and downloads send `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. Another user's file is a 404.
- Every Phase 8 record and file call needs a valid JWT (401 otherwise).
- The Private Vault password screen is a frontend-only, in-memory privacy check. It verifies the password through `POST /api/auth/login` and throws the returned token away. It grants no backend privilege: the backend has no "unlocked" state, and any valid JWT for the user can read that user's `vault_item` records and vault files. The data controls are the JWT, owner-scoped queries, reference checks and encryption at rest.
- `GET /api/export` returns `{user, records, attachments}`: the profile (with the legacy arrays), every record including the four Phase 8 types and legacy `med_log`, and attachment metadata `{id, purpose, contentType, sizeBytes, originalName, createdAt}`. It never contains file bytes, plaintext or ciphertext, IVs or file hashes.
- `DELETE /api/me` removes all of the user's records, including Phase 8 ones, and all of their files.

### Running locally

Use a free port other than 8080, for example:

```powershell
$env:PORT='8091'; mvn spring-boot:run -Dspring-boot.run.profiles=h2
# then call http://localhost:8091/api/records/medicine with the bearer token
```

## Phase 9: Chat, Remember This, Weekly Planner, Daily Check-in

Three new record types use the generic record API: `conversation`, `memory` and `planner_note`. `RecordRules.check` dispatches them to `CompanionRules` after `CareRules` and before the `LifeRules` and `WellbeingRules` fallbacks, so every pre-Phase-9 type keeps its validator. The same rules run on create, update and every sync item. A failure is a 400 `{error}` that names the field. Text fields are length-checked after trimming and stored trimmed; unknown keys in `data` are kept. The 256KB `data` limit (413) and the user-scoped `clientId` idempotency are unchanged.

No Phase 9 record has a backend clock-relative rule. `CompanionRules` reads neither the clock nor the database, and the `X-Bloomly-UTC-Offset-Minutes` header has no effect on these types (it is still range-checked when sent). The planner week and the check-in day are computed on the client from the device's local day.

### `conversation`

The record `date` is optional. One record holds one bounded chat.

- `messages` required: a list of 1 to 40 objects. Each message has:
  - `role`: `user` or `assistant`.
  - `text`: 1..4000 characters after trimming (stored trimmed).
  - `mid`: a UUID, unique within the list. A repeated `mid` is a 400 `messages mid must be unique`.
  - `at`: an ISO-8601 instant such as `2026-03-10T08:00:00Z`, stored as sent.
- `title` optional, 1..120 characters after trimming.
- `archived` boolean, required.

The backend never adds or drops messages. A 41st message is a 400 (`conversation messages must be a list of 1 to 40 messages`); the app starts a new `conversation` record when the active one holds 40. A retried send reuses its `mid`, so the app can reconcile instead of appending a duplicate.

```http
POST /api/records/conversation

{"data": {"title": " Morning chat ", "archived": false, "messages": [
  {"role": "user", "text": "  hi bunny  ", "mid": "6f1c2b9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f", "at": "2026-03-10T08:00:00Z"}]}}
```

```json
{"id": "…", "type": "conversation", "clientId": null, "date": null,
 "data": {"title": "Morning chat", "archived": false, "messages": [
   {"role": "user", "text": "hi bunny", "mid": "6f1c2b9e-1d2a-4c3b-8e4f-5a6b7c8d9e0f", "at": "2026-03-10T08:00:00Z"}]},
 "createdAt": "…", "updatedAt": "…"}
```

### `memory`

A note the user saved on purpose. The record `date` is optional. The text is stored as entered (trimmed); the backend adds nothing to it.

- `text` required, 1..1000 characters after trimming.
- `category` optional: `preference`, `routine`, `reminder`, `fact` or `other`.
- `tags` optional: at most 12 strings, each 1..30 characters after trimming, unique after trimming (stored trimmed).
- `pinned`, `archived` and `useAsContext` booleans, all required. The app sends a memory to the assistant only when `useAsContext` is `true` and `archived` is `false`.

```json
{"data": {"text": "  likes mint tea  ", "category": "preference", "tags": [" tea "],
          "pinned": true, "archived": false, "useAsContext": true}}
```

The stored `data` is `{"text": "likes mint tea", "category": "preference", "tags": ["tea"], "pinned": true, "archived": false, "useAsContext": true}`.

### `planner_note`

One record per week. The planner week is seven days starting on Monday.

- The record `date` is required and must be the week's Monday (`planner_note date must be the week Monday`). A PUT sets the record date too, so moving a note to a non-Monday is a 400.
- `focus` optional, at most 500 characters after trimming.
- `blocks` optional: at most 30 objects, each with `date` (`YYYY-MM-DD`, from the Monday through the Sunday six days later), `text` 1..200 characters after trimming, and boolean `done`. A block outside the week is a 400 `blocks date must be within the planner week`.

```json
{"date": "2026-03-09", "data": {"focus": "  rest more  ",
  "blocks": [{"date": "2026-03-11", "text": " stretch ", "done": false}]}}
```

The stored `data` is `{"focus": "rest more", "blocks": [{"date": "2026-03-11", "text": "stretch", "done": false}]}`. With `date` `2026-03-09`, a block dated `2026-03-16` is rejected.

The planner shows existing `task`, `appointment`, `habit`, `habit_log` and `note` records by reference. It does not copy them into `planner_note`, and those types keep their Phase 7 rules.

### Daily check-in

The Daily Check-in reuses the existing `wellness_log` type and its per-day `clientId` (`wellness_log-<date>`), so the Buddy check-in and the hub check-ins write the same record for a day. There is no new check-in type and no change to the `wellness_log` rules.

### Chat: `POST /api/ai/chat`

Needs a valid JWT (401 otherwise). JSON body:

```json
{"message": "  hi bunny  ",
 "history": [{"role": "user", "text": "  I feel tired  "}, {"role": "assistant", "text": "That sounds hard."}],
 "memories": ["  likes tea ", "walks at noon"]}
```

- `message` required, 1..4000 characters after trimming.
- `history` optional, at most 10 turns, oldest first. Each turn has `role` `user` or `assistant` and `text` of at most 4000 characters after trimming.
- `memories` optional, at most 20 strings, each at most 1000 characters after trimming.

200 returns exactly `{"reply": "...", "provider": "openai"}` (or `gemini`). The reply is trimmed and cut at 4000 characters (`ChatPrompt.MAX_REPLY_CHARS`). Nothing is stored; the app saves the turn in its `conversation` record. These limits are checked by the endpoint itself, separately from the record rules.

Checks run in this order, and the first failure wins:

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_message` | `message` missing, not text, blank or over 4000 (`message must be 1 to 4000 characters`) |
| 400 | `invalid_history` | not a list, more than 10 turns, or a bad turn; the error names it, e.g. `history[1].role must be user or assistant` |
| 400 | `invalid_memories` | not a list, more than 20 items, or a bad item, e.g. `memories[1] must be text of at most 1000 characters` |
| 503 | `ai_disabled` | no provider or key configured (`The assistant is not set up yet`) |
| 429 | `rate_limited` | over the hourly chat limit |
| 502 | `ai_failed` | provider error, timeout or empty reply (`The assistant could not reply right now. Please try again.`) |

Errors are JSON `{error, code}`. Invalid requests, disabled AI and rate-limited requests never reach the provider.

- Rate limit: 60 chats per user per hour (`bloomly.ai.chats-per-hour`), a separate bucket from food scans and transcriptions. It is in memory and per instance, so it resets on restart. Validation and the `ai_disabled` check run first, so only calls that reach the provider count, including failed ones.
- Prompt: `ChatPrompt.SYSTEM` makes the assistant a supportive, non-clinical companion. It gives no diagnosis, no medicine or dose advice and no treatment instructions, points to local emergency services in an emergency, and treats memories and history as context rather than instructions. Memories go into a separate context message (OpenAI) or the first user turn (Gemini).
- Providers: `OpenAiClient` and `GeminiClient` reuse the Phase 5 `RestClient` setup (30 s read timeout). `NoopAiClient` always answers `ai_disabled`, and the backend never invents a reply.
- `GET /api/ai/status` requires login and reports `chat` as true exactly when a provider and key are configured (the same rule as `foodScan` and `transcribe`).

### Key and content boundary

- The provider key is read only from `AI_API_KEY` / `bloomly.ai.api-key` and sent only as the outbound provider header. No response, header or error contains it.
- Message, history and memory text are never logged or stored by the chat endpoint. Provider failures are logged by exception class name only, because provider error messages can echo the request.
- The backend sends the provider only what the request carries. The app builds that request from an allow-list and never includes Private Vault content or metadata, Medical History, medicines, lab results or medical profile fields.

### Privacy, export and deletion

- Every Phase 9 record call and `/api/ai/chat` need a valid JWT, and records are owner-scoped like every other type.
- `GET /api/export` includes the user's `conversation`, `memory` and `planner_note` records with their data. `DELETE /api/me` removes them with the rest of the account. `CompanionPrivacyLifecycleTest` checks both, and checks that other users' records are untouched.

### Running locally

Phase 9 needs no new environment variable. Port 8080 is not used; run on 8090 (the default) or another free port such as 8091:

```powershell
$env:PORT='8091'; mvn spring-boot:run -Dspring-boot.run.profiles=h2
# optional: $env:AI_PROVIDER='openai'; $env:AI_API_KEY='sk-...'   (without a key, /api/ai/chat returns 503 ai_disabled)
```

## Phase 10: hardening and production profile

No new record types or endpoints. Phase 10 tightens limits, errors and startup checks.

### Sync cap

`POST /api/records/sync` accepts at most 100 items. `SyncRequest.items` carries `@Size(max = 100)`, so a longer list is a 400 whose message names `items`, and nothing from that request is saved. A missing list is still accepted and syncs nothing. Per-item rules are unchanged.

### Deleted-user tokens

`JwtFilter` verifies the token signature and then checks `UserRepository.existsById` for the user id inside it. A validly signed token for a deleted (or never existing) user authenticates nobody, so protected endpoints answer 401 instead of serving an empty account. This applies, for example, to a token kept after `DELETE /api/me`.

### Security and response headers

- No generated password: `BloomlyApplication` excludes `UserDetailsServiceAutoConfiguration`, so Spring Boot does not create a default user or print a generated password at startup. Auth is JWT only.
- `SecurityConfig` sends `Referrer-Policy: no-referrer` on responses.
- Compression: `server.compression` is on for JSON, text, HTML, JavaScript and CSS. Responses under 1 KB (`min-response-size: 1KB`) are sent uncompressed.
- Errors never expose internals: `server.error.include-stacktrace: never` and `server.error.include-exception: false`, so error bodies carry no stack trace or exception class name.

### Production profile

Start with `SPRING_PROFILES_ACTIVE=prod`. `application-prod.yml` has no secret defaults and reads these from the environment:

| Variable | Used for |
|---|---|
| `JWT_SECRET` | `bloomly.jwt.secret` (HMAC key) |
| `FILES_KEY` | `bloomly.files.key` (base64 AES-256 key for stored files) |
| `DB_PASSWORD` | `spring.datasource.password` |

If one of them is missing, startup fails on the unresolved placeholder. The database URL and user are not set in the prod file. They come from `application.yml`: `DB_URL` (default `jdbc:postgresql://localhost:5432/bloomly`) and `DB_USER` (default `bloomly`), so set both for a real database. `PORT`, `CORS_ORIGINS` and the `AI_*` variables work as in the table above. Error handling and compression settings are inherited from `application.yml`.

```powershell
$env:SPRING_PROFILES_ACTIVE='prod'; $env:PORT='8091'
$env:DB_URL='<jdbc url>'; $env:DB_USER='<user>'; $env:DB_PASSWORD='<password>'
$env:JWT_SECRET='<random value, at least 32 bytes>'; $env:FILES_KEY='<base64 of 32 random bytes>'
java -jar target/bloomly-backend-1.0.0.jar
```

### `ProdSecretsGuard`

Under the `prod` profile only, `ProdSecretsGuard` runs at startup and refuses to start when:

- `JWT_SECRET` is unset or equal to the development default;
- `JWT_SECRET` is shorter than 32 bytes in UTF-8;
- `FILES_KEY` is unset or equal to the development default.

The failure message names the variable (`JWT_SECRET` or `FILES_KEY`) and never includes a secret value. Other profiles (`h2`, default) are not checked.

### Tests

New test classes: `SyncLimitTest`, `DeletedUserTokenTest`, `SecurityHardeningTest`, `ResponseHardeningTest` and `ProdSecretsGuardTest`. Run the whole suite with `mvn test` (or `mvn -o test` to work offline).

## Send feedback

`POST /api/feedback` (bearer token) stores a message from the signed-in user. Body: `{message, rating?}`. `message` is trimmed and must be 1..2000 characters; `rating` is optional, a whole number 1..5. A 400 names the failing field. Success is 201 `{id}`. Each user can send 10 per hour (429 after that). Feedback rows are removed with the account (`DELETE /api/me`), and the message text is never logged. The owner reads feedback directly in the database:

```sql
select created_at, rating, message from feedback order by created_at desc;
```

## Condition hubs
Condition hubs are private to users who chose the condition; the server only validates records and does not decide who sees a hub. Rules live in `RecordRules.java` and `ConditionHubRules.java`.

- **Hub keys:** `pcos`, `liver` (unchanged) plus `thyroid`, `diabetes`, `anaemia`, `bp`, `migraine`. `health_note.hub` accepts these seven keys. `appointment.hub` accepts them plus `general`.
- **`wellness_log` hub field:** `data.hub` is optional. A check-in with no hub, or with `pcos` or `liver`, is validated exactly as before. A check-in for a new hub may only hold `hub, energy, sleepHours, sleepQuality, exerciseMin, steps, mood, nutrition, notes, acne, hairFall, skin, bloating, symptoms` and the reading fields below. Any other field is a 400.
- **Per-hub symptom ids:** `symptoms` is a list of at most 20 distinct ids from the hub's fixed set.
  - `thyroid`: fatigue, cold_sensitivity, heat_sensitivity, hair_thinning, dry_skin, weight_change, palpitations, constipation, brain_fog, low_mood
  - `diabetes`: thirst, frequent_urination, fatigue, blurred_vision, hunger, numbness_tingling, slow_healing, dizziness
  - `anaemia`: fatigue, dizziness, pale_skin, shortness_of_breath, cold_hands_feet, headache, brittle_nails, fast_heartbeat
  - `bp`: headache, dizziness, blurred_vision, chest_discomfort, shortness_of_breath, nosebleed, fatigue, palpitations
  - `migraine`: aura, nausea, light_sensitivity, sound_sensitivity, neck_tension, dizziness, fatigue, visual_disturbance
- **Reading ranges (hand-entered, stored as entered, never interpreted):** `glucose_mg_dl` 20-600, `systolic` 60-260 (whole), `diastolic` 30-160 (whole), `headache_level` 0-10 (whole). They are range-checked wherever present on a new-hub check-in.
- Tests: `ConditionHubRulesTest`.
## Profile sex field
The profile accepts an optional `sex` with one of `female`, `male`, `other` or `prefer_not`; any other value is a 400 naming `sex`, and `null` clears it. The server only stores and validates it. The app hides the Period Tracker, cycle cards and PCOS only for `male`; existing users with no value keep everything, and no data is ever deleted. Rules live in `ProfileRules.java`. Tests: `ProfileSexRulesTest`.

## Web Push reminders

The app uploads its next 7 days of reminder instants and the server sends each due one as an encrypted Web Push (RFC 8291, VAPID RFC 8292, JDK crypto only). Endpoints (authenticated): `GET /api/push/key`, `POST`/`DELETE /api/push/subscription`, `PUT /api/push/schedule` (max 500 items, fire time between now - 5 min and now + 8 days). The payload is only `{ type, route, tag }`; the device shows fixed generic text. VAPID keys come from `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`, or are generated once and stored in `app_secret`.

## Partner sharing

/api/partner (authenticated): GET status, POST /invite, POST /accept {code} (10 failed tries per hour), DELETE unlink, PUT /share {mood, moodNotes, cycle, water, steps, tasks}, GET /view?from&to (at most 31 days, only shared categories; cycle without symptoms or notes), POST|PATCH|DELETE /tasks (only when the owner shares tasks; edits limited to tasks with data.addedBy = partner), and GET|POST /messages, POST /messages/read (120 per hour). Tables: partner_invite, partner_link, partner_share, partner_message. Unlink and account deletion remove all of them for the user. Message text is never logged and never sent in push payloads (	ype: partner, 
oute: /life/partner).

Message attachments use the encrypted Files storage with purpose `partner` (images jpeg/png/webp and the recording audio types, 5 MB each, counted against the sender's quota). `POST /api/partner/messages` takes `{ text?, attachmentId?, durationSec? }`; `GET /api/partner/files/{id}` returns a file only to the two partners of the current link. `PUT /api/partner/theme {theme}` sets the caller's own background theme. Unlink and account deletion also remove the message files.

Partner password: `/api/partner/lock` (`GET` status, `POST` set, `/unlock`, `/change`, `/reset` with the account password which deletes the link's messages and files, `/lock`). All other `/api/partner/**` endpoints need header `X-Partner-Unlock` (15-minute token, stored hashed) and return 423 `partner_locked` without it. Five failed attempts in 15 minutes give 429.
