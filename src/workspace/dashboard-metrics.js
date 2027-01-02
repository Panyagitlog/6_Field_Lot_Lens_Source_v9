// Derived only from the current workspace snapshot, never mock figures.
export function workspaceMetrics(jobs, health, apps, isActive) {
  const checks = health?.checks;
  const healthy = Array.isArray(checks) ? checks.filter(c => c.state === "ok").length : 0;
  return {
    apps,
    active: jobs.filter(isActive).length,
    completed: jobs.filter(j => j.status === "done").length,
    health: Array.isArray(checks) && checks.length ? healthy + "/" + checks.length : "—",
    healthDetail: Array.isArray(checks) && checks.length ? (healthy === checks.length ? "All checks OK" : (checks.length - healthy) + " need review") : "Waiting for health checks"
  };
}
export function filterCatalog(catalog, aliases, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return catalog.filter(([id, name, , description]) => {
    const text = [id, name, description, aliases[id] || ""].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
}
