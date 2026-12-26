import { imageEngine } from "./image.js";
let engine;
self.onmessage = ({ data }) => {
  const { pixels, width, height, options } = data;
  try {
    engine ??= imageEngine();
    const value = engine.process(pixels, width, height, options);
    self.postMessage({ value, pixels }, [pixels.buffer]);
  } catch {
    self.postMessage({ failed: true });
  }
};
