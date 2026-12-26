# LectureFlow – User guide

LectureFlow runs a scheduled Google Meet lecture from a recorded video. At the lecture time it joins the meeting inside
6 Field Lot Lens, presents the video with its sound, records the meeting, takes screenshots, collects attendance and
writes the reports. Open it from **Applications → LectureFlow**.

## Before the first lecture (once per computer)

1. **Sign in the meeting browser.** LectureFlow → **Live Studio** → **Open meeting browser**. Sign in to the Google
   account that hosts the lectures (or one the host invites). The sign-in stays on this computer, in the LectureFlow
   browser only. Without it, Google Meet shows *"You can't join this video call"* and the lecture fails with that reason.
2. **Optional – official attendance.** LectureFlow → **Settings → Google account for attendance**. Your IT team gives you
   an OAuth client ID (see `SETUP_AND_GOOGLE_OAUTH.md`). Without it, LectureFlow records only who it could see in the
   meeting, marked *Observed*.
3. **Check the computer.** LectureFlow → **System Diagnostics** → **Run all tests**. Anything marked *Failed* or
   *Manual action* shows what to do.

## Create a lecture

**Lecture Setups → New lecture setup.** The form has ten sections (A–J). Required: name, Google Meet link, at least one
video, output folder and a valid schedule. Problems are listed at the top until they are fixed.

| Section | What to set |
|---|---|
| A Lecture information | Name, trainer, course, company (shown in the reports). |
| B Google Meet | The meeting link (`https://meet.google.com/abc-defg-hij`). *Host* lets LectureFlow present, admit and end. Microphone and camera stay off: the lecture sound reaches participants through presenting. |
| C Lecture video | Drop or select MP4, MKV, MOV, WebM, M4V (AVI after conversion). Several files play one after another. *Compatibility* must say **Plays**; otherwise use the convert button (needs FFmpeg). |
| D Output | Output folder (local, mapped NAS or `\\server\share`). For network folders tick *Record on this computer first*. |
| E Schedule | One-time, recurring (weekdays) or custom dates; excluded dates/holidays; time zone (default Asia/Kolkata); preparation time (default 5 minutes – LectureFlow joins this early, the video starts on time). The preview lists the coming lectures and warns about overlaps. |
| F Recording | Default **1080p, under 500 MB per hour**. 4K (2160p) is available; Google Meet itself sends presentations at 1080p at most, so 1080p gives the sharpest real picture for this size. |
| G Screenshots | Default every 2 minutes, plus start, end and after reconnection. |
| H Attendance | Threshold (default 75 %), late and early limits, and the expected student list (Excel). |
| I Completion | What happens when the video ends early, closing slide, leave or end the meeting, reports. |
| J Failure recovery | Retries, retry interval, late start rule. |

Buttons: **Test setup** (readiness checklist), **Save setup**, **Save and schedule**, **Run now**.

## During a lecture

- The red **LIVE / REC** button in the main bar opens **Live Studio** from anywhere. Switching to another application
  does not stop the meeting, recording or screenshots.
- A **presentation window** shows the lecture. You may move it behind other windows; do not close or minimise it.
- Live Studio shows the meeting, participants, recording time and size, the next screenshot and every event.
- Shortcuts: **Alt+S** screenshot, **Alt+P** pause/resume, **Alt+F** full screen, **Esc** leaves full screen.
- **Restart presentation**, **Pause** and **Resume** become available once LectureFlow has joined the meeting and the
  video plays. **Stop** ends the lecture normally (reports are generated). **Emergency stop** ends at once; evidence is kept.
- Closing the application asks first: *Keep running* moves it to the notification area next to the clock.

LectureFlow stops and tells you when a person is needed: Google sign-in, waiting for the host to admit the account, or
presenting not allowed. It never bypasses these.

## After a lecture

A window shows the verified result:

- **LECTURE COMPLETED SUCCESSFULLY** – presenting confirmed, video played, recording valid, screenshots and reports present.
- **LECTURE COMPLETED — ATTENDANCE PENDING** – Google has not published attendance yet; LectureFlow retries for several hours and updates the reports.
- **LECTURE PARTIALLY COMPLETED** / **LECTURE FAILED** – with the exact reason.

Output folder: `LectureFlow\<Lecture name>\<date>\<session>\` with `Recording`, `Screenshots`, `Reports`
(Excel, PDF, HTML, screenshot index), `Logs`, `Session_Metadata.json` and `Evidence_Manifest.json` (SHA-256 of every file).

Use **Lecture History**, **Attendance Intelligence**, **Recordings**, **Screenshot Evidence** and **Reports** to review,
play, export, regenerate reports or retry attendance. Retrying never repeats a lecture.

## End-to-end acceptance test (needs a person and a second device)

Meeting used for testing: `https://meet.google.com/phd-anks-xkm`.

1. Open the meeting browser and sign in with the host account (or an invited account). Confirm Live Studio shows the
   Meet pre-join page, not *"You can't join this video call"*. If Google says *"This browser or app may not be secure"*,
   stop and see `KNOWN_LIMITATIONS.md` (item 1).
2. Create **WILP Automated Training Demo**: the meeting link above, a sample lecture video with sound, a 10-minute
   one-time schedule starting 7 minutes from now, screenshots every 2 minutes, recording on, a test output folder.
   **Save and schedule**.
3. Join the same meeting from a **second device** (phone or laptop) with another account, and admit it if asked.
4. At the start time check on the second device: the lecture video is **visible** and **audible**.
5. Switch to another application in 6 Field Lot Lens for a minute; the second device must keep receiving.
6. After 10 minutes check the completion window, play the recording (picture and sound), open the PDF/Excel/HTML
   reports, and count the screenshots (start, every 2 minutes, end).
7. Write the results in `RELEASE_NOTES_AND_TEST_RESULTS.md` under *Real meeting test*.
