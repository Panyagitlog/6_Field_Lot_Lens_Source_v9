# 6 Field Lot Lens 8.2.1 · SIDH Checker

This internal evaluation build keeps the 8.2.0 desktop design. It addresses portal clipping, misplaced clicks when the application is zoomed and controls hidden behind the embedded page.

## Checking a batch

1. Open **SIDH Checker** in Applications. Choose the workbook and output folder, then confirm the student name and mobile number columns.
2. Choose **Open portal**. Use **Focus mode** if the page needs more space. Sign in directly on the SIDH page and open **Batch Details** with the mobile search field. Lot Lens does not enter an OTP.
3. Press **Esc** to leave focus mode. On smaller screens, **Show files** brings back the workbook controls. **Hide files** makes more room for the page. **Auto-fit** resets manual page zoom. You can also use Ctrl+Shift+0.
4. Use **Check candidates** for an authorised batch only. Each lookup sends a mobile number to SIDH. The original 85% name comparison threshold is unchanged. Closing the portal ends its temporary browser session.

If loading fails, choose **Retry portal** and return to Batch Details. **Open in browser** opens the official homepage in a separate browser session for manual use. Signing in there does not sign you into the embedded checker. If the issue persists, report the error code, Lot Lens version, display scaling and app zoom. Keep OTPs, phone numbers, student details and login information out of support messages.

## What changed

The old portal used CSS pixel coordinates directly for a native Electron view. At 125% app zoom, the top-left point of the old panel was roughly 101 units left and 88 units above the intended position on a 1366 × 768 window. The new code converts both edges to device-independent units with the host zoom and clips the view to the window. Page zoom is independent.

| Window at 100% app zoom | 8.2.0 portal area | 8.2.1 portal area |
| --- | ---: | ---: |
| 1366 × 768 | 848 × 357 | 912 × 563 |
| 820 × 600 | 472 × 191 | 802 × 409 |

Sizes are rounded from the visible HTML panel in headless Electron. The narrower layout collapses the file panel automatically. Focus mode reserves the title bar. Account menus, command search and the activity drawer temporarily hide the native view. A failed tab shows an error and a retry action. Links requesting a new tab on an approved Skill India domain can open inside the existing window.

## Implementation and checks

- `electron/modules/portal.cjs` handles view bounds, tab lifecycle, URL checks and load errors. `electron/modules/register.cjs` rejects a late open or tab action after a close. `electron/preload.cjs` exposes the shortcut subscription.
- `src/modules/Portal.jsx` and `src/modules/portal.css` manage the responsive panel. `src/modules/Tools.jsx`, `src/modules/suite.css` and `src/App.jsx` connect it to the existing workspace. The theme, Supabase resources, authentication, release checks and candidate comparison rules are unchanged.
- Build, lint and type checks passed. The automated suite had 232 passes and no failures. One CertiScan test needs external reference PDFs and was skipped.
- A Linux headless Electron run used isolated fixtures for identity, workbook and web responses. All ten applications opened and returned to the dashboard. The checker completed a synthetic candidate lookup. Native view edges aligned within one device-independent unit in 11 layouts. All 44 corner clicks reached the intended test targets. The checks also covered an HTTP 503 response followed by a successful retry, tab switching, menu visibility, Ctrl+K, Esc and view cleanup.
- To repeat these checks from configured source, run `npm run lint`, `npm run test:all` and `npm run test:desktop`. See `tests/suite/portal.test.cjs` and `tests/desktop/portal.cjs`.

## Deployment limits

The public SIDH page returned ERR_EMPTY_RESPONSE (-324) inside the build environment's Electron session. Live sign-in, OTP, real student queries and physical Windows input remain unverified. Synthetic checks use Electron input events on the child view. They cannot verify OS mouse routing on a particular laptop.

Before rollout, test on one authorised Windows PC at its normal display scaling and at 125% app zoom. Check a corner control, the mobile search field, scrolling, maximise/restore and return from focus mode. Use an approved test record and confirm the exported result. Use the existing approved signing and publishing process only after that check. The evaluation installer is unsigned and has not been distributed to staff.
