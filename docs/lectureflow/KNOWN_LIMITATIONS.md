# LectureFlow – Known limitations

Status words: **Verified** (tested on the development laptop), **Awaiting test** (needs a real meeting and a person),
**Platform limit** (set by Google, Windows or the hardware), **Needs configuration**.

1. **Google sign-in inside the application – Awaiting test.** Google may refuse sign-in in embedded browsers with
   *"This browser or app may not be secure"*. LectureFlow keeps the honest browser identity (Chromium 140 with the
   Electron name) as required, and detects this page (state *unsupported*). If it happens, a decision is needed:
   (a) an explicitly approved compatibility setting that identifies the meeting browser as the Chromium it is, without
   the application name (the method the existing WhatsApp Scheduler already uses), or (b) an approved external-browser
   mode, in which presenting the lecture window becomes a manual step in Chrome. Neither is switched on by itself.
2. **Meeting access – Platform limit.** A meeting that admits only invited or organisation accounts refuses a signed-out
   browser (*"You can't join this video call"*, confirmed with `meet.google.com/phd-anks-xkm`). LectureFlow reports this
   and stops; it never bypasses it.
3. **Presenting – Verified mechanism, Awaiting real-meeting test.** When a page asks to present, LectureFlow answers with
   the lecture window, picture and sound (tested: 1920×1080 at about 27 fps, audible sound). Whether Google Meet's
   *Present now* flow in this Chromium reaches that request, and what remote participants receive, can only be
   confirmed with a second device. The host may also restrict presenting.
4. **Participant-side reception – Platform limit.** LectureFlow can confirm that Meet reports *You are presenting* and
   that the video plays and its sound is captured. It cannot continuously verify what each participant receives.
5. **Recording resolution.** The recording captures the meeting view at its size in the window (for example 1228×682
   when hidden, larger in full screen); the final encode scales to the chosen resolution. Google Meet sends
   presentations at 1080p at most, so 4K files mostly contain enlarged pixels. 1080p is recommended for 500 MB/hour.
6. **Final encode time.** The size-limited file is made after the lecture. With Intel Quick Sync on the UHD 620 an
   8-second 1080p clip took about 4 s and 4K about 12 s (startup included); a 1-hour 4K lecture may take well over
   an hour. Without FFmpeg the live recording is capped at the size limit instead (softer picture).
7. **Attendance – Needs configuration.** Verified attendance needs the Google Meet REST API (OAuth client, an account
   that can read the meeting records). Google publishes records minutes after the meeting. Without it, only *Observed*
   names from the People panel are recorded; they can miss short visits and do not identify people with equal names.
   Meet's API does not give e-mail addresses, so roster matching by e-mail needs observed or imported data.
8. **Google Meet page changes – Platform limit.** Joining, presenting and leaving read the page by visible text and
   labels. When Google changes Meet, a step may fail; LectureFlow then reports it instead of guessing.
9. **Computer state – Platform limit.** Lectures run only while the computer is on, the application is open and the
   employee is signed in. Sleep or a closed application make a lecture *Missed* (or *Partially completed* when it was
   running); LectureFlow never wakes a computer or changes power settings.
10. **One lecture at a time.** Overlapping schedules are warned about; the later lecture is marked missed.
11. **Graphics driver.** On the UHD 620, destroying a window that drew media broke later pages. LectureFlow therefore
    always closes its windows normally (fixed and tested).
12. **Unrelated existing items found during regression testing** (not caused by LectureFlow): Letter Studio bulk WILP
    test (`tests/suite/processing.test.cjs:239`) and its desktop smoke step, and the C++ workbook test
    (`tests/accelerate/excel.test.mjs:93`) fail on this computer. Before this work 32 of 66 dependencies were missing,
    so these suites could not run at all earlier.
