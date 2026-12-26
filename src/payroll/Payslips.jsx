import { AppIcon } from "../workspace/art.jsx";
import React, { useState, useEffect, useRef } from "react";
import { Check, ChevronRight, History, Plus, X } from "lucide-react";
import Import from "./Import.jsx";
import { Review, Modal, num } from "./Review.jsx";
import Export, { Job } from "./Export.jsx";
import { api } from "../services/api.js";
import { Studio } from "../studio/Studio.jsx";
import "./pay.css";
const svc = window.payroll;
const empty = { rows: [], summary: { Ready: 0 } };
async function print({ token, pages }) {
  const area = document.createElement("section");
  area.id = "print-payslips";
  let ok = false;
  try {
    document.body.append(area);
    await Promise.all(
      pages.map(async (url) => {
        const img = new Image();
        img.src = url;
        area.append(img);
        await img.decode();
      }),
    );
    await document.fonts.ready;
    ok = true;
  } finally {
    try {
      await svc.mounted(token, ok);
    } finally {
      area.remove();
    }
  }
}
export default function Payslips({ setBusy, setStatus, setRows }) {
  const [info, setup] = useState(null),
    [state, show] = useState(empty),
    [books, files] = useState([]),
    [plans, maps] = useState([]),
    [logos, mark] = useState([]);
  const [selected, select] = useState(new Set()),
    [index, change] = useState(0),
    [current, focus] = useState(0);
  const [screen, setScreen] = useState("table"),
    [error, fail] = useState(""),
    [loading, wait] = useState(""),
    [history, list] = useState(null);
  const [progress, progressTo] = useState(null),
    [report, complete] = useState(null),
    [printing, setPrint] = useState(false),
    [scope, chooseScope] = useState(null);
  const lock = useRef(false);
  const feed = React.useContext(Studio);
  const retryAction = useRef(null);
  const [historyPending, loadingHistory] = useState(false);
  const [warning, askReset] = useState(false);
  function handleFail(text, rerun = null) {
    retryAction.current = rerun;
    fail(text);
  }
  const [starting, startAgain] = useState(0);
  const [saving, setSaving] = useState(false);
  const { rows, summary } = state;
  function step(n, printFirst = false, target = null) {
    if (lock.current) return;
    setPrint(printFirst);
    chooseScope(target);
    change(n);
    handleFail("");
  }
  useEffect(() => {
    let live = true;
    const p = svc.onProgress((data) => {
      feed?.tick(data);
      progressTo(data);
      setStatus(num(data.done) + " / " + num(data.total));
    });
    const s = svc.onPages((payload) =>
      print(payload).catch(() => fail("The print job did not finish.")),
    );
    svc
      .request({ type: "info" })
      .then((data) => {
        if (live) setup(data);
      })
      .catch((e) => {
        if (live) handleFail(e.message);
      });
    return () => {
      live = false;
      feed?.tick(null);
      p();
      s();
    };
  }, [starting]);
  useEffect(() => {
    const key = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        if (
          summary.Ready &&
          !lock.current &&
          !report &&
          !history &&
          !document.querySelector("dialog[open]")
        )
          step(
            2,
            true,
            selected.size ? "selected" : screen === "preview" ? "one" : "all",
          );
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [summary, selected, screen, history, report]);
  function apply(data) {
    show(data);
    setRows(!!data.rows.length);
    api.setDirty(!!data.rows.length);
  }
  async function action(msg, fn, retryFn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    handleFail("");
    wait(msg);
    setStatus(msg);
    try {
      await fn();
    } catch (e) {
      handleFail(e.message || "The operation failed.", retryFn);
      feed?.event("Payroll action failed", "error");
    } finally {
      lock.current = false;
      wait("");
      setStatus("");
      setBusy(false);
      progressTo(null);
      feed?.tick(null);
    }
  }
  function choose(drop) {
    return action(
      "Reading Excel files…",
      async () => {
        const incoming = await (drop
          ? svc.drop(drop)
          : svc.request({ type: "inspect" }));
        if (!incoming) return;
        files(incoming);
        maps(incoming.map((b) => ({ index: 0, map: b.sheets[0].mapping })));
      },
      () => choose(),
    );
  }
  function add() {
    return action(
      "Checking records…",
      async () => {
        const data = await svc.request({ type: "import", plans });
        apply(data);
        files([]);
        maps([]);
        select(new Set());
        focus(data.rows.find((r) => r.status === "Ready")?.id || 0);
        setScreen("table");
        change(1);
        setPrint(false);
        chooseScope(null);
      },
      add,
    );
  }
  function reset() {
    askReset(false);
    action(
      "Clearing…",
      async () => {
        apply(await svc.request({ type: "reset" }));
        select(new Set());
        files([]);
        maps([]);
        mark([]);
        focus(0);
      },
      reset,
    );
  }
  function saveLogo() {
    return action(
      "Adding logo…",
      async () => {
        const data = await svc.request({ type: "logo" });
        if (data) {
          mark((old) => Array.from(new Set([...old, data.name])));
          apply(data);
        }
      },
      saveLogo,
    );
  }
  async function save(id, patch, inline = false) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setSaving(true);
    setStatus("Validating…");
    handleFail("");
    try {
      const { changes, summary } = await svc.request({
        type: "edit",
        id,
        patch,
      });
      show((old) => {
        const next = old.rows.slice();
        for (const item of changes) next[item.id] = item;
        return { rows: next, summary };
      });
      handleFail("");
      feed?.event("Payroll correction saved", "success");
      return true;
    } catch (e) {
      handleFail(
        e.message || "The change could not be applied.",
        inline ? () => save(id, patch, true) : null,
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
      setSaving(false);
      setStatus("");
    }
  }
  function run(mode, ids = [], options = { batch: 250 }) {
    return action("Preparing output…", async () => {
      complete(null);
      const data = await svc.request({ type: "run", mode, ids, ...options });
      if (data) {
        handleFail("");
        complete(data);
        feed?.event(
          (data.status === "completed"
            ? "Completed"
            : data.status === "cancelled"
              ? "Cancelled"
              : "Check output") +
            " · " +
            num(data.done) +
            " of " +
            num(data.total) +
            " records",
          data.status === "completed" ? "success" : "error",
        );
      }
    });
  }
  function retry(mode, ids) {
    list(null);
    complete(null);
    if (mode === "print") {
      select(new Set(ids));
      step(2, true, "selected");
    } else run(mode, ids);
  }
  async function recover(job) {
    try {
      const data = await svc.request({ type: "recover", job });
      retry(data.mode, data.ids);
    } catch (e) {
      list(null);
      handleFail(e.message, showHistory);
    }
  }
  async function showHistory() {
    if (historyPending) return;
    loadingHistory(true);
    handleFail("");
    try {
      list(await svc.request({ type: "history" }));
    } catch (e) {
      handleFail(e.message, showHistory);
    } finally {
      loadingHistory(false);
    }
  }
  return (
    <main
      className="pay"
      aria-busy={saving || !!loading || historyPending}
      data-saving={saving || undefined}
    >
      <div className="pay-head">
        <h1 className="w-titled"><AppIcon id="payslip" size={60} />Payroll Studio</h1>
        <div className="pay-steps">
          {["Import Excel", "Review data", "Print & export"].map((l, n) => (
            <React.Fragment key={n}>
              {n > 0 && <ChevronRight size={14} />}
              <button
                className={index === n ? "active" : index > n ? "done" : ""}
                disabled={
                  !!progress ||
                  !!report ||
                  !!loading ||
                  saving ||
                  (n === 1 && !rows.length) ||
                  (n === 2 && !summary.Ready)
                }
                onClick={() =>
                  step(
                    n,
                    false,
                    n === 2 && screen === "preview" && !selected.size
                      ? "one"
                      : null,
                  )
                }
              >
                <i>{index > n ? <Check size={13} /> : n + 1}</i>
                {l}
              </button>
            </React.Fragment>
          ))}
        </div>
        <button
          className="ctl quiet"
          title="Job history"
          aria-label="Job history"
          disabled={!!loading || !!report || historyPending}
          onClick={showHistory}
        >
          <History />
        </button>
      </div>
      {error && (
        <div role="alert" className="pay-error">
          <span>{error}</span>
          {retryAction.current && (
            <button
              className="ctl push"
              onClick={() => retryAction.current?.()}
            >
              Retry
            </button>
          )}
          {info && (
            <button
              className="ctl quiet"
              aria-label="Dismiss error"
              onClick={() => handleFail("")}
            >
              <X />
            </button>
          )}
        </div>
      )}
      {progress || report ? (
        <Job
          {...{ progress, report, retry, fail: handleFail }}
          close={() => complete(null)}
        />
      ) : !info && error ? (
        <div className="ll-blank">
          <button
            className="ctl"
            onClick={() => {
              handleFail("");
              startAgain((v) => v + 1);
            }}
          >
            Retry opening payroll
          </button>
        </div>
      ) : loading || !info ? (
        <div
          className={
            "ll-skeleton st-load " +
            (loading === "Checking records…"
              ? "st-validating"
              : index === 2
                ? "st-output"
                : "")
          }
          role="status"
        >
          <span>{loading || "Opening payroll…"}</span>
          <i />
          {index !== 2 && <i />}
          {loading === "Checking records…" && <i />}
        </div>
      ) : index === 0 ? (
        <Import
          {...{
            state,
            plans,
            setPlans: maps,
            books,
            choose,
            add,
            reset: () => askReset(true),
            run,
            logos,
            info,
            history,
            showHistory,
            saveLogo,
          }}
        />
      ) : index === 1 ? (
        <Review
          {...{
            rows,
            stats: summary,
            selected,
            select,
            save,
            fields: info.fields,
            saving,
            run,
            step,
            fail: handleFail,
            screen,
            setScreen,
            current,
            focus,
          }}
        />
      ) : (
        <Export
          {...{
            rows,
            selected,
            current,
            run,
            step,
            printFirst: printing,
            initialScope: scope,
          }}
        />
      )}
      {warning && (
        <Modal title="Clear payroll data?" close={() => askReset(false)}>
          <p>
            This removes {num(rows.length)} imported records, corrections and
            loaded logos from the workspace. Source files and saved exports stay
            on disk.
          </p>
          <footer>
            <button className="ctl" onClick={() => askReset(false)}>
              Keep records
            </button>
            <button className="ctl st-danger" onClick={reset}>
              Clear {num(rows.length)} records
            </button>
          </footer>
        </Modal>
      )}
      {historyPending && (
        <div className="ll-toast" role="status">
          Loading job history…
        </div>
      )}
      {history && (
        <Modal title="Local job history" close={() => list(null)}>
          <p>
            To recover work, reimport the same files and logos in the same
            order. Verify the print queue before resubmitting.
          </p>
          {history.length === 0 && <p>No recent jobs.</p>}
          {history.map((h) => (
            <div key={h.id} className="pay-history">
              <div>
                <b>
                  {h.mode} · {h.state}
                </b>
                <p>
                  {new Date(h.at).toLocaleString()} · {h.done} of {h.total}
                </p>
              </div>
              {h.state !== "completed" && h.done < h.total && (
                <button className="ctl" onClick={() => recover(h.id)}>
                  Recover
                </button>
              )}
            </div>
          ))}
        </Modal>
      )}
    </main>
  );
}
