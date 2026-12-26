# LectureFlow – Release notes and test results

## New: LectureFlow – Google Meet Automation Studio

A new application in 6 Field Lot Lens (Applications → LectureFlow), DMCFS Pvt. Ltd., developed by Pranav Phalke.

- Lecture setups (sections A–J) with validation, occurrence preview, conflict warnings, readiness test, roster import.
- Persistent scheduler in the main process (works whichever page is open), one-time / weekday / custom dates, excluded
  dates, time zones, preparation time, duplicate-run locks, missed-lecture handling, sleep/resume and clock-jump checks,
  crash recovery, account re-check before each lecture.
- Embedded Google Meet (WebContentsView, isolated session `persist:lectureflow-google-meet`, sandboxed, navigation and
  permissions limited to Google), page-state detection, join, admission handling (optional), present, leave/end.
- Lecture presentation window with opening slide and recording/prerecorded notice; Meet receives this window and its
  sound when it asks to present.
- Recording (MP4 H.264/AAC, meeting picture with meeting and lecture sound), validation by MP4 header, Chromium playback
  and FFprobe, optional size-limited final encode (default **1080p under 500 MB per hour**, 4K selectable, HEVC/H.264,
  Intel Quick Sync when available).
- Screenshots on a drift-free schedule (default every 2 minutes, start, end, after reconnection), SHA-256 per file.
- Attendance from the Google Meet REST API (OAuth desktop flow, tokens sealed by Windows), observed People panel as a
  supplement, interval merging, late/early/rejoin, roster matching that never trusts names alone.
- Reports: Excel (7 sheets), PDF (summary, screenshot thumbnails, appendix, page numbers), standalone HTML, screenshot
  index, logs, session metadata, evidence manifest. Retry reports and attendance without repeating a lecture.
- Overview dashboard, calendar, Live Studio, history, attendance, recordings (in-app player, compressed copies),
  screenshot gallery, reports, activity logs, settings, diagnostics, completion window, LIVE/REC indicator, tray menu,
  close protection during a lecture.

## Test results (24 Dec 2026, development laptop, Windows 11, Electron 38.8.6 / Chromium 140)

| Suite | Result |
|---|---|
| `node --test tests/lectureflow/*.test.cjs` (scheduling, attendance, quality, SQLite, service, real Excel/PDF/HTML) | **32 / 32 passed** |
| `npx electron tests/desktop/lectureflow-media.cjs` (presentation, capture with sound, recorder, checks, screenshot, Meet page reading) | **19 / 19 passed** |
| `npx electron tests/desktop/workspace.cjs --part 15` (LectureFlow UI in the real app, both themes, contrast) | **9 / 9 passed** |
| FFmpeg final encode on a real recording (hevc_qsv, h264_qsv; FFprobe-checked) | passed, under the per-hour limit |
| Existing: `test:workspace` 146 passed / 1 skipped; `test:core` 51/51; `test:release` 26/26; `test:payroll` 11/11; typecheck passed | no regression |
| Existing: `test:tools` 119/122 (1 Letter Studio failure), `test:cpp` 23/25 (1 failure) | unrelated to LectureFlow, see limitations 12 |
| Desktop smoke `tests/desktop/smoke.cjs` | passes Bulk Mail, Payroll, Split, Sort; stops at Letter Studio (limitation 12) |

Key measured values: presentation received at 1920×1080, ~27 fps, sound RMS 0.32–0.43 (audible); recording 0.29–0.38
Mbit/s against a 1.06 Mbit/s cap for 500 MB/hour.

Defects found and fixed by these tests: Electron reports a present request as "media" (Meet would have been refused);
the recorder permission had the same problem; `incrementCapturerCount` no longer exists in Electron 38; window
`destroy()` breaks the graphics process on the UHD 620; the size limit was not proportional to the lecture length; the
Meet page-reading script did not compile (LectureFlow could not see the meeting state); controls such as *Restart
presentation* were accepted before the meeting was joined.

## Real meeting test

| Date | Meeting | Result |
|---|---|---|
| 24 Dec 2026 | `meet.google.com/phd-anks-xkm`, operator run *Automotive Manufacturing Lecture* | Meeting browser **not signed in**; Google Meet: *"You can't join this video call"*. Run stopped by closing the app; reports generated. Exposed the two last defects above (fixed). |
| 24 Dec 2026 | same, observe-only check (signed out, Join never pressed) | LectureFlow now reads the page correctly: `loading → denied` with Google's message. |
| 24 Dec 2026 | same, observe-only (signed out) | Refusal page replaced: the meeting view now opens Google's sign-in with a return to the meeting (`loading → signin`); a lecture waits for sign-in instead of failing. |
| — | Signed-in host, second device | **Awaiting test** – see the acceptance test in `USER_GUIDE.md`. |
