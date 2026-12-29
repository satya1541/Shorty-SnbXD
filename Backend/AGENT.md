# Shorty Releases Backend — `AGENT.md`

Minimal, **zero-database** APK release & download service for **`https://api.sevennova.in`**.
- **Storage:** Single atomic JSON file (`data/releases.json`) for metadata + download counts.
- **APK Files:** Stored strictly inside `api/releases/` in S3 bucket `blog-post1541` (zero VPS disk/bandwidth load).
- **No MySQL:** All 13 previous tables from `Shorty` were dropped on `2026-12-29`.
- **No mobile app changes:** Excluded from root git & EAS via `/Backend` in `.gitignore` and `.easignore`.

---

## Environment Variables (`.env`)
| Variable | Default | Required | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `production` | No | `development` / `production` / `test` |
| `HOST` | `127.0.0.1` | No | Loopback behind Nginx |
| `PORT` | `4100` | No | Proxied by Nginx |
| `PUBLIC_BASE_URL` | `https://api.sevennova.in` | No | Used to build `downloadUrl` |
| `ADMIN_API_KEY` | — | Yes | Min 16 chars (`openssl rand -hex 32`) |
| `DATA_FILE` | `./data/releases.json` | No | Atomic JSON file store (gitignored) |
| `S3_ENABLED` | `false` | No | Set `true` to enable APK upload/download URLs |
| `S3_BUCKET` | — | If S3 on | Bucket name |
| `S3_REGION` | `ap-south-2` | No | AWS/S3 region |
| `S3_ENDPOINT` | — | No | Optional custom S3 endpoint |
| `S3_ACCESS_KEY_ID` | — | If S3 on | Access key |
| `S3_SECRET_ACCESS_KEY` | — | If S3 on | Secret key |
| `S3_PUBLIC_BASE_URL` | — | No | Optional public CDN URL (else presigned GET) |
| `S3_FORCE_PATH_STYLE` | `false` | No | Path-style addressing toggle |
| `S3_RELEASES_PREFIX` | `api/releases` | No | Enforced strictly under `api/` |

---

## API Endpoints

### Public
1. **`GET /ping`** → `204 No Content`
2. **`GET /health`** → `{ ok, service: "shorty-releases", storage: "json+s3", s3Enabled, s3Prefix, releasesCount, totalDownloads, uptimeSec, memoryMb, timestamp }`
3. **`GET /v1/releases/latest?channel=stable|preview`** → Latest release JSON + `downloadUrl` (`ETag` / `304`, `max-age=60`, `404` if none).
4. **`GET /v1/releases?channel=stable|preview&limit=20`** → `{ total, items }` ordered by `versionCode` desc, then `publishedAt` desc (`ETag` / `304`, `max-age=60`).
5. **`GET /v1/releases/latest/download?channel=stable|preview`** → Increments `downloads` counter in `data/releases.json` and returns **`302` redirect** to S3 APK URL (`Cache-Control: no-store`).
6. **`GET /v1/releases/:version/download?channel=stable|preview`** → Increments `downloads` counter and returns **`302` redirect** to S3 APK URL (`Cache-Control: no-store`).

### Admin (`x-admin-key` header)
7. **`POST /v1/admin/releases/upload-url`**
   - Body: `{ "version": "0.1.6", "channel": "stable", "fileName": "shorty-0.1.6.apk", "sizeBytes": 62000000 }`
   - Returns presigned S3 `PUT` URL (`15 min` expiry, max `300 MB`, strictly under `api/releases/`).
8. **`POST /v1/admin/releases`**
   - Body: `{ "version": "0.1.6", "versionCode": 7, "channel": "stable", "minVersion": "0.1.5", "forceUpdate": false, "title": "Shorty 0.1.6", "notes": "- Bug fixes", "s3Key": "api/releases/stable/0.1.6/shorty-0.1.6.apk", "sizeBytes": 62000000, "sha256": "<optional 64-hex>" }`
   - Saves/updates release record atomically in `data/releases.json` (preserves existing `downloads` count on update).
9. **`DELETE /v1/admin/releases/:version?channel=stable&deleteFile=true`**
   - Removes release record from `data/releases.json` and optionally deletes the `.apk` object from S3.

---

## Publish a New APK (2-Step Flow)
```bash
# 1. Get presigned upload URL
curl -s -X POST https://api.sevennova.in/v1/admin/releases/upload-url \
  -H "x-admin-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"version":"0.1.6","channel":"stable","fileName":"shorty-0.1.6.apk"}' | jq .

# 2. Upload APK directly to S3 (zero load on VPS)
curl -X PUT "$UPLOAD_URL" \
  -H "Content-Type: application/vnd.android.package-archive" \
  --upload-file ./shorty-0.1.6.apk

# 3. Publish release metadata
curl -s -X POST https://api.sevennova.in/v1/admin/releases \
  -H "x-admin-key: $ADMIN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"version":"0.1.6","versionCode":7,"channel":"stable","notes":"Release notes","s3Key":"api/releases/stable/0.1.6/shorty-0.1.6.apk"}' | jq .
```

---

## Files
- `src/index.ts` — Hono app & all routes
- `src/env.ts` — Zod env validation (no `DB_*` vars)
- `src/store.ts` — Atomic serialized JSON file store (`data/releases.json`)
- `src/s3.ts` — S3 presigned upload/download/delete helper (locked to `api/`)
- `src/middleware/adminAuth.ts` — Timing-safe `x-admin-key` check
- `src/middleware/rateLimit.ts` — In-memory per-IP rate limiter
- `ecosystem.config.cjs` — PM2 config (`shorty-api`)
- `deploy/nginx-api.sevennova.in.conf` — Nginx reverse proxy config

---

## Changelog
- **2026-12-29 (Rebuilt as Zero-DB APK Release Server):** Removed all Phases 1–7 music/cache/lyrics/canvas/Saavn/FLAC/match/discovery/share/flag routes, removed `mysql2`, dropped all 13 old tables from MySQL `Shorty`, and rebuilt `Backend/` around a single atomic JSON file (`data/releases.json`) + S3 APK storage (`api/releases/`) with version check, release history, download counter, `302` S3 redirects, and `x-admin-key` publish/upload APIs.
