import { contextBridge, ipcRenderer, webUtils } from "electron";
type Mode =
  | "template"
  | "register"
  | "errors"
  | "combined"
  | "individual"
  | "company"
  | "site"
  | "zip"
  | "print";
type Command =
  | {
      type:
        "info" | "logo" | "inspect" | "reset" | "history" | "printers" | "open";
    }
  | { type: "import"; plans: { index: number; map: Record<string, number> }[] }
  | { type: "recover"; job: string }
  | { type: "detail" | "preview"; id: number }
  | { type: "edit"; id: number; patch: Record<string, string> }
  | {
      type: "run";
      mode: Mode;
      ids: number[];
      batch: number;
      printer?: string;
      copies?: number;
      paper?: "A4" | "Letter" | "Legal";
    };
type Progress = {
  mode: Mode;
  done: number;
  total: number;
  speed: number;
  eta: number | null;
  success: number;
  errors: number;
};
type Pages = { token: string; pages: string[] };
type WindowAction = "minimize" | "maximize" | "close" | "light" | "dark";
const subscribe = <T>(
  topic: "pay:pages" | "pay:progress",
  cb: (event: T) => void,
) => {
  const handle = (_: Electron.IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(topic, handle);
  return () => {
    ipcRenderer.removeListener(topic, handle);
  };
};
type PreviewRow = {
  id: number;
  code: string;
  name: string;
  client: string;
  site: string;
  company: string;
  paid: string;
  net: number;
  earned: number;
  deductions: number;
  status: "Ready" | "Duplicate" | "Invalid";
  issues: string[];
  from: string;
  to: string;
};
type Loaded = {
  rows: PreviewRow[];
  summary: Record<
    | "total"
    | "Ready"
    | "Duplicate"
    | "Invalid"
    | "earned"
    | "deductions"
    | "net"
    | "payable",
    number
  >;
};
type Book = {
  name: string;
  sheets: Array<{
    name: string;
    header: string[];
    mapping: Record<string, number>;
    count: number;
  }>;
};
type HistoryEntry = {
  id: string;
  mode: Mode;
  total: number;
  done: number;
  state: string;
  at: number;
};
type Replies = {
  info: {
    fields: [string, string][];
    required: string[];
    history: HistoryEntry[];
  };
  history: HistoryEntry[];
  logo: ({ name: string } & Loaded) | null;
  inspect: Book[] | null;
  import: Loaded;
  reset: Loaded;
  detail: Record<string, string>;
  edit: { changes: PreviewRow[]; summary: Loaded["summary"] };
  preview: string;
  run: {
    id: string;
    mode: Mode;
    status: "completed" | "failed" | "cancelled";
    done: number;
    total: number;
    outputs: number;
    elapsed: number;
    retry: number[];
    folder: string | null;
  } | null;
  printers: Array<{ name: string; label: string; default: boolean }>;
  recover: { mode: Mode; ids: number[] };
  open: string;
};
const payroll = {
  request: <T extends Command>(command: T): Promise<Replies[T["type"]]> =>
    ipcRenderer.invoke("pay:request", command),
  drop: (files: File[]): Promise<Replies["inspect"]> =>
    ipcRenderer.invoke(
      "pay:request",
      { type: "inspect" },
      Array.from(files, (f) => webUtils.getPathForFile(f)).filter(Boolean),
    ),
  control: (action: "pause" | "resume" | "cancel"): Promise<void> =>
    ipcRenderer.invoke("pay:control", action),
  onProgress: (cb: (p: Progress) => void) => subscribe("pay:progress", cb),
  onPages: (cb: (p: Pages) => void) => subscribe("pay:pages", cb),
  mounted: (token: string, ok: boolean): Promise<void> =>
    ipcRenderer.invoke("pay:mounted", token, ok),
};
const desktop = {
  development: !process.isMainFrame
    ? false
    : process.argv.includes("--lotlens-dev"),
  platform: process.platform,
  action: (action: WindowAction): Promise<void> =>
    ipcRenderer.invoke("desktop:action", action),
};
contextBridge.exposeInMainWorld("payroll", payroll);
contextBridge.exposeInMainWorld("desktop", desktop);
declare global {
  interface Window {
    payroll: typeof payroll;
    desktop: typeof desktop;
  }
}
import "./legacy.cjs";
