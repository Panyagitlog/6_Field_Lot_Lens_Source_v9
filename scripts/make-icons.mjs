import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createRequire } from "node:module";
const { Data } = createRequire(import.meta.url)("resedit");
const logo = await loadImage(path.resolve("public", "brand", "dmcfs-mark.png"));
const ico = new Data.IconFile();
fs.mkdirSync(path.join("build", "icons"), { recursive: true });
for (const s of [16, 24, 32, 48, 64, 96, 128, 256, 512]) {
  const c = createCanvas(s, s),
    ctx = c.getContext("2d"),
    ratio = s / Math.max(logo.width, logo.height);
  ctx.drawImage(
    logo,
    (s - logo.width * ratio) / 2,
    (s - logo.height * ratio) / 2,
    logo.width * ratio,
    logo.height * ratio,
  );
  const bytes = c.toBuffer("image/png");
  fs.writeFileSync(path.join("build", "icons", s + "x" + s + ".png"), bytes);
  if (s === 512) fs.writeFileSync(path.join("build", "icon.png"), bytes);
  if (s <= 256)
    ico.icons.push({
      width: s,
      height: s,
      data: Data.RawIconItem.from(bytes, s, s, 32),
    });
}
fs.writeFileSync(path.join("build", "icon.ico"), Buffer.from(ico.generate()));
