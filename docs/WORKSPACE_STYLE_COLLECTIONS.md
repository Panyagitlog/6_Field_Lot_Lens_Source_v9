# Workspace Style Collections

Optional styles in Settings > Appearance: Forest (deep pine and lime), Emerald (white and green), Slate (cool neutral blue-grey), and Aura (warm white, charcoal, coral and mint with bento dashboard, pill navigation and colour-coded line icons). Each supports Light, Dark and System; Classic, Luxe, Glass and saved preferences remain. New styles apply shared tokens to the shell and token-based modules, with a dashboard layout using live workspace metrics, searchable application catalog, file desk, MasterSync AI shortcut, recent activity, and health checks. The existing routing, permissions, jobs, local AI, and auth are unchanged.

## Manual release checklist

- On Windows, sign in as HO and administrator using existing test accounts. Switch all seven styles in Light and Dark; confirm persistence and layout at 1024x768 and 1920x1080.
- Open every catalog application, especially native SIDH, WhatsApp, LectureFlow, Exam Tracker and embedded Mail Studio; verify navigation, input focus, progress and dialogs. Check application-specific hard-coded styles and external pages separately.
- Test drag/drop, favourites, search aliases, grid/list, keyboard navigation and reduced motion. Confirm metrics match recorded jobs and health state, including missing health.
- Open MasterSync AI and verify model readiness, sheet classification, mapping review and output using synthetic Excel files.
- Build and test the Windows installer before publishing. No changes to Supabase, auth, releases, permissions or existing module logic are intended.
