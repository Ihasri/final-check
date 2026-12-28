# Final Check

Final Check verifies finished client videos against each client's saved editing delivery rules before handoff.

I built this from a problem I hit as a video editor working with clients: every client has different rules (subtitle color, audio levels, target length, logo placement), and missing one before delivery causes rework.

## What It Does

- **Clients (`Clients` tab):** Create, list, edit, and delete clients with their `delivery_rules` (stored in MySQL).
- **Audio checks (deterministic, FFmpeg + `ffprobe`):**
  - Missing audio stream (`ffprobe`)
  - Silence strictly longer than `2` seconds (`silencedetect=noise=-45dB:d=2`)
  - Peak clipping risk (`max_volume >= -0.5 dB`) and overly quiet audio (`mean_volume <= -35 dB`) via `volumedetect`
- **Visual + metadata checks (FFmpeg frames + Gemini Vision):**
  - Samples 1 JPEG frame every 2 seconds (capped at `MAX_FRAMES = 12`, resized to max `720px` wide)
  - Sends all sampled frames + exact `ffprobe` metadata (`durationSec`, `width x height`, `fps`) + only that client's `delivery_rules` in one batched REST call (`fetch`) to Gemini using `x-goog-api-key`
  - Checks client delivery rules, English spelling errors, cut-off/clipped text, and duration/resolution rules
  - Validates Gemini's JSON response strictly before saving; if Gemini fails (HTTP 429, timeout, missing key, bad JSON), audio issues are still saved with `status = "partial"` and the failure reason
- **Reports & history (`Check Video` tab):** Saves check runs and `check_issues` in a MySQL transaction; deletes uploaded videos and extracted frames in `finally` blocks.

## What This Project Does NOT Have

- No RAG / vector database
- No multi-step autonomous agent
- No authentication / multi-user accounts
- No Docker setup

## Stack

- **`web/`:** React 19 (via Vite), TypeScript, plain CSS (`http://localhost:5173`)
- **`api/`:** NestJS 12, TypeScript, `mysql2/promise` (raw parameterized SQL, no ORM), `multer`, `ffmpeg-static`, `ffprobe-static`, Gemini REST API via Node 24 `fetch`, Node 24 `node:test` (`http://localhost:4000`)
- **Database:** MySQL 8.0 (`clients`, `checks`, `check_issues`)

## Architecture

```text
React (web/, :5173)
  -> NestJS API (api/, :4000)
       -> MySQL 8.0 (clients, checks, check_issues)
       -> Temp video in api/uploads/ (deleted in finally)
            -> ffprobe + FFmpeg (audio checks + metadata)
            -> FFmpeg frame extraction (every 2s, max 12, 720px wide; deleted in finally)
            -> Gemini generateContent API (single batched JSON check)
```

## Real Bug Caught & Fixed During Testing

- **Test video:** `jokhy_Watermark.mov` (real DaVinci Resolve export, `12.30s`, `1080x1920`, `30 fps`, `20.25 MB`)
- **Rule:** `"1080p, there is word i top center \"watermark\", video length 15 seconds"`
- **Before fix:** Returned `pass` — completely missed that the video was `12.30s` instead of `15s`.
- **Root cause:** `ffprobe` read `durationSec = 12.30`, but it was never passed to Gemini (and frames were resized to `720px` wide, hiding true resolution). Gemini silently returned `{"issues": []}`.
- **Fix:** Extended the existing `ffprobe` call in `api/src/checks/audio-check.ts` to read `width`, `height`, and `fps`; passed all metadata into `api/src/checks/visual-check.ts`'s prompt with instructions never to silently pass unverifiable rules; allowed metadata issue timestamps up to exact `durationSec`.
- **After fix:** Correctly flagged `error` at `12.3s`: *"Video duration is 12.30 seconds instead of the required 15 seconds."*
- **Better long-term fix:** Check numeric rules (duration, resolution, fps) with deterministic code rather than an LLM.

## Evaluation Results

Raw output is saved in `api/eval-results.json` (`npm run eval` inside `api/`).

**Important disclaimer:** All 9 clips in `api/eval.mjs` are **synthetic 5-second FFmpeg-generated clips** on plain black backgrounds (`gemini-3.5-flash-lite`). Synthetic clips are much cleaner than real multi-scene client edits with B-roll, motion graphics, or Telugu text — do **not** treat this as real-world accuracy.

| Clip | Expected | Outcome | Audio | Visual | Latency | Detail |
| :--- | :--- | :--- | ---: | ---: | ---: | :--- |
| `clean_pass` | 0 issues | `pass_ok` | 0 | 0 | 6562 ms | none |
| `silence_gap` | silence >2s at ~1s | `caught` | 1 | 0 | 1530 ms | Silence lasted 3.00s (from 1.00s to 4.00s). |
| `no_audio` | missing audio stream | `caught` | 1 | 0 | 954 ms | No audio stream was found by ffprobe. |
| `clipping_audio` | max_volume >= -0.5 dB | `caught` | 1 | 0 | 5345 ms | Measured max_volume is 0.0 dB (threshold: >= -0.5 dB). |
| `yellow_subtitle` | wrong subtitle color | `caught` | 0 | 3 | 6150 ms | The subtitles are yellow instead of white. |
| `spelling_typo` | spelling error | `caught` | 0 | 3 | 7380 ms | `'Subcribe'` and `'vedios'` misspelled. |
| `cutoff_text` | clipped text | `caught` | 0 | 3 | 3050 ms | Subtitle clipped off the right edge. |
| `duration_mismatch` | 5s vs 10s rule | `caught` | 0 | 1 | 2733 ms | Video duration is 5.00s (violates 10s rule). |
| `brief_1s_flash` | blind-spot miss (0.6s-1.4s) | `expected_miss` | 0 | 0 | 1780 ms | Missed because typo only appeared between 0s and 2s samples. |

- Planted mistakes caught (excluding intentional blind spot): **7/7**
- Clean clip: **0 false alarms** (`pass_ok`)
- 1-second flash blind spot: **missed as expected** (`expected_miss`)
- Average latency: **3943 ms** per clip
- Unit tests (`npm test` inside `api/`): **24/24 passing** (`node:test`)

### Model Reliability Observation

During live testing, `gemini-3.8-flash` returned `HTTP 503 UNAVAILABLE` ("high demand") and timed out at 45s. Switching `GEMINI_MODEL` to `gemini-3.5-flash-lite` resolved this and ran end-to-end in ~2–7s per clip.

## Known Limits & Tradeoffs

1. **Upload size cap:** `25 MB` max (`.mp4`/`.mov`). High-bitrate DaVinci Resolve `.mov` exports hit this around ~15s; compressed H.264 `.mp4` fits longer clips.
2. **Visual coverage cap (~22 seconds):** Because `FRAME_INTERVAL_SECONDS = 2` and `MAX_FRAMES = 12`, Gemini only inspects frames `0s` to `22s`. Audio checks and `ffprobe` metadata still cover the full file. Spreading 12 frames evenly across `durationSec` would fix this.
3. **2-second sampling blind spot:** Mistakes appearing briefly between sampled frames (confirmed by `brief_1s_flash`) are missed.
4. **Duplicate visual rows:** A persistent error across 3 frames emits 3 rows (one per frame) instead of one merged time range.
5. **Disk write before DB client check:** `multer` saves the uploaded video to `api/uploads/` before checking whether `clientId` exists (always removed in `finally`).
6. **Limited real-world evaluation:** Tested on only one real DaVinci Resolve export (`jokhy_Watermark.mov`) and 9 synthetic clips. Not tested on Telugu or other non-English text.
7. **Privacy note:** Do not upload confidential client footage when using a free-tier Gemini API key.

## Local Setup

1. **Prerequisites:** Node.js 24+ (uses `process.loadEnvFile` and `node:test`), MySQL 8.0. (`ffmpeg-static` and `ffprobe-static` are installed via npm.)
2. **Database:** Create a database (e.g. `final_check`), select it, and run `api/schema.sql`.
3. **API env:** Copy `api/.env.example` to `api/.env` and fill in `PORT`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `GEMINI_API_KEY`, and `GEMINI_MODEL` (e.g. `gemini-3.5-flash-lite`). Never commit `api/.env`.
4. **Run API:**
   ```powershell
   cd api
   npm install
   npm run build
   npm start
   ```
5. **Run Web (second terminal):**
   ```powershell
   cd web
   npm install
   npm run dev
   ```
   Open `http://localhost:5173`.
6. **Tests & eval (inside `api/`):**
   ```powershell
   npm test
   npm run eval
   ```

## Next Steps I Would Build

1. Spread `MAX_FRAMES = 12` evenly across full video duration instead of capping at `22s`.
2. Replace LLM guessing on numeric rules (`duration`, `resolution`, `fps`) with structured, deterministic checks.
3. Deduplicate repeated per-frame Gemini issues into time ranges (e.g. `0:00-0:04`).
4. Add a small set of real, non-confidential client edits (including Telugu captions) to `eval.mjs`.
