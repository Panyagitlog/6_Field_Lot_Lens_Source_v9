import { useLoad, useWorkspace, ws } from "../ws.js";

/** For the Data Collection entry in Chats: items that need a decision and whether a project needs attention. */
export function useSyncSummary() {
  const [w] = useWorkspace(), can = !!w.boot?.permissions.sync, r = useLoad(() => (can ? ws("sync.state") : Promise.resolve(null)), [w.sync, can]);
  const list = r.data?.projects || [], word = (p) => String(typeof p.status === "string" ? p.status : p.status?.state || p.status?.status || "");
  const review = list.reduce((n, p) => n + (Number(p.counts?.review) || 0) + (Number(p.counts?.invalid) || 0) + (Number(p.counts?.conflicts) || 0), 0);
  const tone = list.some((p) => /error|failed/.test(word(p))) ? "error" : list.some((p) => /waiting|offline/.test(word(p))) ? "waiting" : list.some((p) => /live|running|syncing/.test(word(p))) ? "live" : "";
  return { can, review, tone, projects: list.length, error: r.error };
}
