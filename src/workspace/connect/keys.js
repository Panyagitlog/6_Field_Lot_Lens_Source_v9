// Shortcuts of DataHub Connect. Each employee can change them; a combination another command uses is refused.
export const KEYS = {
  open: ["Open DataHub Connect", "Ctrl+Shift+C"],
  compose: ["New message", "Ctrl+Shift+M"],
  search: ["Search all communication", "Ctrl+Shift+F"],
  unread: ["Next unread conversation", "Ctrl+Shift+U"],
  attach: ["Attach files", "Ctrl+Shift+A"],
  find: ["Search in the conversation", "Ctrl+F"],
};
/** Combinations that Windows, text fields or this application already use. */
const TAKEN = { "Ctrl+K": "Search the workspace", "Alt+Home": "Go to Home", "Ctrl+Enter": "Send", "Ctrl+C": "Copy", "Ctrl+V": "Paste", "Ctrl+X": "Cut", "Ctrl+A": "Select all", "Ctrl+Z": "Undo", "Ctrl+Y": "Redo", "Ctrl+B": "Bold", "Ctrl+I": "Italic", "Ctrl+E": "Inline code", "Ctrl+P": "Print", "Ctrl+Shift+I": "a system command", "Alt+F4": "Close the window", "Ctrl+W": "Close the window", "Ctrl+R": "a system command", "Ctrl+Shift+R": "a system command" };
export const combo = (e) => {
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (["Control", "Shift", "Alt", "Meta", "Dead", "Process"].includes(k)) return "";
  return [(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", k === " " ? "Space" : k].filter(Boolean).join("+");
};
export const bindings = (mine = {}) => Object.fromEntries(Object.entries(KEYS).map(([id, [, d]]) => [id, mine[id] || d]));
export const readKeys = (user) => {
  try {
    return bindings(JSON.parse(localStorage.getItem("lotlens." + user + ".connect"))?.keys);
  } catch {
    return bindings();
  }
};
/** Why a combination cannot be used, or an empty text. */
export function conflict(id, value, mine) {
  if (!/^(Ctrl|Alt)\+/.test(value) || !/\+([A-Z0-9]|F\d+|Home|End|PageUp|PageDown|Insert|[^\w\s])$/.test(value)) return "Use Ctrl or Alt together with a letter, number or function key.";
  if (TAKEN[value]) return value + " is already used for " + TAKEN[value] + ".";
  const other = Object.entries(bindings(mine)).find(([k, v]) => k !== id && v === value);
  return other ? value + " is already used for “" + KEYS[other[0]][0] + "”." : "";
}
