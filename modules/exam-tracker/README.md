# DMCFS Exam Tracker

Windows desktop app that reads students' "Exam Submitted!" screenshots and marks who has finished the exam.
Developed by Pranav Phalke, DMCFS.

## Run from source (Node 22 or later)

    npm install
    npm start        # build the screens and open the app
    npm test         # matching and parsing tests
    npm run dist     # make the Windows installer in release/

## How a screenshot gets its remark

| Remark | Rule |
|---|---|
| Exam Done | "Exam Submitted" is visible, the date is the exam date, and name + subject fit exactly one listed student |
| Duplicate Entry | Same image again, or same student with the same submission time |
| Need Review | Anything unclear: unreadable, other date, other subject, near-identical names, or a second submission time |
| Not in Exam List | Exact name found in the student database but not in this list |
| Not Received | Listed student with no screenshot |

A misread name is only suggested, never marked done automatically. When two listed students share a name, the
sender's phone number from a WhatsApp "Export chat" ZIP decides, if it is available.

## Live screen

WhatsApp Web beside a dashboard: totals, latest screenshot, one desk per student, submissions by time and companies
with most students remaining. Search covers the exam list, the text read from screenshots and the student database.
Click a student to see every database record (marks, grade, result, batch), their screenshots and remark.

## Follow up, insights and safety

- Follow up: reminder text by company (English, Hindi, Marathi) to paste yourself, call list, marks by hand with a reason.
- Insights: exams and companies compared, and students who missed more than one exam.
- Team: `Save file for a teammate` writes one exam to a `.dmcfsexam` file. Opening it adds or combines; the newest mark wins.
- Backup: one dated database copy a day plus screenshots, newest 14 kept. Restore keeps the replaced data as `before-restore-*.db`.
- Those files contain student names and phone numbers. Keep them private.

## Reading speed

Each screenshot is read by a fast model on several processor cores. If a detail is missing, or the name is not exactly a known
student, a stronger model reads it again. `core/lang` holds the fast model (Apache License 2.0).

## Layout

- `core/` importer, OCR, parser, matcher, report, database (no Electron code)
- `electron/` main process and the narrow bridge to the screens
- `src/` React screens

Data stays in the app's data folder (shown in About). Passwords and Aadhaar numbers are never imported.
WhatsApp Web runs inside the window for a person to use. The app reads only the name of the open chat, and takes only
images that person downloads from a selected group. It never clicks, scrolls, sends or collects messages.
