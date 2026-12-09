// Generates the Windows installer artwork from the app icon sources:
//
//   npm run icons        (runs this after make-icons.mjs)
//
// - icons/installer.ico: the app icon with a download badge, for Pomodairo_*-setup.exe
// - icons/installer/nsis-sidebar.bmp (164x314): Welcome and Finish pages of the .exe installer
// - icons/installer/nsis-header.bmp (150x57): header of the other .exe installer pages
// - icons/installer/wix-dialog.bmp (493x312): Welcome and Finish dialogs of the .msi
// - icons/installer/wix-banner.bmp (493x58): top banner of the other .msi dialogs
//
// Installers need 24-bit BMPs, so the SVGs are rendered with resvg and written as BMP here.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const icons = new URL("../src-tauri/icons/", import.meta.url);
const large = readFileSync(new URL("source/icon.svg", icons), "utf8");
const small = readFileSync(new URL("source/icon-small.svg", icons), "utf8");

const DARK = "#262626";
const RED = "#ee4f3b";
const UNLIT = "#333333";

/** Inner SVG markup (without the outer <svg> tag) of an icon source. */
const inner = (svg) => svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

const render = (svg, width) =>
  new Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true } }).render();

// ---- Installer icon: the app icon plus a download badge ---------------------------------

/** A light disc with a dark "download" arrow, bottom-right. `big` is for 16-32px. */
function badge(big) {
  const [cx, cy, r] = big ? [740, 740, 270] : [770, 770, 215];
  const s = r / 215; // arrow scale
  const p = (x, y) => `${cx + x * s} ${cy + y * s}`;
  return `
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="#f2f2f2" stroke="${DARK}" stroke-width="${36 * s}"/>
  <g fill="${DARK}">
    <rect x="${cx - 24 * s}" y="${cy - 120 * s}" width="${48 * s}" height="${130 * s}" rx="${12 * s}"/>
    <path d="M${p(-92, -12)} L${p(92, -12)} L${p(0, 82)} Z"/>
    <rect x="${cx - 110 * s}" y="${cy + 100 * s}" width="${220 * s}" height="${40 * s}" rx="${20 * s}"/>
  </g>`;
}

const withBadge = (svg, big) => svg.replace(/<\/svg>\s*$/, `${badge(big)}\n</svg>`);

/** ICO file with PNG-compressed entries (supported since Windows Vista). */
function ico(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

writeFileSync(
  new URL("installer.ico", icons),
  ico(
    [16, 24, 32, 48, 64, 256].map((size) => ({
      size,
      png: render(withBadge(size <= 32 ? small : large, size <= 32), size).asPng(),
    })),
  ),
);

// ---- Wizard images ---------------------------------------------------------------------

/** Seven-segment digits like the app's clock: lit segments in red, the rest faintly. */
function clock(text, x, y, h) {
  const w = h * 0.55, t = h * 0.12, gap = h * 0.22;
  const segs = {
    a: [t * 0.6, 0, w - t * 1.2, t],
    b: [w - t, t * 0.6, t, h / 2 - t * 0.9],
    c: [w - t, h / 2 + t * 0.3, t, h / 2 - t * 0.9],
    d: [t * 0.6, h - t, w - t * 1.2, t],
    e: [0, h / 2 + t * 0.3, t, h / 2 - t * 0.9],
    f: [0, t * 0.6, t, h / 2 - t * 0.9],
    g: [t * 0.6, h / 2 - t / 2, w - t * 1.2, t],
  };
  const lit = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };
  let out = "", cx = x;
  for (const ch of text) {
    if (ch === ":") {
      for (const dy of [0.3, 0.7]) out += `<circle cx="${cx + t / 2}" cy="${y + h * dy}" r="${t * 0.55}" fill="${RED}"/>`;
      cx += t + gap;
      continue;
    }
    for (const [name, [sx, sy, sw, sh]] of Object.entries(segs)) {
      const on = lit[ch].includes(name);
      out += `<rect x="${cx + sx}" y="${y + sy}" width="${sw}" height="${sh}" rx="${t / 2}" fill="${on ? RED : UNLIT}"/>`;
    }
    cx += w + gap;
  }
  return out;
}
const clockWidth = (text, h) => [...text].reduce((n, ch) => n + (ch === ":" ? h * 0.12 + h * 0.22 : h * 0.55 + h * 0.22), -h * 0.22);

/** The app icon placed at (x, y), `size` px wide. */
const icon = (svg, x, y, size) =>
  `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 1024 1024">${inner(svg)}</svg>`;

const font = `font-family="Segoe UI, Arial, sans-serif"`;

/** Dark branded panel, 164 wide: icon, "25:00" clock and the name. */
function panel(height) {
  const ch = 30, cw = clockWidth("25:00", ch);
  return `
  <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#303030"/><stop offset="1" stop-color="#1c1c1c"/>
  </linearGradient></defs>
  <rect width="164" height="${height}" fill="url(#bg)"/>
  ${icon(large, 30, 44, 104)}
  ${clock("25:00", (164 - cw) / 2, 176, ch)}
  <text x="82" y="250" text-anchor="middle" ${font} font-size="21" font-weight="600" fill="#ececec">Pomodairo</text>
  <text x="82" y="272" text-anchor="middle" ${font} font-size="11" fill="#9a9a9a">One pomodoro at a time</text>`;
}

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;

const art = {
  "nsis-sidebar.bmp": svg(164, 314, panel(314)),
  // Sits beside the page title on a white header: just the mark and the name.
  "nsis-header.bmp": svg(150, 57, `
    <rect width="150" height="57" fill="#ffffff"/>
    ${icon(large, 104, 10, 38)}
    <text x="98" y="34" text-anchor="end" ${font} font-size="15" font-weight="600" fill="${DARK}">Pomodairo</text>`),
  // The MSI's welcome/finish text is drawn on the right, so the art stays in the left 164px.
  "wix-dialog.bmp": svg(493, 312, `<rect width="493" height="312" fill="#ffffff"/>${panel(312)}`),
  // The MSI draws page titles over the left of the banner: keep it white there.
  "wix-banner.bmp": svg(493, 58, `
    <rect width="493" height="58" fill="#ffffff"/>
    ${icon(large, 441, 9, 40)}`),
};

/** 24-bit BMP (bottom-up, rows padded to 4 bytes) from resvg's RGBA pixels, over white. */
function bmp(image) {
  const { width, height } = image;
  const rgba = image.pixels;
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * height);
  out.write("BM", 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, a = rgba[i + 3] / 255;
      const o = 54 + (height - 1 - y) * row + x * 3;
      const mix = (c) => Math.round(c * a + 255 * (1 - a));
      out[o] = mix(rgba[i + 2]);
      out[o + 1] = mix(rgba[i + 1]);
      out[o + 2] = mix(rgba[i]);
    }
  }
  return out;
}

const dir = new URL("installer/", icons);
mkdirSync(dir, { recursive: true });
for (const [name, source] of Object.entries(art)) {
  const width = Number(source.match(/width="(\d+)"/)[1]);
  writeFileSync(new URL(name, dir), bmp(render(source, width)));
}
console.log("Installer artwork regenerated.");
