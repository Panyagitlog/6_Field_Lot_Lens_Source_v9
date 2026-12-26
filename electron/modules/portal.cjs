"use strict";
const HOME = "https://www.skillindiadigital.gov.in/home";
function allowed(url) {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      /^(?:[a-z0-9-]+\.)*skillindiadigital\.gov\.in$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}
// Runs only on the signed-in batch page. Never read credentials, cookies, or login fields.
async function search(mobile) {
  if (
    !location.href.includes("view-batch-details") ||
    !/(^|\.)skillindiadigital\.gov\.in$/i.test(location.hostname)
  )
    throw Error("Open Batch Details first.");
  const visible = (e) => e.getClientRects().length > 0;
  const input = [...document.querySelectorAll("input[placeholder]")].find(
    (e) => visible(e) && /search by mobile no/i.test(e.placeholder),
  );
  const apply = [...document.querySelectorAll("button")].find(
    (e) => visible(e) && /^apply$/i.test(e.innerText.trim()),
  );
  if (!input || !apply)
    throw Error("Show the candidate search controls on Batch Details.");
  const empty = /\bno\s+(?:matching\s+)?(?:records|results|data|candidates)\b/i;
  const read = () => {
    const tables = [...document.querySelectorAll("table")]
      .filter(visible)
      .map((t) => t.innerText)
      .filter((t) => /CAN_\d+/i.test(t) || empty.test(t));
    return (
      tables.join("\n") ||
      (empty.test(document.body.innerText) ? "No results" : "")
    );
  };
  const before = read();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
    input,
    mobile,
  );
  for (const type of ["input", "change"])
    input.dispatchEvent(new Event(type, { bubbles: true }));
  await new Promise((r) => setTimeout(r, 120));
  if (apply.disabled || input.value.trim() !== mobile)
    throw Error("The portal did not accept the mobile number.");
  const start = performance.now();
  let last = before,
    since = start,
    refreshed = false;
  const observer = new MutationObserver((events) => {
    if (
      events.some(
        (e) =>
          e.target.parentElement?.closest("tbody") ||
          e.target.closest?.("table,tbody") ||
          [...e.addedNodes].some(
            (n) =>
              n.matches?.("table,tbody") || empty.test(n.textContent || ""),
          ),
      )
    )
      refreshed = true;
  });
  observer.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  try {
    apply.click();
    while (performance.now() - start < 22000) {
      await new Promise((r) => setTimeout(r, 180));
      if (input.value.trim() !== mobile)
        throw Error("The search changed during processing.");
      const text = read(),
        now = performance.now();
      if (last !== text) {
        last = text;
        since = now;
      }
      const replies = performance
        .getEntriesByType("resource")
        .filter(
          (e) =>
            e.startTime >= start &&
            ["fetch", "xmlhttprequest"].includes(e.initiatorType) &&
            e.responseEnd > 0 &&
            e.responseStatus < 400,
        );
      if (
        text &&
        now - start > 750 &&
        now - since > 500 &&
        replies.length &&
        (refreshed || text !== before)
      ) {
        if (!/CAN_\d+/i.test(text) && now - start < 1600) continue;
        if (text.length > 24000)
          throw Error("Narrow the result to one candidate.");
        return text;
      }
    }
    throw Error("No fresh SIDH result confirmed. Review this row.");
  } finally {
    observer.disconnect();
  }
}
// WebContentsView uses window-local device independent pixels. DOM rectangles
// use CSS pixels. The *shell* zoom converts the latter, not screen DPI or
// the independent zoom of the hosted site. Round edges rather than sizes.
function frameFor(rect, contentSize, shellZoom = 1) {
  if (
    ![rect?.x, rect?.y, rect?.width, rect?.height, shellZoom].every(
      Number.isFinite,
    ) ||
    shellZoom <= 0 ||
    rect.width < 0 ||
    rect.height < 0
  )
    return null;
  const [width, height] = contentSize;
  const left = Math.max(0, Math.round(rect.x * shellZoom));
  const top = Math.max(39, Math.round(rect.y * shellZoom));
  const right = Math.min(width, Math.round((rect.x + rect.width) * shellZoom));
  const bottom = Math.min(
    height,
    Math.round((rect.y + rect.height) * shellZoom),
  );
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function portalProblem(code) {
  if (code === -105)
    return "SIDH address not found. Check your network connection.";
  if (code === -106) return "You are offline. Reconnect and retry.";
  if (code === -324)
    return "SIDH returned an empty response. Retry or check the site in your browser.";
  if (code === -7 || code === -118)
    return "SIDH took too long to respond. Check your connection and retry.";
  if (code <= -200 && code >= -299)
    return "The SIDH certificate could not be verified. Check the system clock or contact IT.";
  if (code === -3)
    return "Navigation was interrupted. Reload the portal to continue.";
  return "SIDH could not load. Check the site in your browser or retry here.";
}

function portal(getWindow) {
  let active = null,
    session = null,
    lastRect = null,
    zoomFactor = 1,
    obscured = false;
  const tabs = new Map();
  const valid = (t) => !!t && tabs.get(t.id) === t && !t.wc.isDestroyed();
  function emit(channel, data) {
    const win = getWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send(channel, data);
  }
  function tabTitle(wc) {
    // Chromium may use a URL (including parameters) when no title is set.
    const title = wc.getTitle().trim();
    if (!title || /skillindiadigital\.gov\.in|^https?:|^about:/i.test(title))
      return "Skill India Digital";
    return title.slice(0, 80);
  }
  function changed() {
    emit(
      "suite:tabs",
      [...tabs.values()].filter(valid).map((t) => ({
        id: t.id,
        title: tabTitle(t.wc),
        active: t === active,
        phase: t.phase,
        issue: t.issue,
        code: t.code,
        back: t.wc.navigationHistory.canGoBack(),
        forward: t.wc.navigationHistory.canGoForward(),
      })),
    );
  }
  function position(rect) {
    if (!valid(active)) return;
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    const b = frameFor(
      rect,
      win.getContentSize(),
      win.webContents.getZoomFactor(),
    );
    lastRect = b ? rect : null;
    if (b) active.view.setBounds(b);
    active.view.setVisible(Boolean(b && !obscured && active.phase === "ready"));
    return b?.width || 0;
  }
  function zoom(n) {
    if (!valid(active) || !Number.isFinite(n) || n < 0.25 || n > 1.5)
      return false;
    zoomFactor = n;
    if (Math.abs(active.wc.getZoomFactor() - n) > 0.001)
      active.wc.setZoomFactor(n);
    return true;
  }
  function select(t) {
    if (!valid(t)) return;
    if (valid(active) && active !== t) active.view.setVisible(false);
    active = t;
    position(lastRect);
    zoom(zoomFactor);
    changed();
  }
  function remove(t) {
    clearTimeout(t.timer);
    tabs.delete(t.id);
    const w = getWindow();
    if (w && !w.isDestroyed()) w.contentView.removeChildView(t.view);
    if (!t.wc.isDestroyed()) t.wc.close({ waitForBeforeUnload: false });
  }
  function close() {
    active = null;
    for (const t of tabs.values()) remove(t);
    session?.clearStorageData().catch(() => {});
    session = null;
    lastRect = null;
    zoomFactor = 1;
    obscured = false;
  }
  function fail(t, code, explanation) {
    if (!valid(t)) return;
    clearTimeout(t.timer);
    t.phase = "error";
    t.issue = explanation || portalProblem(code);
    t.code = code;
    t.view.setVisible(false);
    changed();
  }
  function loading(t) {
    if (!valid(t)) return;
    clearTimeout(t.timer);
    t.phase = "loading";
    t.issue = "";
    t.code = null;
    t.view.setVisible(false);
    t.timer = setTimeout(() => {
      if (!valid(t) || t.phase !== "loading") return;
      fail(t, -7);
      t.wc.stop();
    }, 45000);
    changed();
  }
  function loaded(t) {
    if (!valid(t) || t.phase === "error" || !allowed(t.wc.getURL())) return;
    clearTimeout(t.timer);
    t.phase = "ready";
    if (t === active) {
      zoom(zoomFactor);
      position(lastRect);
    }
    changed();
  }
  function navigate(t, url) {
    if (!allowed(url))
      throw Error("Only the Skill India site is supported here.");
    loading(t);
    const request = ++t.request;
    // Never hold opening, resizing or closing the panel hostage to loadURL.
    t.wc.loadURL(url).catch((err) => {
      if (!valid(t) || request !== t.request || t.phase !== "loading") return;
      if (
        (err.errno === -3 || err.code === "ERR_ABORTED") &&
        t.wc.isLoadingMainFrame()
      )
        return;
      fail(t, Number.isInteger(err.errno) ? err.errno : 0);
    });
  }
  function add(url) {
    if (tabs.size >= 6) throw Error("Close a tab before opening another.");
    const { WebContentsView, session: ses } = require("electron");
    if (!session) {
      session = ses.fromPartition(
        "lotlens-sidh-" + require("node:crypto").randomUUID(),
      );
      session.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
      session.on("will-download", (e) => e.preventDefault());
    }
    const view = new WebContentsView({
      webPreferences: {
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    const wc = view.webContents;
    const t = {
      view,
      wc,
      id: wc.id,
      phase: "loading",
      timer: null,
      request: 0,
      code: null,
      issue: "",
    };
    view.setVisible(false);
    getWindow().contentView.addChildView(view);
    tabs.set(wc.id, t);
    wc.on("page-title-updated", () => {
      if (valid(t)) changed();
    });
    wc.on("did-start-navigation", (_event, _url, inPlace, main) => {
      if (main && !inPlace) loading(t);
    });
    wc.on("did-navigate", (_e, _url, status) => {
      if (status >= 400)
        fail(
          t,
          status,
          "SIDH returned HTTP " +
            status +
            ". Retry later or check the site in your browser.",
        );
    });
    wc.on("dom-ready", () => loaded(t));
    wc.on("did-finish-load", () => loaded(t));
    wc.on("did-navigate-in-page", () => {
      if (valid(t)) changed();
    });
    wc.on("did-fail-load", (_event, code, _desc, _url, main) => {
      if (main && code !== -3 && t.phase !== "error") fail(t, code);
    });
    wc.on("render-process-gone", () =>
      fail(
        t,
        null,
        "This portal tab stopped responding. Reload it to continue.",
      ),
    );
    wc.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || active !== t || obscured || !valid(t))
        return;
      const shortcut = input.control || input.meta;
      const action =
        input.key === "Escape"
          ? "escape"
          : shortcut && input.key.toLowerCase() === "k"
            ? "palette"
            : shortcut && input.shift && input.code === "Digit0"
              ? "fit"
              : null;
      if (!action) return;
      if (action !== "escape") event.preventDefault();
      emit("suite:portalKey", action);
    });
    wc.setWindowOpenHandler((details) => {
      if (
        active === t &&
        valid(t) &&
        allowed(details.url) &&
        !details.postBody
      ) {
        if (tabs.size < 6) add(details.url);
        else
          emit("suite:portalError", "Close a SIDH tab before opening another.");
      } else if (valid(t))
        emit("suite:portalError", "This link cannot open in the SIDH panel.");
      return { action: "deny" };
    });
    for (const event of ["will-navigate", "will-redirect"]) {
      wc.on(event, (e, url) => {
        if (allowed(url)) return;
        e.preventDefault();
        if (e.isMainFrame === false) return;
        if (t.phase === "loading")
          fail(
            t,
            null,
            "SIDH redirected outside the approved portal. Open the official site in your browser.",
          );
        else
          emit(
            "suite:portalError",
            "Only Skill India links are allowed inside this panel.",
          );
      });
    }
    select(t);
    navigate(t, url);
  }
  function open(rect) {
    if (active) return position(rect);
    if (
      !frameFor(
        rect,
        getWindow().getContentSize(),
        getWindow().webContents.getZoomFactor(),
      )
    )
      throw Error("Make the SIDH panel visible and try again.");
    lastRect = rect;
    add(HOME);
  }
  function tab(action, id) {
    if (action === "browser")
      return require("electron").shell.openExternal(HOME);
    if (!valid(active)) throw Error("Open the portal first.");
    if (action === "new") return add(HOME);
    const t = tabs.get(id);
    if (!valid(t)) throw Error("Unknown tab.");
    if (action === "select") return select(t);
    if (action === "close" && tabs.size > 1) {
      if (active === t) active = null;
      remove(t);
      select(active || tabs.values().next().value);
      return;
    }
    if (active !== t) throw Error("Select the tab first.");
    if (action === "home") return navigate(t, HOME);
    if (action === "reload") {
      const url = t.wc.getURL();
      if (t.phase === "error" || !allowed(url)) return navigate(t, HOME);
      loading(t);
      t.wc.reload();
      return;
    }
    if (action === "back" && t.wc.navigationHistory.canGoBack())
      return t.wc.navigationHistory.goBack();
    if (action === "forward" && t.wc.navigationHistory.canGoForward())
      return t.wc.navigationHistory.goForward();
    throw Error("That action is unavailable in this tab.");
  }
  function ready() {
    const url = valid(active) && active.wc.getURL();
    if (
      !allowed(url) ||
      active.phase !== "ready" ||
      !url.includes("view-batch-details")
    )
      throw Error("Sign in and open the SIDH Batch Details page first.");
    return true;
  }
  async function lookup(value) {
    ready();
    if (!/^[\d \-()+]{7,20}$/.test(value)) throw Error("Invalid phone number.");
    return active.wc.executeJavaScript(
      "(" + search.toString() + ")(" + JSON.stringify(value) + ")",
    );
  }
  return {
    open,
    position,
    ready,
    lookup,
    close,
    tab,
    zoom,
    hide(hidden) {
      obscured = hidden;
      position(lastRect);
    },
    tools() {
      if (!require("electron").app.isPackaged && valid(active))
        active.wc.openDevTools({ mode: "bottom" });
    },
  };
}
module.exports = { portal, search, allowed, frameFor, portalProblem };
