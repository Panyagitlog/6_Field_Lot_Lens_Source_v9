// Draws the application icons and illustrations as transparent PNG files in public/art.
// Everything is an extruded shape on one isometric grid, so the whole set shares light, depth and proportion.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/art");
fs.mkdirSync(out, { recursive: true });
let uid = 0;
// top, right side, left side, detail
const C = {
  mint: ["#b9ffb9", "#5fdc86", "#2fae63", "#14703c"],
  coral: ["#ffc2ad", "#ff8d6b", "#e8623f", "#93300f"],
  aqua: ["#b4efff", "#58cdf0", "#219fcb", "#0b5878"],
  violet: ["#dacdff", "#a88cff", "#7a59e6", "#3d2596"],
  amber: ["#ffe9a6", "#ffc845", "#e79c14", "#7d4e00"],
  paper: ["#f7fbfc", "#dbe7ea", "#b7c8d0", "#7f95a3"],
  ink: ["#3c5563", "#26404f", "#162c39", "#dff5e6"],
};
const X = (x, y) => (x - y) * 0.866, Y = (x, y, z = 0) => (x + y) * 0.5 - z;
const n = (v) => +v.toFixed(2);
const flat = (x, y, z) => `matrix(.866 .5 -.866 .5 ${n(X(x, y))} ${n(Y(x, y, z))})`;
/** A rounded slab. Its side is the same outline repeated downwards. `art` is drawn on the top face. */
function slab(x, y, z, w, d, h, c, { r = 10, art = "", spin = 0 } = {}) {
  const [top, right, left] = C[c] || c, id = "g" + ++uid, turn = spin ? ` rotate(${spin} ${w / 2} ${d / 2})` : "";
  const rect = (fill) => `<rect width="${w}" height="${d}" rx="${r}" fill="${fill}"/>`;
  let s = `<defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0"><stop offset=".3" stop-color="${left}"/><stop offset=".7" stop-color="${right}"/></linearGradient></defs>`;
  for (let k = 0; k < h; k += 0.75) s += `<g transform="${flat(x, y, z + k)}${turn}">${rect(`url(#${id})`)}</g>`;
  return s + `<g transform="${flat(x, y, z + h)}${turn}">${rect(top)}<rect x="1" y="1" width="${w - 2}" height="${d - 2}" rx="${Math.max(0, r - 1)}" fill="none" stroke="${c === "paper" ? "#8ba3af" : "#fff"}" stroke-opacity="${c === "paper" ? 0.8 : 0.55}" stroke-width="${c === "paper" ? 1.8 : 1.4}"/>${art}</g>`;
}
// Symbols on a disc are turned to face the viewer.
const disc = (x, y, z, r, h, c, art = "") => slab(x - r, y - r, z, r * 2, r * 2, h, c, { r, art: art && `<g transform="rotate(-45 ${r} ${r})">${art}</g>` });
const ring = (x, y, z, r, w, h, c) => { const [top, right, left] = C[c]; let s = ""; for (let k = 0; k <= h; k += 0.75) s += `<g transform="${flat(x, y, z + k)}"><circle r="${r}" fill="none" stroke="${k > h - 0.8 ? top : k > h / 2 ? right : left}" stroke-width="${w}"/></g>`; return s; };
const ball = (x, y, z, r, c) => { const id = "b" + ++uid, [t, a, b] = C[c]; return `<defs><radialGradient id="${id}" cx=".36" cy=".3" r=".8"><stop stop-color="${t}"/><stop offset=".55" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs><circle cx="${n(X(x, y))}" cy="${n(Y(x, y, z))}" r="${r}" fill="url(#${id})"/>`; };
const shade = (x, y, w, d, r = 20, o = 0.2) => `<g transform="${flat(x, y, 0)}" filter="url(#soft)"><rect width="${w}" height="${d}" rx="${r}" fill="#06281a" opacity="${o}"/></g>`;
const lines = (x, y, list, c = "#c3d2d8", h = 5, gap = 12) => list.map((w, i) => `<rect x="${x}" y="${y + i * gap}" width="${w}" height="${h}" rx="${h / 2}" fill="${c}"/>`).join("");
const tick = (r, c = "#fff", w = 6) => `<path d="M${r * 0.52} ${r * 1.02}l${r * 0.34} ${r * 0.36} ${r * 0.62}-${r * 0.72}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const base = (c, z = 0) => shade(-44, -44, 106, 106, 28, 0.26) + slab(-50, -50, z, 100, 100, 12, c, { r: 25 });
const sheet = (x, y, z, w, d, art, o = {}) => slab(x, y, z, w, d, 4, "paper", { r: 8, art, ...o });
const seal = (x, y, z, c, r = 21) => disc(x, y, z, r, 8, c, tick(r, C[c][3], 6));
const coin = (x, y, z, r = 22, mark = true) => disc(x, y, z, r, 7, "amber", `<circle cx="${r}" cy="${r}" r="${r * 0.76}" fill="none" stroke="${C.amber[2]}" stroke-width="2"/>` + (mark ? `<path transform="translate(${r * 0.55} ${r * 0.58}) scale(${r / 22})" d="M2 1h17M2 8h17M5 1c13-1 13 14 0 14H2l12 11" fill="none" stroke="${C.amber[3]}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>` : ""));
const env = (x, y, z, w, d, c, o) => slab(x, y, z, w, d, 7, c, { r: 9, art: `<path d="M6 8l${w / 2 - 6} ${d * 0.5} ${w / 2 - 6}-${d * 0.5}" fill="none" stroke="${(C[c] || c)[3]}" stroke-opacity=".75" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`, ...o });
const pen = (x, y, z, c) => slab(x, y, z, 78, 13, 9, c, { r: 6, spin: -58, art: `<rect x="60" width="18" height="13" rx="6" fill="${C.ink[1]}"/><rect x="14" y="4.5" width="38" height="4" rx="2" fill="#fff" opacity=".6"/>` });
const drum = (x, y, z, r, c) => disc(x, y, z, r, 19, c, `<circle cx="${r}" cy="${r}" r="${r * 0.7}" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="3"/>`);
const box = (x, y, z, w, d, h, c) => slab(x, y, z, w, d, h, c, { r: 9, art: `<rect x="${w / 2 - 8}" width="16" height="${d}" fill="${C[c][2]}" opacity=".45"/>` });
const lens = (x, y, z, c = "ink", r = 24) => slab(x + r * 0.62, y - 6, z, 46, 12, 8, c, { r: 6, spin: 45 }).replace(/^/, "") + `<g transform="${flat(x, y, z + 6)}"><circle r="${r}" fill="#c9fbff" opacity=".55"/></g>` + ring(x, y, z, r, 8, 8, c);
const table = (x, y, z, c) => slab(x, y, z, 70, 64, 8, c, { r: 9, art: `<rect x="7" y="7" width="56" height="13" rx="4" fill="${C[c][3]}"/>` + [0, 1, 2].map((r) => [0, 1, 2].map((k) => `<rect x="${7 + k * 19.5}" y="${24 + r * 11.5}" width="17" height="8.5" rx="2.5" fill="#fff" opacity="${0.95 - 0.12 * ((r + k) % 3)}"/>`).join("")).join("") });

const icons = {
  checker: base("mint") + sheet(-42, -48, 22, 76, 92, lines(12, 14, [36, 52, 46, 52, 30], "#c3d2d8", 6, 14)) + seal(34, 32, 40, "mint", 25),
  extraction: base("mint") + sheet(-52, -46, 20, 66, 84, lines(10, 12, [30, 44, 38, 44], "#c3d2d8", 6, 14)) + table(-12, -14, 44, "mint"),
  certi: base("mint") + sheet(-48, -40, 22, 96, 74, `<rect x="7" y="7" width="82" height="60" rx="4" fill="none" stroke="${C.mint[1]}" stroke-width="3"/>` + lines(24, 20, [48, 36, 44], "#c3d2d8", 5, 12)) + slab(22, 34, 26, 12, 34, 5, "coral", { r: 2, spin: 14 }) + slab(38, 30, 26, 12, 34, 5, "coral", { r: 2, spin: -12 }) + disc(38, 30, 36, 20, 8, "amber", `<circle cx="20" cy="20" r="11" fill="${C.amber[2]}" opacity=".55"/>`),
  sort: base("mint") + slab(-44, -44, 18, 84, 74, 9, "aqua", { r: 9 }) + slab(-40, -34, 36, 84, 74, 9, "amber", { r: 9 }) + slab(-36, -24, 54, 84, 74, 9, "mint", { r: 9, art: `<rect x="10" y="10" width="34" height="11" rx="5" fill="${C.mint[3]}"/>` + lines(10, 32, [58, 42], C.mint[1], 6, 14) }),
  payslip: base("coral") + sheet(-46, -50, 22, 74, 90, lines(10, 12, [28, 52, 52, 40], "#c3d2d8", 6, 14) + `<rect x="10" y="70" width="52" height="11" rx="4" fill="${C.coral[1]}"/>`) + coin(34, 32, 24, 24, false) + coin(34, 32, 33, 24, false) + coin(34, 32, 42, 24),
  letter: base("coral") + sheet(-42, -50, 22, 78, 94, `<rect x="10" y="11" width="26" height="12" rx="4" fill="${C.coral[1]}"/>` + lines(10, 34, [56, 56, 48, 30], "#c3d2d8", 5, 12)) + pen(-4, 24, 36, "coral"),
  ojt: base("coral") + disc(0, 4, 20, 31, 24, "ink") + slab(-46, -44, 48, 92, 92, 8, "ink", { r: 8, art: `<circle cx="46" cy="46" r="6" fill="${C.amber[1]}"/><path d="M46 46L84 74" stroke="${C.amber[1]}" stroke-width="5" stroke-linecap="round"/>` }) + `<path d="M${n(X(38, 30))} ${n(Y(38, 30, 54))}v26" stroke="${C.amber[1]}" stroke-width="5" stroke-linecap="round"/>` + ball(38, 30, 25, 7, "amber"),
  // Exam Tracker: the exam hall from above (one desk per student: done, review, not yet), a phone with the "Exam Submitted" screenshot, and the "done" seal.
  exam: base("coral") + slab(-48, -48, 18, 96, 96, 6, "paper", { r: 10, art: [...Array(36)].map((_, i) => `<rect x="${5 + (i % 6) * 15}" y="${5 + Math.floor(i / 6) * 15}" width="11" height="11" rx="2.5" fill="${"ddddrdmddrmdddmdrdddmddrddmdddrdmddd"[i] === "d" ? C.mint[1] : "ddddrdmddrmdddmdrdddmddrddmdddrdmddd"[i] === "r" ? C.aqua[1] : "#c9d6dc"}"/>`).join("") }) + slab(-30, -40, 30, 40, 70, 7, "ink", { r: 8, art: `<rect x="3.5" y="5" width="33" height="60" rx="5" fill="#fff"/><rect x="14" y="8" width="12" height="2.5" rx="1.25" fill="#b7c8d0"/><circle cx="20" cy="26" r="8.5" fill="${C.mint[1]}"/><path d="M16.2 26.2l2.6 2.6 5-5.4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` + lines(8, 40, [24, 18, 22], "#c3d2d8", 3.5, 7) }) + seal(32, 32, 30, "mint", 22),
  "bulk-mail": base("coral") + env(-54, -50, 20, 88, 62, "paper") + env(-30, -16, 42, 88, 62, "coral") + disc(52, -14, 54, 12, 6, "mint"),
  sidh: base("coral") + slab(-50, -40, 22, 100, 72, 6, "paper", { r: 10, art: `<rect x="9" y="11" width="32" height="38" rx="7" fill="${C.coral[0]}"/><circle cx="25" cy="25" r="7.5" fill="${C.coral[2]}"/><path d="M13 46c2-15 22-15 24 0z" fill="${C.coral[2]}"/>` + lines(50, 15, [38, 28, 34], "#c3d2d8", 6, 14) }) + lens(28, 30, 40),
  split: base("aqua") + sheet(-46, -54, 22, 88, 44, lines(12, 11, [40, 62], "#c3d2d8", 6, 14)) + sheet(-46, 8, 22, 88, 44, lines(12, 11, [62, 48], C.aqua[1], 6, 14)) + `<g transform="${flat(-56, -1, 24)}"><path d="M0 0h108" stroke="${C.aqua[3]}" stroke-width="4" stroke-dasharray="9 8" stroke-linecap="round"/></g>` + disc(56, -1, 26, 10, 7, "coral"),
  compress: base("aqua") + slab(-46, -46, 18, 92, 92, 8, "paper", { r: 14 }) + slab(-33, -33, 34, 66, 66, 10, "aqua", { r: 12 }) + slab(-19, -19, 54, 38, 38, 14, "amber", { r: 9, art: `<path d="M8 8l8 8M8 16h8V8M30 30l-8-8M30 22h-8v8" fill="none" stroke="${C.amber[3]}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>` }),
  studio: base("aqua") + sheet(-50, -50, 22, 80, 94, lines(10, 12, [40, 58], "#c3d2d8", 6, 14) + `<rect x="10" y="42" width="60" height="40" rx="6" fill="${C.aqua[0]}"/><path d="M12 80l17-22 12 13 9-9 18 18z" fill="${C.aqua[2]}"/><circle cx="57" cy="52" r="5" fill="${C.amber[1]}"/>`) + slab(18, -20, 46, 34, 34, 9, "coral", { r: 9, art: `<path d="M9 10h16M17 10v15" stroke="${C.coral[3]}" stroke-width="4.5" stroke-linecap="round"/>` }) + slab(14, 26, 40, 34, 34, 9, "mint", { r: 9, art: tick(17, C.mint[3], 5) }),
  datahub: base("violet") + drum(0, 0, 14, 38, "violet") + drum(0, 0, 35, 38, "paper") + drum(0, 0, 56, 38, "violet") + ball(25, 25, 47, 4.5, "mint") + ball(25, 25, 26, 4.5, "amber"),
  releases: base("amber") + box(-38, -38, 18, 76, 76, 38, "amber") + disc(0, 0, 70, 24, 9, "mint", `<path d="M24 36V13M14 23l10-10 10 10" fill="none" stroke="${C.mint[3]}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>`),
  users: base("amber") + disc(10, -34, 14, 20, 24, "aqua") + ball(10, -34, 56, 17, "paper") + disc(-12, 28, 14, 25, 28, "coral") + ball(-12, 28, 66, 21, "paper"),
  devices: base("amber") + slab(-46, -22, 18, 92, 66, 6, "paper", { r: 8, art: lines(10, 12, [72, 72, 72], "#c3d2d8", 6, 11) }) + `<g transform="matrix(.866 .5 0 1 ${n(X(-46, -24))} ${n(Y(-46, -24, 90))})"><rect width="92" height="66" rx="8" fill="${C.ink[2]}"/><rect x="5" y="5" width="82" height="54" rx="5" fill="${C.aqua[0]}"/><path d="M5 50l24-18 16 9 22-22 20 14v21a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z" fill="${C.amber[1]}"/></g>`,
  audit: base("amber") + slab(-42, -50, 18, 82, 100, 7, "amber", { r: 12 }) + sheet(-34, -40, 30, 66, 82, [0, 1, 2, 3].map((i) => `<circle cx="13" cy="${15 + i * 17}" r="4.5" fill="${i === 2 ? C.coral[1] : C.mint[1]}"/><rect x="24" y="${12 + i * 17}" width="${[32, 26, 32, 20][i]}" height="6" rx="3" fill="#c3d2d8"/>`).join("")) + slab(-18, -56, 34, 34, 15, 9, "ink", { r: 6 }) + disc(34, 34, 38, 21, 8, "paper", `<path d="M21 10v11l8 6" fill="none" stroke="${C.ink[1]}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`),
};
/** A speech bubble: a slab with a short tail towards the reader. */
const bubble = (x, y, z, w, d, c, art = "", tail = true) => (tail ? slab(x + 10, y + d - 16, z, 24, 24, 7, c, { r: 4, spin: 45 }) : "") + slab(x, y, z, w, d, 9, c, { r: 15, art });
const dots = (x, y, c) => [0, 1, 2].map((i) => `<circle cx="${x + i * 15}" cy="${y}" r="4.6" fill="${c}"/>`).join("");
const person = (x, y, z, c, r = 19) => disc(x, y, z, r, 20, c) + ball(x, y, z + r * 1.9, r * 0.84, "paper");
const alarm = (x, y, z, r) => disc(x, y, z, r, 12, "mint", `<circle cx="${r}" cy="${r}" r="${r * 0.74}" fill="#fff"/><path d="M${r} ${r * 0.52}V${r}L${r * 1.36} ${r * 1.2}" fill="none" stroke="${C.mint[3]}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
Object.assign(icons, {
  legal: base("violet") + sheet(-46, -52, 22, 80, 98, lines(12, 14, [34, 54, 48, 54], "#c3d2d8", 6, 15)) + disc(28, 34, 50, 28, 11, "violet", `<path d="M28 12v32M18 44h20M12 19h32M12 19l-6 13h12zM44 19l-6 13h12z" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`),
  whatsapp: base("mint") + bubble(-56, -56, 26, 104, 76, "paper", lines(17, 18, [66, 48, 58], C.mint[1], 7, 16)) + alarm(30, 34, 54, 29),
  // LectureFlow: a presentation screen playing the lecture, with the red recording light.
  lectureflow: base("mint") + slab(-46, -22, 18, 92, 66, 6, "paper", { r: 8, art: lines(10, 12, [72, 50, 62], "#c3d2d8", 6, 11) }) + `<g transform="matrix(.866 .5 0 1 ${n(X(-46, -24))} ${n(Y(-46, -24, 90))})"><rect width="92" height="66" rx="8" fill="${C.ink[2]}"/><rect x="5" y="5" width="82" height="54" rx="5" fill="${C.mint[0]}"/><circle cx="46" cy="32" r="15" fill="${C.mint[2]}"/><path d="M41 24v16l13-8z" fill="#fff"/><rect x="12" y="49" width="68" height="4" rx="2" fill="${C.mint[3]}" opacity=".35"/><rect x="12" y="49" width="30" height="4" rx="2" fill="${C.mint[3]}"/></g>` + disc(36, 34, 30, 16, 8, "coral", `<circle cx="16" cy="16" r="6.5" fill="#fff"/>`),
  connect: base("mint") + bubble(-66, -56, 40, 80, 54, "violet", lines(14, 16, [48, 34], "#fff", 7, 15)) + bubble(-22, 4, 34, 80, 54, "paper", dots(25, 27, C.mint[2])),
  "c-group": base("violet") + person(-6, -34, 14, "aqua", 17) + person(-36, 0, 14, "amber", 17) + person(20, 22, 14, "mint", 22),
  "c-files": base("aqua") + slab(-44, -44, 18, 84, 78, 9, "aqua", { r: 10 }) + sheet(-32, -40, 32, 64, 78, lines(11, 13, [28, 42, 36], "#c3d2d8", 6, 14)) + bubble(2, 8, 50, 50, 38, "mint", dots(10, 19, C.mint[3]), false),
  "c-announce": base("coral") + slab(-46, -20, 24, 62, 40, 26, "coral", { r: 12 }) + slab(6, -40, 20, 26, 80, 34, "paper", { r: 10 }) + slab(-34, 14, 14, 18, 34, 12, "ink", { r: 6 }) + ball(48, -30, 60, 6, "amber") + ball(56, 4, 56, 6, "amber"),
  "c-tasks": base("amber") + sheet(-42, -46, 22, 80, 92, [0, 1, 2].map((i) => `<rect x="11" y="${13 + i * 25}" width="16" height="16" rx="5" fill="${i < 2 ? C.mint[1] : "#d5e0e5"}"/>` + (i < 2 ? `<path d="M15 ${21 + i * 25}l3 4 6-7" fill="none" stroke="${C.mint[3]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : "") + `<rect x="35" y="${18 + i * 25}" width="${[32, 26, 32][i]}" height="6" rx="3" fill="#c3d2d8"/>`).join("")) + pen(14, 30, 40, "coral"),
  "c-activity": base("violet") + slab(-46, -40, 20, 94, 80, 8, "paper", { r: 11, art: `<path d="M10 46h17l9-24 14 40 11-26 6 10h17" fill="none" stroke="${C.violet[2]}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>` }) + ball(42, -30, 44, 8, "mint"),
  "c-health": base("aqua") + [0, 1, 2].map((i) => slab(-40, -34, 14 + i * 19, 80, 68, 15, i === 1 ? "paper" : "aqua", { r: 9 }) + ball(32, 37, 21 + i * 19, 4, i === 1 ? "amber" : "mint")).join(""),
  "c-backup": base("mint") + drum(-10, -10, 14, 36, "paper") + drum(-10, -10, 35, 36, "mint") + seal(32, 30, 48, "mint", 23),
  "c-alerts": base("coral") + slab(-34, -44, 22, 70, 84, 11, "coral", { r: 26 }) + `<g transform="${flat(1, -2, 34)}"><g transform="rotate(-45)"><path d="M0-22V5M0 19v1" stroke="#fff" stroke-width="10" stroke-linecap="round"/></g></g>` + ball(42, -34, 46, 7, "amber"),
  "c-people": base("amber") + slab(-46, -42, 20, 92, 84, 8, "paper", { r: 11, art: `<circle cx="25" cy="27" r="10" fill="${C.violet[1]}"/><circle cx="25" cy="59" r="10" fill="${C.aqua[1]}"/>` + lines(44, 20, [36, 24], "#c3d2d8", 5, 10) + lines(44, 52, [30, 36], "#c3d2d8", 5, 10) }) + person(36, 32, 30, "mint", 15),
});
/** Illustrations. `parts` become separate files so the interface can float them independently. */
const scenes = {
  // Home and sign-in: letters arrive, are checked, and end up filed.
  "desk-floor": [760, 520, 380, 300, shade(-150, -150, 330, 330, 60, 0.3) + slab(-165, -165, 0, 330, 330, 14, "mint", { r: 54, art: `<rect x="16" y="16" width="298" height="298" rx="42" fill="none" stroke="${C.mint[1]}" stroke-width="2.5" stroke-dasharray="3 11" stroke-linecap="round"/>` })
    + shade(-130, -130, 100, 100, 30, 0) + drum(-92, -92, 14, 46, "violet") + drum(-92, -92, 39, 46, "paper") + drum(-92, -92, 64, 46, "violet")
    + slab(28, -140, 14, 104, 84, 9, "aqua", { r: 10 }) + slab(32, -132, 30, 104, 84, 9, "paper", { r: 10, art: lines(12, 14, [58, 78, 66], "#c3d2d8", 6, 14) }) + slab(36, -124, 46, 104, 84, 9, "aqua", { r: 10, art: `<rect x="12" y="12" width="38" height="12" rx="6" fill="${C.aqua[3]}"/>` + lines(12, 38, [76, 54], C.aqua[1], 7, 16) })
    + coin(-118, 62, 14, 27, false) + coin(-118, 62, 24, 27, false) + coin(-118, 62, 34, 27)
    + coin(-64, 96, 14, 24, false) + coin(-64, 96, 24, 24)
    + slab(-36, -30, 14, 122, 148, 12, "mint", { r: 14 })],
  "desk-letter": [760, 520, 380, 300, sheet(-26, -34, 50, 104, 132, `<rect x="12" y="13" width="30" height="14" rx="5" fill="${C.coral[1]}"/>` + lines(12, 40, [78, 78, 62], "#c3d2d8", 6, 15) + `<rect x="12" y="92" width="44" height="26" rx="6" fill="${C.mint[0]}"/>` + lines(64, 98, [26, 18], "#c3d2d8", 6, 13))],
  "desk-seal": [760, 520, 380, 300, seal(84, 92, 84, "mint", 36)],
  "desk-mail": [760, 520, 380, 300, env(-10, -190, 128, 104, 74, "coral") + disc(94, -188, 142, 13, 7, "amber")],
  drop: [420, 300, 210, 190, shade(-64, -64, 140, 140, 34, 0.24) + slab(-74, -74, 0, 148, 148, 12, "mint", { r: 32 }) + slab(-52, -52, 12, 104, 104, 4, ["#8fe9a4", "#5fdc86", "#2fae63"], { r: 20 }) + sheet(-46, -52, 40, 74, 92, lines(12, 14, [34, 50, 44], "#c3d2d8", 6, 15)) + sheet(-30, -40, 66, 74, 92, `<rect x="12" y="50" width="50" height="30" rx="6" fill="${C.aqua[0]}"/>` + lines(12, 14, [34, 50], "#c3d2d8", 6, 15)) + disc(42, 40, 84, 23, 8, "coral", `<path d="M23 12v22M12 23h22" stroke="${C.coral[3]}" stroke-width="6" stroke-linecap="round"/>`)],
  empty: [420, 300, 210, 190, shade(-64, -64, 140, 140, 34, 0.24) + slab(-74, -74, 0, 148, 148, 12, "violet", { r: 32 }) + slab(-46, -52, 22, 84, 100, 5, "paper", { r: 9, art: lines(13, 16, [40, 58, 50, 58], "#d5e0e5", 6, 16) }) + lens(32, 28, 56, "ink", 31)],
  calm: [420, 300, 210, 190, shade(-64, -64, 140, 140, 34, 0.24) + slab(-74, -74, 0, 148, 148, 12, "aqua", { r: 32 }) + sheet(-50, -50, 18, 84, 92, lines(12, 14, [40, 58, 50], "#c3d2d8", 6, 15)) + sheet(-46, -46, 28, 84, 92, lines(12, 14, [40, 58, 50], "#c3d2d8", 6, 15)) + sheet(-42, -42, 38, 84, 92, lines(12, 14, [40, 58, 50], "#c3d2d8", 6, 15)) + seal(34, 38, 60, "mint", 29)],
  offline: [420, 300, 210, 190, shade(-64, -64, 140, 140, 34, 0.24) + slab(-74, -74, 0, 148, 148, 12, "amber", { r: 32 }) + drum(-12, -12, 18, 44, "paper") + drum(-12, -12, 44, 44, "violet") + disc(40, 36, 62, 25, 8, "coral", `<path d="M25 13v15M25 37v.5" stroke="${C.coral[3]}" stroke-width="6.5" stroke-linecap="round"/>`)],
};
const stage = (c) => shade(-64, -64, 140, 140, 34, 0.24) + slab(-74, -74, 0, 148, 148, 12, c, { r: 32 });
Object.assign(scenes, {
  "c-welcome": [420, 300, 210, 190, stage("mint") + person(-48, 30, 12, "violet", 20) + person(40, -46, 12, "aqua", 20) + bubble(-62, -62, 62, 84, 56, "violet", lines(15, 16, [54, 36], "#fff", 7, 15)) + bubble(-14, 2, 84, 84, 58, "paper", dots(27, 29, C.mint[2]))],
  "lg-empty": [420, 300, 210, 190, stage("violet") + sheet(-56, -56, 20, 96, 112, lines(14, 16, [40, 64, 58, 64, 50], "#c3d2d8", 6, 15)) + seal(44, 40, 60, "mint", 26)],
  "wa-empty": [420, 300, 210, 190, stage("mint") + bubble(-66, -64, 34, 114, 80, "paper", lines(18, 20, [72, 50, 62], "#c3d2d8", 7, 16)) + alarm(38, 44, 58, 34)],
  "c-nochat": [420, 300, 210, 190, stage("violet") + bubble(-72, -62, 40, 90, 58, "paper", lines(16, 18, [58, 40], "#d5e0e5", 7, 16)) + bubble(-18, 6, 40, 84, 56, "mint", dots(27, 28, C.mint[3]))],
  "c-nofiles": [420, 300, 210, 190, stage("aqua") + slab(-54, -50, 14, 108, 92, 10, "aqua", { r: 12 }) + sheet(-38, -46, 34, 74, 88, lines(12, 14, [34, 50, 44], "#d5e0e5", 6, 15)) + sheet(-22, -34, 54, 74, 88, lines(12, 14, [34, 50, 44], "#c3d2d8", 6, 15))],
  "c-notasks": [420, 300, 210, 190, stage("amber") + sheet(-48, -52, 20, 96, 104, [0, 1, 2].map((i) => `<rect x="13" y="${16 + i * 28}" width="18" height="18" rx="5" fill="${C.mint[1]}"/><path d="M18 ${25 + i * 28}l3.5 4.5 6-8" fill="none" stroke="${C.mint[3]}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><rect x="41" y="${22 + i * 28}" width="${[40, 32, 40][i]}" height="6" rx="3" fill="#c3d2d8"/>`).join("")) + seal(38, 40, 46, "mint", 27)],
  "c-backedup": [420, 300, 210, 190, stage("mint") + drum(-26, -26, 14, 36, "violet") + drum(-26, -26, 36, 36, "paper") + drum(36, 24, 14, 34, "mint") + drum(36, 24, 36, 34, "paper") + seal(52, 46, 66, "mint", 24)],
});
/** Sound as a row of standing bars, and a microphone that faces the viewer. */
const bars = (x, y, z, list, w = 13, gap = 19) => list.map(([h, c], i) => slab(x + i * gap, y - i * gap, z, w, w, h, c, { r: 5 }));
const row = (x, y, z, list, w, gap) => bars(x, y, z, list, w, gap).reverse().join("");
const micArt = (r, c = "#fff") => `<rect x="${r - r * 0.24}" y="${r * 0.34}" width="${r * 0.48}" height="${r * 0.82}" rx="${r * 0.24}" fill="${c}"/><path d="M${r * 0.5} ${r * 0.88}a${r * 0.5} ${r * 0.5} 0 0 0 ${r} 0M${r} ${r * 1.4}v${r * 0.26}M${r * 0.72} ${r * 1.68}h${r * 0.56}" fill="none" stroke="${c}" stroke-width="${r * 0.13}" stroke-linecap="round"/>`;
Object.assign(icons, {
  data: base("aqua") + table(-48, -46, 20, "paper") + row(-10, 34, 34, [[26, "coral"], [48, "amber"], [70, "mint"]], 17, 22),
  "data-compare": base("violet") + sheet(-52, -44, 20, 58, 84, lines(9, 12, [34, 40, 26, 38, 30], "#c3d2d8", 6, 14)) + sheet(-4, -44, 38, 58, 84, lines(9, 12, [34, 40], "#c3d2d8", 6, 14) + `<rect x="9" y="40" width="40" height="6" rx="3" fill="${C.coral[1]}"/>` + lines(9, 54, [38, 30], "#c3d2d8", 6, 14)),
  "data-merge": base("mint") + slab(-46, -46, 18, 84, 76, 9, "aqua", { r: 9 }) + slab(-42, -38, 36, 84, 76, 9, "amber", { r: 9 }) + table(-30, -24, 56, "mint"),
  "data-steps": base("coral") + slab(-46, -40, 18, 92, 22, 10, "paper", { r: 8, art: lines(10, 8, [50]) }) + slab(-46, -10, 18, 92, 22, 10, "paper", { r: 8, art: lines(10, 8, [62]) }) + slab(-46, 20, 18, 92, 22, 10, "paper", { r: 8, art: lines(10, 8, [40]) }) + seal(34, 32, 36, "mint", 22),
  vox: base("violet") + row(-44, 32, 14, [[30, "paper"], [62, "mint"], [92, "paper"], [54, "mint"], [26, "paper"]], 15, 19),
  "vox-typing": base("violet") + [0, 1, 2].map((r) => [0, 1, 2].map((k) => slab(-42 + k * 23, -42 + r * 23, 14, 18, 18, 9, "paper", { r: 5 })).join("")).join("") + slab(-42, 28, 14, 64, 15, 9, "mint", { r: 5 }) + disc(30, 24, 48, 27, 10, "coral", micArt(27)),
  "vox-transcribe": base("aqua") + sheet(-46, -52, 22, 80, 98, lines(12, 14, [34, 54, 48, 54, 40], "#c3d2d8", 6, 15)) + row(2, 52, 40, [[22, "violet"], [44, "aqua"], [28, "violet"]], 13, 19),
  "vox-voice": base("coral") + bubble(-58, -56, 30, 106, 78, "paper", lines(18, 18, [68, 50], "#c3d2d8", 7, 16)) + row(-6, 46, 46, [[20, "coral"], [44, "amber"], [30, "coral"]], 13, 19),
  "vox-clean": base("mint") + row(-46, 30, 14, [[70, "paper"], [44, "paper"], [30, "mint"], [22, "mint"], [22, "mint"]], 14, 19) + seal(36, 34, 40, "mint", 23),
  "vox-convert": base("amber") + slab(-48, -46, 16, 60, 60, 12, "paper", { r: 13, art: `<path d="M22 42V18l20-4v24" fill="none" stroke="${C.amber[2]}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17" cy="42" r="6" fill="${C.amber[2]}"/><circle cx="37" cy="38" r="6" fill="${C.amber[2]}"/>` }) + slab(-8, -4, 40, 56, 56, 12, "violet", { r: 13, art: `<path d="M14 23h26l-8-8M42 34H16l8 8" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` }),
  "vox-models": base("aqua") + box(-44, -44, 14, 84, 84, 26, "violet") + box(-32, -32, 46, 60, 60, 22, "mint") + disc(0, 0, 82, 19, 8, "amber", `<path d="M19 9v17M11 19l8 8 8-8" fill="none" stroke="${C.amber[3]}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`),
});
Object.assign(scenes, {
  "vox-hero": [560, 380, 270, 240, shade(-96, -96, 210, 210, 44, 0.24) + slab(-108, -108, 0, 216, 216, 14, "violet", { r: 46, art: `<rect x="13" y="13" width="190" height="190" rx="35" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" stroke-dasharray="3 10" stroke-linecap="round"/>` })
    + bubble(-104, -84, 74, 84, 56, "paper", lines(15, 16, [54, 36], "#c3d2d8", 7, 15)) + row(-72, 42, 14, [[34, "mint"], [74, "paper"], [112, "aqua"], [64, "paper"], [92, "mint"], [40, "coral"]], 18, 24) + sheet(18, 26, 30, 66, 80, lines(11, 13, [30, 44, 38, 44], "#c3d2d8", 6, 14)) + disc(-26, 84, 34, 27, 11, "coral", micArt(27))],
  "data-hero": [560, 380, 270, 250, shade(-96, -96, 210, 210, 44, 0.24) + slab(-108, -108, 0, 216, 216, 14, "aqua", { r: 46, art: `<rect x="13" y="13" width="190" height="190" rx="35" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" stroke-dasharray="3 10" stroke-linecap="round"/>` }) + slab(-88, -84, 26, 132, 118, 9, "paper", { r: 12, art: `<rect x="10" y="10" width="112" height="19" rx="6" fill="${C.mint[1]}"/>` + [0, 1, 2, 3].map((r) => [0, 1, 2].map((k) => `<rect x="${10 + k * 39}" y="${37 + r * 19}" width="34" height="13" rx="4" fill="${r === 1 && k === 1 ? C.coral[1] : r === 2 && k === 2 ? C.amber[1] : "#d5e1e6"}"/>`).join("")).join("") }) + row(-26, 62, 14, [[40, "coral"], [66, "amber"], [92, "mint"], [118, "violet"]], 22, 30) + seal(-66, 66, 30, "mint", 25)],
  "data-empty": [420, 300, 210, 190, stage("aqua") + table(-58, -50, 24, "paper") + lens(22, 26, 40)],
  "vox-empty": [420, 300, 210, 190, stage("aqua") + row(-58, 40, 12, [[26, "paper"], [54, "violet"], [82, "paper"], [48, "violet"], [30, "paper"]], 16, 21) + sheet(8, 10, 34, 56, 66, lines(9, 11, [24, 36, 30], "#c3d2d8", 5, 12))],
  "vox-speak": [420, 300, 210, 190, stage("coral") + bubble(-66, -64, 34, 114, 80, "paper", lines(18, 20, [72, 50, 62], "#c3d2d8", 7, 16)) + row(0, 58, 40, [[24, "coral"], [52, "amber"], [34, "coral"]], 15, 21)],
  "vox-get": [420, 300, 210, 190, stage("violet") + box(-46, -46, 12, 92, 92, 34, "violet") + box(-32, -32, 54, 64, 64, 26, "mint") + disc(0, 0, 100, 24, 9, "amber", `<path d="M24 12v21M14 24l10 10 10-10" fill="none" stroke="${C.amber[3]}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>`)],
});
/**
 * Document Studio tool icons (t-<tool>.png): the group colour as the base, the kind of file as a sheet, and what the
 * tool does as a white symbol on a disc in front. Symbols are the Lucide shapes the interface already uses.
 */
Object.assign(C, { blue: ["#c9d8ff", "#7d9dff", "#4d70e8", "#1d3a99"], rose: ["#ffcde4", "#ff94c4", "#e05e9e", "#8a1c55"] });
const lucide = (name) => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../node_modules/lucide-react/dist/esm/icons", name + ".js"), "utf8");
  const list = JSON.parse(/createLucideIcon\("[^"]+",\s*(\[[\s\S]*\])\);/.exec(src)[1].replace(/(\w+):/g, '"$1":'));
  return list.map(([tag, a]) => "<" + tag + Object.entries(a).filter(([k]) => k !== "key").map(([k, v]) => ` ${k}="${v}"`).join("") + "/>").join("");
};
/** A round medal that faces the viewer, so the symbol stays readable at small sizes. Its edge gives it depth. */
const medal = (x, y, z, r, c, name) => {
  const id = "m" + ++uid, [t, a, b, d] = C[c], cx = n(X(x, y)), cy = n(Y(x, y, z)), k = (r * 1.2) / 24;
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2=".4" y2="1"><stop stop-color="${t}"/><stop offset=".45" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`
    + `<ellipse cx="${cx}" cy="${cy + r * 0.95}" rx="${r * 0.9}" ry="${r * 0.28}" fill="#06281a" opacity=".22" filter="url(#soft)"/>`
    + `<circle cx="${cx}" cy="${cy + 4}" r="${r}" fill="${d}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${r - 1.6}" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="1.6"/>`
    + `<g transform="translate(${cx - 12 * k} ${cy - 12 * k}) scale(${k})" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${lucide(name)}</g>`;
};
const DOC = {
  pdf: (z) => sheet(-46, -50, z, 74, 92, `<rect x="10" y="11" width="24" height="12" rx="4" fill="${C.coral[1]}"/>` + lines(10, 34, [52, 52, 40, 48], "#c3d2d8", 6, 13)),
  image: (z) => sheet(-48, -46, z, 84, 76, `<rect x="8" y="8" width="68" height="60" rx="6" fill="${C.aqua[0]}"/><path d="M10 66l20-26 14 15 10-10 20 21z" fill="${C.aqua[2]}"/><circle cx="58" cy="24" r="7" fill="${C.amber[1]}"/>`),
  office: (z) => sheet(-46, -50, z, 74, 92, `<rect x="10" y="11" width="24" height="12" rx="4" fill="${C.blue[1]}"/>` + lines(10, 34, [52, 52, 40, 48], "#c3d2d8", 6, 13)),
  html: (z) => sheet(-46, -50, z, 74, 92, `<path d="M24 30l-12 12 12 12M50 30l12 12-12 12" fill="none" stroke="${C.violet[2]}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` + lines(10, 66, [52, 36], "#c3d2d8", 6, 12)),
};
const GROUP = { organize: "aqua", optimize: "mint", convert: "violet", edit: "amber", security: "coral", sign: "ink", intel: "blue", image: "rose" };
// [tool, group, file kind, symbol]
const TOOL_ART = [
  ["organize", "organize", "pdf", "layout-grid"], ["merge", "organize", "pdf", "merge"], ["split", "organize", "pdf", "scissors"], ["extract", "organize", "pdf", "file-output"], ["delete", "organize", "pdf", "trash-2"], ["arrange", "organize", "pdf", "list-ordered"], ["rotate", "organize", "pdf", "rotate-cw"], ["duplicate", "organize", "pdf", "copy"], ["reverse", "organize", "pdf", "arrow-up-down"], ["insert", "organize", "pdf", "file-plus-2"], ["crop", "organize", "pdf", "crop"], ["resize", "organize", "pdf", "scaling"],
  ["compress", "optimize", "pdf", "minimize-2"], ["repair", "optimize", "pdf", "wrench"], ["flatten", "optimize", "pdf", "layers"], ["metadata", "optimize", "pdf", "eraser"], ["linearize", "optimize", "pdf", "zap"], ["inspect", "optimize", "pdf", "search-check"],
  ["pdf-docx", "convert", "pdf", "file-text"], ["pdf-xlsx", "convert", "pdf", "sheet"], ["pdf-pptx", "convert", "pdf", "presentation"], ["office-pdf", "convert", "office", "file-input"], ["pdf-image", "convert", "pdf", "image"], ["images-pdf", "convert", "image", "images"], ["html-pdf", "convert", "html", "code"], ["pdf-text", "convert", "pdf", "type"],
  ["annotate", "edit", "pdf", "pen-line"], ["watermark", "edit", "pdf", "droplet"], ["numbering", "edit", "pdf", "hash"], ["bookmarks", "edit", "pdf", "bookmark"],
  ["protect", "security", "pdf", "lock"], ["unlock", "security", "pdf", "lock-open"], ["redact", "security", "pdf", "eye-off"], ["mask", "security", "pdf", "scan-eye"], ["sensitive", "security", "pdf", "shield-alert"],
  ["sign", "sign", "pdf", "signature"], ["verify-signature", "sign", "pdf", "badge-check"], ["form-fill", "sign", "pdf", "text-cursor-input"], ["form-create", "sign", "pdf", "square-pen"], ["form-extract", "sign", "pdf", "table"],
  ["ocr", "intel", "pdf", "scan-text"], ["scan-fix", "intel", "pdf", "scan-line"], ["quality", "intel", "image", "focus"], ["classify", "intel", "pdf", "tags"], ["compare", "intel", "pdf", "git-compare"],
  ["img-compress", "image", "image", "minimize-2"], ["img-resize", "image", "image", "scaling"], ["img-crop", "image", "image", "crop"], ["img-rotate", "image", "image", "rotate-cw-square"], ["img-convert", "image", "image", "refresh-cw"], ["img-watermark", "image", "image", "droplet"], ["img-enhance", "image", "image", "sparkles"], ["img-upscale", "image", "image", "maximize-2"], ["img-blur", "image", "image", "eye-off"], ["img-stitch", "image", "image", "columns-2"], ["img-scan", "image", "image", "scan"], ["img-passport", "image", "image", "contact"],
  ["workflow", "organize", "pdf", "workflow"],
];
const toolIcons = {};
for (const [id, group, kind, symbol] of TOOL_ART) {
  const c = GROUP[group], front = c === "ink" ? "mint" : c;
  toolIcons["t-" + id] = base(c) + DOC[kind](22) + medal(30, 24, 40, 33, front, symbol);
}
/** Master Sync Studio: small workbooks flow into one master workbook with an SD (mint) and an ASD (amber) sheet tab. */
const cells = (w, d, cols, rows, head = C.mint[1]) => `<rect x="6" y="6" width="${w - 12}" height="${Math.max(6, d * 0.14)}" rx="3" fill="${head}"/>` + Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, k) => `<rect x="${6 + k * ((w - 12) / cols)}" y="${6 + d * 0.2 + r * ((d * 0.56) / rows)}" width="${(w - 12) / cols - 3}" height="${(d * 0.56) / rows - 3}" rx="2" fill="#d5e1e6"/>`).join("")).join("");
const book = (x, y, z, w, d, h = 9) => slab(x, y, z, w, d, h, "paper", { r: 10, art: cells(w, d, 3, 4) + `<rect x="8" y="${d - 13}" width="${w * 0.26}" height="8" rx="3" fill="${C.mint[2]}"/><rect x="${12 + w * 0.26}" y="${d - 13}" width="${w * 0.3}" height="8" rx="3" fill="${C.amber[2]}"/>` });
const small = (x, y, z, w = 36, d = 42, head = C.aqua[1]) => sheet(x, y, z, w, d, cells(w, d, 2, 3, head));
const pile = (x, y, z, head, n = 3, w = 40, d = 46) => Array.from({ length: n }, (_, i) => small(x, y, z + i * 8, w, d, i === n - 1 ? head : C.paper[1])).join("");
Object.assign(icons, {
  sync: base("aqua") + pile(-50, -50, 16, C.amber[1], 3, 34, 40) + book(-10, -12, 18, 58, 62, 16) + medal(-30, 34, 40, 16, "mint", "refresh-cw"),
});
Object.assign(scenes, {
  "sync-hero": [560, 380, 270, 250, shade(-96, -96, 210, 210, 44, 0.24) + slab(-108, -108, 0, 216, 216, 14, "aqua", { r: 46, art: `<rect x="13" y="13" width="190" height="190" rx="35" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" stroke-dasharray="3 10" stroke-linecap="round"/>` })
    + pile(-96, -96, 20, C.aqua[1], 4) + pile(-96, -36, 20, C.amber[1], 3) + pile(-36, -96, 20, C.mint[1], 2)
    + [0, 1].map((i) => slab(-44 + i * 12, -44 + i * 12, 16, 8, 8, 5, "mint", { r: 4 })).join("")
    + book(-18, -18, 20, 104, 104, 26) + medal(-74, 72, 34, 26, "mint", "refresh-cw")],
  "sync-empty": [420, 300, 210, 190, stage("aqua") + pile(-62, -60, 22, C.amber[1], 3) + book(-14, -16, 22, 70, 74, 18) + medal(-44, 46, 40, 20, "mint", "folder-sync")],
});
const wrap = (w, h, x, y, body, view) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${view}"><defs><filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter></defs><g transform="translate(${x} ${y})">${body}</g></svg>`;
const jobs = [];
// "node scripts/make-art.mjs tools" draws only the Document Studio tool icons and leaves the other files alone.
const onlyTools = process.argv[2] === "tools";
if (!onlyTools) {
  for (const [id, body] of Object.entries(icons)) jobs.push([id, wrap(512, 512, 100, 128, body, "4 11 192 192"), 192]);
  for (const [id, [w, h, x, y, body]] of Object.entries(scenes)) jobs.push([id, wrap(w * 2, h * 2, x, y, body, `0 0 ${w} ${h}`), w * (w > 500 ? 2 : 1.6)]);
}
for (const [id, body] of Object.entries(toolIcons)) jobs.push([id, wrap(512, 512, 100, 128, body, "4 11 192 192"), 128]);
// "node scripts/make-art.mjs <name>" draws only that picture, for example a new application icon.
const only = !onlyTools && process.argv[2];
for (const [id, svg, width] of jobs) if (!only || id === only) await sharp(Buffer.from(svg), { density: 144 }).resize({ width: Math.round(width), kernel: "lanczos3" }).png({ palette: false, compressionLevel: 9 }).toFile(path.join(out, id + ".png"));
const total = fs.readdirSync(out).reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0);
console.log(jobs.length + " images, " + Math.round(total / 1024) + " KB");
