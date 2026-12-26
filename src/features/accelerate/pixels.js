// One sequential image worker per batch. Transfer ownership, don't clone page buffers.
// If initialization or the worker fails the original canvas remains available.
export function imageProcessor() {
  let worker,
    pending,
    disabled = false;
  function stop() {
    worker?.terminate();
    worker = null;
    pending?.(null);
  }
  async function process(canvas, options, crop) {
    if (disabled || pending || typeof Worker === "undefined") return null;
    const { x, y, width, height } = crop || {
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
    };
    try {
      worker ??= new Worker(new URL("./image.worker.js", import.meta.url), {
        type: "module",
      });
      const pixels = canvas
        .getContext("2d")
        .getImageData(x, y, width, height).data;
      const result = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => pending?.(null), 30000);
        pending = (value) => {
          clearTimeout(timeout);
          pending = null;
          resolve(value);
        };
        worker.onmessage = ({ data }) => pending?.(data?.failed ? null : data);
        worker.onerror = worker.onmessageerror = () => pending?.(null);
        try {
          worker.postMessage({ width, height, pixels, options }, [
            pixels.buffer,
          ]);
        } catch (e) {
          clearTimeout(timeout);
          pending = null;
          reject(e);
        }
      });
      if (!result) {
        stop();
        disabled = true;
        return null;
      }
      return {
        image: new ImageData(result.pixels, width, height),
        value: result.value,
      };
    } catch {
      disabled = true;
      stop();
      return null;
    }
  }
  return { process, stop };
}
