# Bloomly release runbook

Backend: Spring Boot 3.5.6, artifact `bloomly-backend-1.0.0.jar`. Frontend: Vite build in `frontend/dist`.
Local development uses backend port 8090 (default) and Vite port 5173. The smoke script uses 8091 and 5173.

## 1. Environment variables

The `prod` profile has no secret defaults. If `JWT_SECRET`, `FILES_KEY` or `DB_PASSWORD` is missing, startup fails on the unresolved placeholder. `ProdSecretsGuard` also refuses to start with a development secret and names the offending variable without printing its value.

| Variable | Required in prod | Default (non-prod) | Notes |
|---|---|---|---|
| `JWT_SECRET` | Yes | dev value | At least 32 bytes (UTF-8). The dev value is rejected. Changing it signs every user out. |
| `FILES_KEY` | Yes | dev value | Base64 text that decodes to exactly 32 bytes (AES-256). The dev value is rejected. Changing it makes every stored file unreadable. |
| `DB_PASSWORD` | Yes | `bloomly` | PostgreSQL password. |
| `DB_URL` | No | `jdbc:postgresql://localhost:5432/bloomly` | JDBC URL. |
| `DB_USER` | No | `bloomly` | PostgreSQL user. |
| `PORT` | No | `8090` | Backend HTTP port. |
| `CORS_ORIGINS` | No, but set it | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated list. Set it to your HTTPS frontend origin. |
| `AI_PROVIDER` | No | `none` | `none`, `openai` or `gemini`. |
| `AI_API_KEY` | Only if AI is on | empty | Server-side only. Never sent to the browser. |
| `AI_MODEL` | No | empty | Blank uses the provider default. For Gemini this is an ordered, comma-separated list (default `gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite`); the next model is tried on 404, 429, 500, 503, a timeout or an empty reply, and the chain stays under 25 s. |
| `AI_BASE_URL` | No | empty | Optional override. |
| `AI_TRANSCRIBE_MODEL` | No | empty | Blank uses the provider default. |
| `R2_ENDPOINT` | No | empty | Cloudflare R2 S3 endpoint, `https://<accountid>.r2.cloudflarestorage.com`. File bytes go to R2 only when `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` are all set. Otherwise they stay in the database. |
| `R2_BUCKET` | No | empty | R2 bucket name. |
| `R2_ACCESS_KEY_ID` | No | empty | R2 API token access key id. Server-side only, never logged. |
| `R2_SECRET_ACCESS_KEY` | No | empty | R2 API token secret. Server-side only, never logged. |
| `R2_REGION` | No | `auto` | Signing region. Keep `auto` for R2. |
| `SPRING_PROFILES_ACTIVE` | Yes | none | Set to `prod`. |

Back up `JWT_SECRET` and `FILES_KEY` in a secrets manager. Do not commit them or put them in logs.

## 2. Generate secrets

`FILES_KEY` must be base64 of exactly 32 random bytes. `JWT_SECRET` must be at least 32 bytes. A base64 string of 32 random bytes (44 characters) meets that.

PowerShell:

```powershell
$b = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($b)
$env:FILES_KEY = [Convert]::ToBase64String($b)

$b = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Fill($b)
$env:JWT_SECRET = [Convert]::ToBase64String($b)
```

openssl:

```sh
export FILES_KEY="$(openssl rand -base64 32)"
export JWT_SECRET="$(openssl rand -base64 48)"
```

Set `DB_PASSWORD` from your secrets manager the same way. Generate `FILES_KEY` once and keep it. Do not regenerate it on upgrade.

## 3. Build

Backend:

```powershell
cd bloomly\backend
mvn -DskipTests package
```

Output: `target\bloomly-backend-1.0.0.jar`.

Frontend:

```powershell
cd bloomly\frontend
node node_modules\vite\bin\vite.js build
```

Output: `dist\`. Serve it over HTTPS.

## 4. Run with the prod profile

```powershell
$env:SPRING_PROFILES_ACTIVE = "prod"
java -jar target\bloomly-backend-1.0.0.jar
```

Or pass it as an argument: `java -jar target\bloomly-backend-1.0.0.jar --spring.profiles.active=prod`.

Set `DB_URL`, `DB_USER`, `DB_PASSWORD`, `PORT` and `CORS_ORIGINS` for your environment. The schema is updated on start (`ddl-auto: update`), so take a backup first.

## 5. HTTPS requirement

The service worker registers only in a production build on a secure origin. Browser notifications through the service worker also need a secure context. Serve the frontend over HTTPS (`localhost` counts as secure for testing). On plain HTTP the app still works, but there is no offline shell or install support, and reminders do not register. Put `CORS_ORIGINS` on the exact HTTPS origin.

## 6. Database backup before upgrade

```sh
pg_dump -h localhost -U bloomly -Fc -f bloomly-$(date +%Y%m%d-%H%M).dump bloomly
```

PowerShell:

```powershell
pg_dump -h localhost -U bloomly -Fc -f ("bloomly-{0}.dump" -f (Get-Date -Format yyyyMMdd-HHmm)) bloomly
```

Uploaded files are stored encrypted with `FILES_KEY`. Back up the file store together with the database, and keep the matching `FILES_KEY`.

With the four `R2_*` variables set, new files are encrypted and then uploaded to the R2 bucket (object key `files/<userId>/<attachmentId>`); the database keeps only metadata. A background job (every 2 minutes, 20 rows per pass, `bloomly.files.migrate=false` turns it off) moves older files that are still in the database to R2. On the first start after this release the backend runs `ALTER TABLE attachment ALTER COLUMN data DROP NOT NULL` once on PostgreSQL (harmless to repeat) so R2 rows can have no bytes in the table. Back up the R2 bucket together with the database. If R2 is switched off again, files already moved to R2 answer 503 `storage_unavailable` until R2 is configured again.

To restore: `pg_restore -h localhost -U bloomly -d bloomly --clean --if-exists <dump file>`.

## 7. Smoke test

Run `scripts/phase10-smoke.ps1` after building. It uses backend port 8091 and Vite port 5173, so it does not collide with the default 8090 backend. Do not point it at any other service.

```powershell
pwsh scripts\phase10-smoke.ps1
```

## 8. Rollback

1. Stop the new backend and stop serving the new `dist\`.
2. Restore the previous `bloomly-backend-<version>.jar` and the previous `dist\` build.
3. If the new release changed the schema or data and the old release cannot run on it, restore the pre-upgrade dump (section 6) into the database.
4. Start the old jar with the same `SPRING_PROFILES_ACTIVE=prod`, `JWT_SECRET` and `FILES_KEY`. A different `FILES_KEY` makes stored files unreadable. A different `JWT_SECRET` signs everyone out.
5. Run the smoke test again.

After a frontend rollback, users may still hold the newer cached service worker. It updates on their next visit.

## 9. User-facing behavior to know

- Reminders arrive as phone notifications even when Bloomly is closed (Web Push), as long as the app was opened in the last 7 days. iPhone needs iOS 16.4+ and the app added to the Home Screen. Where push is not supported, reminders appear only while Bloomly is open. The push text is the same generic copy and carries no personal details.
- Notification text hides personal details. It does not include names, medicines, doses or values.
- The offline queue is stored unencrypted on the device until it is synced. Anyone with access to the device profile can read it.
