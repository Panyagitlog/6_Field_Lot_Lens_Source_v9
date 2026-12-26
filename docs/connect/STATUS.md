# DataHub Connect: status, tests and release notes

Package version: 8.2.2, unchanged. Choose the next version when you prepare a release. Nothing has been published.

## Features

"Desktop" means the real Electron application was operated by an automated test on Linux. "Engine" means the engine or its operations were tested. The Windows runtime column is Wine, not a Windows PC.

| Feature | State | Tested | Windows runtime |
|---|---|---|---|
| Channels, groups, members, rights | Complete | Desktop, engine | Yes |
| Text, formatting, mentions, replies, reactions, edit, pin, remove | Complete | Desktop, engine | Engine |
| Waiting, published, received, read | Complete | Desktop, engine | Engine |
| Writing without the NAS, recovery after a crash | Complete | Desktop, engine | Engine |
| Files, folders as ZIP, NAS links, versions, comments, preview | Complete | Desktop, engine | Engine |
| Voice messages | Complete | Playback only. Recording needs a real microphone | No |
| Shared library, gallery, search | Complete | Desktop, engine | Engine |
| Tasks, board, reminders, document review | Complete | Desktop, engine | Engine |
| Announcements with acknowledgement | Complete. No scheduling for later | Desktop, engine | Engine |
| Sharing from DataHub and finished jobs | Complete | Desktop | No |
| Sharing saved files of nine original applications | Complete | Desktop with a prepared result in Payroll Studio. Not tested after a real run of each application | No |
| Activity, removals, observations, reports | Complete | Desktop, engine | Engine |
| Backup to another disk, check and repair | Complete. Started by hand | Desktop, engine | Engine |
| Windows notifications | Complete | Content is tested, not the Windows display | No |
| Shortcuts, light and dark theme, narrow window | Complete | Desktop | No |

## Not included

- One-to-one messages, because a shared folder cannot keep them private.
- Voice calls, video calls and screen sharing.
- NAS processor, memory and disk health, and the audit log of the NAS. They are shown as not available.
- Sharing from Mail Studio, because it saves no files.
- Automatic backups and automatic deletion of old messages.
- Muted conversations, saved items and drafts on a second computer. They stay on the computer where they were made.

## Test results

| Suite | Result |
|---|---|
| Original suites: core, release, tools, payroll, native | 51, 26, 120, 11 and 24 passed. 3 skipped |
| Workspace and Connect | 81 passed |
| Desktop, existing parts 1 to 4 | 37 checks passed |
| Desktop, Connect parts 5 and 6 | 20 checks passed |
| Packaged application on the Windows runtime (Wine) | 53 passed, 2 link tests skipped |
| Browser checks of the interface: base, Studio, all 14 routes, interactions | 4 of 4 passed |

The Connect tests include six processes that each send 60 messages at the same time into one folder: no message was lost and all clients had the same order. They also cover a crash before and after publishing, damaged and forged events, wrong clocks and a disconnected workspace. The desktop tests compare every original file on the test NAS by SHA-256 and modified time.

## Speed

Measured with `node tests/workspace/connect-perf.cjs 6000` on a local disk. A real NAS adds its network delay.

| Action | Time |
|---|---|
| First synchronisation of 6,000 messages on a new computer | 1.3 s |
| Check with nothing new | 0.1 ms |
| Open a conversation with 6,000 messages | 2.4 ms |
| Search the complete history | 114 ms |
| Check every stored event | 0.8 s |
| Attach a 200 MB file with verification | 0.8 s |

In normal use a message appears after about two to four seconds, because computers look for news every two seconds.

## Not tested

- The real NAS with several real computers. Follow the acceptance test in the administrator guide.
- The desktop interface on a real Windows PC.
- Live sign-in with your Supabase project.
- Restoring a backup on your NAS.

## Release notes (draft)

- New application: DataHub Connect.
- New button: Share via DataHub Connect, in DataHub, in finished jobs and in nine applications.
- Fixed: the audit copy on the NAS now also gets records written while it was off or not reachable.
- Fixed: hovered table rows are readable in the light theme.
- The folder `Connect` in the workspace is closed for all other tools.

To go back, see "Removing Connect or going back" in the administrator guide.
