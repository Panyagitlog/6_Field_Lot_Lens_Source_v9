import wasm from "./image.wasm.js";
import { instantiate } from "./runtime.js";

export function imageEngine() {
  const { api, base, buffer } = instantiate(wasm, { math: Math });
  return {
    process(
      pixels,
      width,
      height,
      { certificate = false, binarize = false, deskew = true } = {},
    ) {
      if (
        !(pixels instanceof Uint8ClampedArray) ||
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 1 ||
        height < 1 ||
        width > 16384 ||
        height > 16384 ||
        width * height > 28_000_000 ||
        pixels.length !== width * height * 4
      )
        throw RangeError("Invalid raster.");
      const step = Math.max(1, Math.floor(Math.max(width, height) / 1000));
      const points =
        certificate || !deskew
          ? 0
          : Math.ceil(width / step) * Math.ceil(height / step);
      const buf = buffer(pixels.byteLength + 4 * Math.max(points, width));
      const io = new Uint8Array(buf, base, pixels.byteLength);
      io.set(pixels);
      const value = api.processPixels(
        base,
        width,
        height,
        certificate ? 2 : binarize ? 1 : 0,
        deskew ? 1 : 0,
      );
      if (value === 999)
        throw RangeError("Raster outside supported dimensions.");
      pixels.set(io);
      return value;
    },
    tiff(gray, width, height, ranges, dpi) {
      if (
        !(gray instanceof Uint8Array) ||
        !Number.isInteger(width) ||
        width < 1 ||
        width > 2000 ||
        !Number.isInteger(height) ||
        height < 1 ||
        height > 3200 ||
        gray.length !== width * height ||
        !Array.isArray(ranges) ||
        !ranges.length ||
        ranges.length > 8 ||
        ![300, 400].includes(dpi)
      )
        throw RangeError("Invalid grayscale strip.");
      let capacity = 8;
      for (const [y, h] of ranges) {
        if (
          !Number.isInteger(y) ||
          !Number.isInteger(h) ||
          y < 0 ||
          h < 1 ||
          y + h > height
        )
          throw RangeError("Invalid OCR rectangle.");
        capacity += width * h + 160;
      }
      const dest = base + 64 + gray.length,
        buf = buffer(64 + gray.length + capacity);
      new Uint32Array(buf, base, 2 * ranges.length).set(ranges.flat());
      new Uint8Array(buf, base + 64, gray.length).set(gray);
      const size = api.cropTiff(
        base + 64,
        width,
        height,
        base,
        ranges.length,
        dpi,
        dest,
        capacity,
      );
      if (size <= 0) throw RangeError("Could not create field images.");
      return new Uint8Array(buf.slice(dest, dest + size));
    },
  };
}
