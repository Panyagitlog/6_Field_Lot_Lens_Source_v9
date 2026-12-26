import React from "react";
import { createPortal } from "react-dom";
import { useDocumentActivity } from "./studio/Studio.jsx";
import { Loader2 } from "lucide-react";
import AccountMenu from "./components/AccountMenu.jsx";
import { useAppState } from "./hooks/useAppState.js";
import Sidebar from "./components/Sidebar.jsx";
import ReviewDrawer from "./components/ReviewDrawer.jsx";
import { Toasts, Confirm, Modal, Btn } from "./components/ui.jsx";

import VerifyPage from "./pages/VerifyPage.jsx";
import ResultsPage from "./pages/ResultsPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";
import AboutPage from "./pages/AboutPage.jsx";
const TITLES = {
  verify: "Verify Documents",
  results: "Results & Reports",
  settings: "Settings",
  about: "About",
};

function Guide({ onClose }) {
  const steps = [
    [
      "Import Excel",
      "Choose the master list (Enrolment Number, Student Name, Aadhaar Number).",
    ],
    [
      "Select PDFs",
      "Add files or a whole folder of enrolment letters — scanned or searchable.",
    ],
    [
      "Run verification",
      "Click Start. Progress is shown, and you can pause or cancel.",
    ],
    [
      "Review exceptions",
      "Open any MISMATCH or NOT AVAILABLE row to see why, and confirm OCR readings.",
    ],
    [
      "Export",
      "Save Excel/PDF reports and copies named ENROLMENT_NUMBER_STUDENT NAME.pdf.",
    ],
  ];

  return (
    <Modal
      title="Welcome to Enrollment Verify"
      onClose={onClose}
      wide
      footer={
        <Btn variant="primary" onClick={onClose}>
          Get started
        </Btn>
      }
    >
      <p style={{ color: "var(--muted)" }}>
        Five steps from letters to a verified report. Everything stays on this
        computer.
      </p>

      <div className="guide-steps">
        {steps.map(([title, description], index) => (
          <div key={title}>
            <span className="n">{index + 1}</span>

            <div>
              <b>{title}</b>
              <div style={{ color: "var(--muted)" }}>{description}</div>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/* =========================================
   ENROLLMENT CHECKER WORKSPACE
========================================= */

export default function Workspace({
  auth,
  onBack,
  guard,
  setBusy,
  accountSlot,
  accountProps,
  incoming,
}) {
  const s = useAppState();
  useDocumentActivity(s.running, s.progress);
  React.useEffect(() => {
    setBusy?.(s.running);
    if (guard)
      guard.current = () =>
        !s.running &&
        (!s.results.length ||
          s.saved ||
          window.confirm("Discard unsaved results?"));
    return () => {
      if (guard) guard.current = null;
    };
  }, [s.running, s.results.length, s.saved, guard, setBusy]);

  // Files sent from DataHub use the same intake as the file picker.
  React.useEffect(() => {
    if (s.ready && incoming) s.addPdfs(incoming);
  }, [s.ready, incoming]);

  if (!s.ready) {
    return (
      <div className="loading-state" role="status">
        <Loader2 size={30} aria-hidden />
        <span>Loading workspace…</span>
      </div>
    );
  }

  const selected = s.reviewId
    ? s.results.find((result) => result.id === s.reviewId)
    : null;

  const status = s.running ? (s.paused ? "paused" : "busy") : "";

  const handleBack = () => {
    if (
      !s.running &&
      (!s.results.length ||
        s.saved ||
        window.confirm(
          "Return to application selector? Unsaved results will be lost.",
        ))
    ) {
      onBack();
    }
  };

  const handleSignOut = () => {
    if (
      !s.running &&
      (!s.results.length ||
        s.saved ||
        window.confirm("Sign out and discard unsaved results?"))
    ) {
      auth.signOut();
    }
  };

  return (
    <div className="app">
      <div className="main">
        <header className="topbar st-check-nav">
          <Sidebar
            page={s.page}
            setPage={s.setPage}
            collapsed={s.settings.sidebarCollapsed}
            setCollapsed={(value) =>
              s.updateSettings({ sidebarCollapsed: value })
            }
            resultCount={s.results.length}
            version={s.info.version}
          />

          <span className="crumb">
            Workspace <b>/ {TITLES[s.page]}</b>
          </span>

          <span className="spacer" />

          <button
            type="button"
            className="btn ghost sm"
            disabled={s.running}
            onClick={handleBack}
          >
            Home
          </button>

          <span className={`status-chip ${status}`} aria-live="polite">
            {s.running ? (
              <>
                <Loader2 size={14} className="spin" />

                {s.paused
                  ? "Paused"
                  : `Processing ${Math.min(
                      s.progress.index + 1,
                      s.progress.total,
                    )}/${s.progress.total}`}
              </>
            ) : (
              <>● Ready · local processing</>
            )}
          </span>

          {accountSlot &&
            createPortal(
              <AccountMenu
                {...accountProps}
                auth={{
                  ...auth,
                  signOut: handleSignOut,
                }}
                version={s.info.version}
                busy={s.running}
              />,
              accountSlot,
            )}
        </header>

        {auth.error && (
          <div className="auth-inline-error" role="alert">
            {auth.error}
          </div>
        )}

        {s.page === "verify" && <VerifyPage s={s} />}
        {s.page === "results" && <ResultsPage s={s} />}
        {s.page === "settings" && <SettingsPage s={s} />}
        {s.page === "about" && <AboutPage s={s} />}

        <footer className="footer">
          <span>
            Developed by Pranav Phalke
            <br />
            <small>Software Engineer - AI &amp; Automation</small>
          </span>
          <span>
            Checks consistency with the Excel master — not an authenticity check
          </span>
        </footer>
      </div>

      {selected && <ReviewDrawer s={s} result={selected} />}

      {s.confirm && (
        <Confirm {...s.confirm} onCancel={() => s.setConfirm(null)} />
      )}

      {!s.settings.firstRunDone && (
        <Guide onClose={() => s.updateSettings({ firstRunDone: true })} />
      )}

      <Toasts items={s.toasts} dismiss={s.dismissToast} />
    </div>
  );
}
