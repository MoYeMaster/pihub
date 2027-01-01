// Generates every PigHub logo asset (web favicon and PWA icons, desktop app icon source, macOS app icon art and
// menu-bar symbol, Windows package logos) from the one cell list below: the same cells PiMark draws inline
// (apps/roam/src/api/v1/web/pi-mark.ts). Run from the repo root: node design/pighub/gen-assets.cjs
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "../..");

// One grid unit is one block of pi's 4x4 pixel mark; the pig ears rise 0.25 above it, so the mark is 4 x 4.25.
const TOP = -0.25;
const BOTTOM = 4;
const LEFT = 0;
const RIGHT = 4;
const WIDTH = RIGHT - LEFT;
const HEIGHT = BOTTOM - TOP;

const COLORS = {
  ear: "#f9bcb9",
  head: "#f7a29d",
  stem: "#ff94c4",
  i: "#ffb7dc",
  snout: "#fde0da",
  nostril: "#b34a68",
  eye: "#1b1b1b",
};

// [x, y, width, height, color]
const CELLS = [
  [0.25, -0.25, 0.75, 0.25, "ear"],
  [2, -0.25, 0.75, 0.25, "ear"],
  [0, 0, 3, 1, "head"],
  [2, 1, 1, 1, "head"],
  [0, 1, 1, 3, "stem"],
  [1, 2, 1, 1, "stem"],
  [3, 2, 1, 2, "i"],
  [0.25, 0.125, 0.25, 0.25, "eye"],
  [2.5, 0.125, 0.25, 0.25, "eye"],
  [1, 0.625, 1, 0.25, "snout"],
  [1.125, 0.5, 0.75, 0.5, "snout"],
  [1.28125, 0.625, 0.1875, 0.25, "nostril"],
  [1.53125, 0.625, 0.1875, 0.25, "nostril"],
];

const n = (v) => +v.toFixed(4);

/** The mark's rects on a square canvas `pixels` wide whose mark is `inner` tall, centred; `monochrome` paints one colour. */
function rects(pixels, inner, opts = {}) {
  const unit = inner / HEIGHT;
  const tx = (pixels - WIDTH * unit) / 2;
  const ty = (pixels - inner) / 2 - TOP * unit;
  return CELLS.map(
    ([x, y, w, h, color]) =>
      `  <rect x="${n((x - LEFT) * unit + tx)}" y="${n((y - TOP) * unit + ty)}" width="${n(w * unit)}" height="${n(h * unit)}" fill="${opts.monochrome ?? COLORS[color]}"/>`,
  ).join("\n");
}

/** A square pixel canvas `pixels` wide with the mark `inner` tall (and an optional plate colour). */
function canvasSvg(pixels, inner, opts = {}) {
  const bg = opts.background ? `  <rect x="0" y="0" width="${pixels}" height="${pixels}" fill="${opts.background}"/>\n` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pixels} ${pixels}" shape-rendering="crispEdges">\n${bg}${rects(pixels, inner, opts)}\n</svg>\n`;
}

async function writePng(out, svg) {
  const file = path.join(ROOT, out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(Buffer.from(svg), { density: 72 }).png({ compressionLevel: 9 }).toFile(file);
}

/** Writes a multi-size .ico (Vista+ PNG payloads): each size rendered from `opts` with art `232/256` of the square. */
async function writeIco(out, sizes, opts = {}) {
  const images = [];
  for (const size of sizes) {
    const svg = canvasSvg(size, (size * 232) / 256, opts);
    images.push({ size, png: await sharp(Buffer.from(svg), { density: 72 }).png().toBuffer() });
  }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + 16 * images.length;
  images.forEach(({ size, png }, i) => {
    const at = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, at);
    dir.writeUInt8(size >= 256 ? 0 : size, at + 1);
    dir.writeUInt8(0, at + 2);
    dir.writeUInt8(0, at + 3);
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(png.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  fs.writeFileSync(path.join(ROOT, out), Buffer.concat([header, dir, ...images.map((i) => i.png)]));
}

async function main() {
  // --- Web page: favicon (tight, transparent) and PWA/touch icons (dark plate, the mark at half the width) ---
  const tightCells = CELLS.map(
    ([x, y, w, h, color]) => `  <rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${COLORS[color]}"/>`,
  ).join("\n");
  const tight = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LEFT} ${TOP} ${WIDTH} ${HEIGHT}" shape-rendering="crispEdges">\n${tightCells}\n</svg>\n`;
  fs.writeFileSync(path.join(ROOT, "apps/roam/src/web/public/icons/favicon.svg"), tight);
  const plate = { background: "#151413" };
  for (const [file, size] of [
    ["apps/roam/src/web/public/icons/apple-touch-icon.png", 180],
    ["apps/roam/src/web/public/icons/icon-192.png", 192],
    ["apps/roam/src/web/public/icons/icon-512.png", 512],
  ]) {
    // The mark's width is half the square: 4 units to size/2, so its height (4.25 units) is size * 4.25 / 8.
    await writePng(file, canvasSvg(size, (size * HEIGHT) / 8, plate));
  }

  // --- Desktop (Tauri): one 1024 square source; `tauri icon` writes src-tauri/icons from it ---
  await writePng("design/pighub/out/app-icon-1024.png", canvasSvg(1024, (1024 * HEIGHT) / 8, plate));

  // --- macOS app icon (Icon Composer layers): 560 x 560, transparent, the mark fitted to the square ---
  const macSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="560" viewBox="0 0 560 560" shape-rendering="crispEdges">\n${rects(
    560,
    560,
  )}\n</svg>\n`;
  for (const variant of ["AppIcon.icon", "AppIconDev.icon"]) {
    fs.writeFileSync(path.join(ROOT, "apps/roam-mac/App", variant, "Assets/pi-logo.svg"), macSvg);
  }

  // --- macOS menu bar symbol (monochrome template): same grid scale as before, one grid unit 18.7 units ---
  const UNIT = 18.7;
  const X0 = 4.675;
  const CENTER_Y = -35.5;
  const top = CENTER_Y - (HEIGHT * UNIT) / 2;
  const symbolPath = CELLS.map(([x, y, w, h]) => {
    const x1 = X0 + (x - LEFT) * UNIT;
    const x2 = X0 + (x + w - LEFT) * UNIT;
    const y1 = top + (y - TOP) * UNIT;
    const y2 = top + (y + h - TOP) * UNIT;
    return `M${n(x1)} ${n(y1)}H${n(x2)}V${n(y2)}H${n(x1)}V${n(y1)}Z`;
  }).join("");
  const symbolFile = path.join(ROOT, "apps/roam-mac/PiKit/Sources/Resources/Assets.xcassets/pi.logo.symbolset/pi.logo.svg");
  const symbolOld = fs.readFileSync(symbolFile, "utf8");
  const symbolNew = symbolOld
    .replace(
      /<!-- The Pi logo's monochrome mark[\s\S]*?-->/,
      `<!-- The PigHub mark (the pixel pi with pig ears, snout and eyes: apps/roam/src/api/v1/web/pi-mark.ts) as a custom
symbol for the window bar's Home (PageHistory.swift): centred on the cap height as square.fill is, scaled to one grid
unit 18.7 units, the 4 x 4.25 grid with margins of 4.675 units. The bar draws that 16 points tall at whole points, each
cell 4 points, so the pixel mark stays sharp at 1x and 2x. The same artwork in every variant: the mark has no weights. -->`,
    )
    .replace(/^   <path d="[^"]*"\/>\n   <path d="[^"]*"\/>$/gm, `   <path d="${symbolPath}"/>`);
  fs.writeFileSync(symbolFile, symbolNew);

  // --- Windows package logos (apps/roam-windows/Package/logos.sh, done here with sharp: no ImageMagick on this
  // machine). Art fills 232/256 of each square, as the shell script did. public: the colours; dev: the greys per form.
  const variants = [
    { logos: "apps/roam-windows/Package/Assets/public", ico: "apps/roam-windows/Pi/Assets/Pi.ico", grey: false },
    { logos: "apps/roam-windows/Package/Assets/dev", ico: "apps/roam-windows/Pi/Assets/PiDev.ico", grey: true },
  ];
  const winLogo = (file, pixels, monochrome) => writePng(file, canvasSvg(pixels, (pixels * 232) / 256, monochrome ? { monochrome } : {}));
  for (const variant of variants) {
    const plated = variant.grey ? "#8a8a8a" : undefined;
    const unplated = variant.grey ? "#c8c8c8" : undefined;
    const light = variant.grey ? "#5c5c5c" : undefined;
    for (const scale of [100, 200, 400]) {
      await winLogo(`${variant.logos}/Square44x44Logo.scale-${scale}.png`, (44 * scale) / 100, plated);
      await winLogo(`${variant.logos}/Square150x150Logo.scale-${scale}.png`, (150 * scale) / 100, plated);
      await winLogo(`${variant.logos}/StoreLogo.scale-${scale}.png`, (50 * scale) / 100, plated);
    }
    for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
      await winLogo(`${variant.logos}/Square44x44Logo.targetsize-${size}.png`, size, plated);
      await winLogo(`${variant.logos}/Square44x44Logo.targetsize-${size}_altform-unplated.png`, size, unplated);
      await winLogo(`${variant.logos}/Square44x44Logo.targetsize-${size}_altform-lightunplated.png`, size, light);
    }
    await writeIco(variant.ico, [256, 64, 48, 40, 32, 24, 20, 16], plated ? { monochrome: plated } : {});
  }

  console.log("assets written");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
