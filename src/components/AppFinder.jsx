import { AppIcon } from "../workspace/art.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Activity, CornerDownLeft, ArrowDown, ArrowUp, FileText, FolderSearch, House, Layers3, Loader2, Moon, ScrollText, Search, Settings2, Star, Sun, Workflow } from "lucide-react";
import { adminTools, aliases } from "../workspace/catalog.js";
import { Kind } from "../workspace/parts.jsx";
import { base, folder, useWorkspace, ws } from "../workspace/ws.js";

/** One search for applications, tools, settings, recent files and indexed documents. Only permitted items are listed. */
export default function AppFinder({ catalog, permits, open, close, stars, recent, actions, light, admin, files, openFile }) {
  const [w] = useWorkspace(),
    [q, setQuery] = useState(""),
    [current, setCurrent] = useState(0),
    [docs, setDocs] = useState([]),
    [busy, setBusy] = useState(false),
    [syncs, setSyncs] = useState([]),
    input = useRef(null),
    choice = useRef(null),
    modal = useRef(null),
    can = { ...w.boot?.permissions, hubRead: permits("datahub") && w.boot?.permissions.hubRead,
      sync: permits("sync") && w.boot?.permissions.sync, studio: permits("studio") && w.boot?.permissions.studio };
  const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean),
    hit = (...t) => words.every((x) => t.join(" ").toLowerCase().includes(x));
  useEffect(() => {
    const text = q.trim();
    setDocs([]);
    if (text.length < 2 || !can.hubRead) return setBusy(false);
    let live = true;
    setBusy(true);
    const t = setTimeout(() => ws("hub.search", { q: text, limit: 8 }).then((r) => live && setDocs(r.items), () => {}).finally(() => live && setBusy(false)), 160);
    return () => { live = false; clearTimeout(t); };
  }, [q, can.hubRead]);
  // Master Sync Studio projects, so Ctrl+K also switches between them.
  useEffect(() => { if (!can.sync) return; let live = true; ws("sync.state").then((r) => live && setSyncs(r?.projects || []), () => {}); return () => { live = false; }; }, [can.sync]);
  const list = useMemo(() => {
    const rank = (id, name) => (name.toLowerCase().startsWith(q.toLowerCase()) ? 0 : 100) + (stars.includes(id) ? 0 : 10) + (recent.includes(id) ? recent.indexOf(id) : 9);
    const run = (id) => () => { close(); actions[id](); };
    const allowed = (id) => !w.boot || { compress: can.compress, studio: can.studio, datahub: can.hubRead, connect: can.connect, whatsapp: can.whatsapp, legal: can.legal, vox: can.vox, vox_studio: can.vox, data: can.data, sync: can.sync }[id] !== false;
    const apps = catalog.filter(([id, name, , desc]) => allowed(id) && hit(name, desc, aliases[id])).sort((a, b) => rank(a[0], a[1]) - rank(b[0], b[1])).map(([id, name, , desc]) => ({ id, name, note: desc, Icon: () => <AppIcon id={id} size={30} />, star: stars.includes(id), section: "Applications", run: () => open(id) }));
    const tools = !words.length || !can.studio ? [] : [...w.boot.tools.filter((t) => permits(t.app || "studio") && hit(t.title, t.desc, "document studio")).slice(0, 8).map((t) => ({ id: "tool-" + t.id, name: t.title, note: "Document Studio", Icon: Layers3, section: "Tools", run: () => open(t.app || "studio", { tool: t.id }) })), ...(hit("workflow studio batch steps") ? [{ id: "tool-workflow", name: "Workflow Studio", note: "Document Studio", Icon: Workflow, section: "Tools", run: () => open("studio", { tool: "workflow" }) }] : [])];
    const mine = !can.hubRead ? [] : files.get().filter((f) => hit(f.path)).slice(0, words.length ? 6 : 4).map((f, i) => ({ id: "recent-" + i, name: base(f.path), note: folder(f.path), Icon: () => <Kind ext={f.path.split(".").pop().toLowerCase()} />, section: "Recent files", run: () => { close(); openFile(f.path); } }));
    const found = !can.hubRead ? [] : docs.map((d, i) => ({ id: "doc-" + i, name: d.name, note: [d.student, d.ids.map((x) => x.value).join(", ")].filter(Boolean).join(" · ") || d.dir, Icon: () => <Kind ext={d.ext} />, section: "NAS documents", run: () => { close(); openFile(d.path); } }));
    const more = words.length && can.hubRead ? [{ id: "doc-all", name: "Search DataHub for “" + q.trim() + "”", note: "All results", Icon: FolderSearch, section: "NAS documents", run: () => open("datahub", { tab: "search", q: q.trim() }) }] : [];
    const projects = !words.length || !can.sync ? [] : syncs.filter((p) => hit(p.name, "master sync project")).slice(0, 6).map((p) => ({ id: "sync-" + p.id, name: p.name, note: "MasterSync AI project", Icon: () => <AppIcon id="sync" size={30} />, section: "Sync projects", run: () => open("sync", { project: p.id }) }));
    const commands = [["home", "Home", "Go to", House], ["activity", "Activity", "Jobs and history", Activity], ["settings", "Settings and updates", "Theme, density, shortcuts", Settings2], ["theme", light ? "Switch to dark theme" : "Switch to light theme", "Appearance", light ? Moon : Sun]].filter(([, n, d]) => hit(n, d)).map(([id, name, note, Icon]) => ({ id, name, note, Icon, section: "Commands", run: run(id) }));
    const manage = admin ? adminTools.filter(([, n, g, d]) => hit(n, g, d)).map(([id, name, note]) => ({ id: "admin-" + id, name, note, Icon: () => <AppIcon id={id} size={30} />, section: "Administration", run: () => { close(); actions.admin(id); } })) : [];
    return [...apps, ...tools, ...projects, ...mine, ...found, ...more, ...commands, ...manage];
  }, [catalog, q, docs, w.boot, stars, recent, light, syncs]);
  const at = Math.min(current, Math.max(0, list.length - 1));
  useEffect(() => { const el = modal.current; el.showModal(); input.current?.focus(); return () => el.close(); }, []);
  useEffect(() => { choice.current?.scrollIntoView({ block: "nearest" }); }, [at, list]); // Newer engines return a promise here.
  function key(e) {
    if (e.target !== input.current) return;
    if (e.key === "Tab" && list.length) { e.preventDefault(); return; }
    if (e.nativeEvent.isComposing || !list.length) return;
    if (e.key === "Enter") { e.preventDefault(); list[at].run(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setCurrent((at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); }
  }
  return (
    <dialog ref={modal} className="ll-palette" aria-label="Search the workspace" onCancel={(e) => { e.preventDefault(); close(); }} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={key}>
      <div className="ll-finder-inner">
        <label>
          <Search size={18} />
          <input ref={input} role="combobox" aria-label="Search the workspace" aria-expanded="true" aria-controls="finder-options" aria-activedescendant={list.length ? "choice-" + list[at].id : undefined} placeholder="Applications, tools, students, enrollment or registration numbers" value={q} onChange={(e) => { setQuery(e.target.value); setCurrent(0); }} />
          {busy && <Loader2 size={15} className="spin" aria-label="Searching documents" />}
          <button type="button" className="st-esc" aria-label="Close search" tabIndex={-1} onClick={close}><kbd>Esc</kbd></button>
        </label>
        <div className="ll-options" id="finder-options" role="listbox" aria-label="Results">
          {list.map(({ id, name, note, Icon, star, section, run }, i) => (
            <React.Fragment key={id}>
              {section !== list[i - 1]?.section && <h3 role="presentation">{section}</h3>}
              <button ref={at === i ? choice : null} role="option" aria-selected={at === i} id={"choice-" + id} tabIndex={-1} onClick={run} onMouseMove={() => at !== i && setCurrent(i)}><Icon size={17} /><span className="w-ellipsis">{name}</span>{star && <Star size={12} fill="currentColor" />}<small>{note}</small></button>
            </React.Fragment>
          ))}
          {!list.length && <div role="status" className="st-empty"><Search size={20} /><b>No results</b><p>Try a shorter name or number.</p></div>}
        </div>
        <footer><ArrowUp /><ArrowDown /> Navigate <CornerDownLeft /> Open <span>{list.length} {list.length === 1 ? "result" : "results"}</span></footer>
      </div>
    </dialog>
  );
}
