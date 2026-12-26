// Compiled bytes are versioned with the source. No network fetch, file path,
// filesystem import or external compiler is needed at runtime.
export function instantiate(encoded, imports = {}) {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const mod = new WebAssembly.Module(bytes);
  const api = new WebAssembly.Instance(mod, imports).exports;
  const base = Number(api.__heap_base.value);
  function buffer(length) {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > 159 * 1024 * 1024
    )
      throw new RangeError("Operation exceeds the worker memory budget.");
    const pages = Math.ceil(
      (base + length - api.memory.buffer.byteLength) / 65536,
    );
    if (pages > 0) api.memory.grow(pages);
    return api.memory.buffer;
  }
  return { api, base, buffer };
}
