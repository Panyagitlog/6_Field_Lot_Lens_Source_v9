# LectureFlow – Setup and Google OAuth configuration

## Requirements

| Item | Needed for | Notes |
|---|---|---|
| Windows 10/11, 6 Field Lot Lens 8.2.2+ | everything | LectureFlow is part of the application; no separate install. |
| Permission **lectureflow** | access | On by default for Head Office. Administrators change it in Settings → Policy. |
| Google account allowed into the meetings | joining | Signed in once inside LectureFlow (Live Studio → Open meeting browser). |
| FFmpeg (optional, recommended) | size-limited final file, video conversion, FFprobe checks | `winget install Gyan.FFmpeg`, or choose its folder in LectureFlow → Settings. Detected automatically from PATH. Intel Quick Sync (UHD 620) is used when available. |
| Google Cloud OAuth client (optional) | official attendance | See below. Without it attendance is *Observed* only. |

Data: per employee in `%APPDATA%\6 Field Lot Lens\workspace\lectureflow\<id>\` – `lectureflow.db` (SQLite, metadata
only), daily backups in `backup\`, `google.bin` (OAuth tokens sealed with Windows credential protection), `staging\`
(sessions recorded locally before copying to a network folder). Recordings and screenshots are never stored in the
database.

## Google OAuth client for the Meet REST API (IT administrator)

LectureFlow reads conference records and participant sessions with the scope
`https://www.googleapis.com/auth/meetings.space.readonly` (read-only). Nothing secret ships with the application: each
organisation creates its own client.

1. Google Cloud Console → create or choose a project for DMCFS.
2. **APIs & Services → Library** → enable **Google Meet REST API**.
3. **OAuth consent screen**: user type *Internal* (Workspace) or *External* with test users; add the scope above.
4. **Credentials → Create credentials → OAuth client ID → Application type: Desktop app**. Copy the client ID and
   client secret (Google treats a Desktop client secret as non-confidential).
5. In LectureFlow → Settings → *Google account for attendance*: paste both, **Save client**, then **Connect Google
   account**. The system browser opens Google's consent page; after approval the browser shows *LectureFlow is
   connected*. The flow uses a loopback address and PKCE.
6. **Test API** with a meeting link. The connected account must be able to see the meeting's records (normally the
   host or an organiser in the same Workspace).

Notes: attendance appears in Google a few minutes after a meeting ends; LectureFlow marks the session *Attendance
pending* and retries (10, 20, 40… minutes, up to 8 times). Revoking access in the Google account turns the status into
*expired*; connect again. Disconnect revokes the token at Google and deletes it locally.

The API connection does **not** sign in the meeting browser and cannot present, play or click anything in Meet. Those
are done in the embedded browser by LectureFlow.

## Optional Windows integration

- **Start with Windows** (LectureFlow → Settings): opens the application at sign-in, so scheduled lectures can start.
- **Keep the computer awake** when a lecture is due within 24 hours (off by default). During a lecture the computer is
  always kept from sleeping. LectureFlow never changes Windows power settings and cannot start a computer that is off.

## Developer notes

- Main process: `electron/workspace/lectureflow.cjs` (operations, scheduler), `lf-run.cjs` (state machine), `lf-meet.cjs`
  (embedded Meet), `lf-media.cjs` (presentation, recorder, checks, FFmpeg), `lf-db.cjs`, `lf-time.cjs`,
  `lf-attendance.cjs`, `lf-quality.cjs`, `lf-reports.cjs`, `lf-google.cjs`.
- Renderer: `src/workspace/LectureFlow.jsx`, `src/workspace/lectureflow/*`.
- Tests: `node --test tests/lectureflow/*.test.cjs`; Electron media proof `npx electron tests/desktop/lectureflow-media.cjs`;
  UI `npx electron tests/desktop/workspace.cjs --part 15` (after `npm run build`).
