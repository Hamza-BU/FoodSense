// Generates the app icons from assets/icon.svg. Run with `npm run icons`
// after editing the SVG, and commit the results.
//
// Outputs:
//   public/icons/icon-192.png           manifest icon (purpose "any")
//   public/icons/icon-512.png           manifest icon (purpose "any")
//   public/icons/icon-maskable-512.png  manifest icon (purpose "maskable"):
//                                       artwork shrunk into the central 80%
//                                       safe zone, full-bleed background
//   src/app/apple-icon.png              180×180 apple-touch-icon (Next file convention)
//   src/app/icon.svg                    SVG favicon for modern browsers (Next file convention)
//   src/app/favicon.ico                 16/32/48 px favicon (PNG-in-ICO)
//   public/icons/badge-96.png           notification badge (from assets/badge.svg):
//                                       white silhouette on transparent

import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, "assets/icon.svg");
const BACKGROUND = "#ffffff";
/** Maskable icons may be cropped to a circle of 80% diameter; keep the art inside it. */
const MASKABLE_ART_SCALE = 0.75;

const svg = await readFile(source);
const badgeSvg = await readFile(resolve(root, "assets/badge.svg"));

/** The SVG rendered as a square PNG buffer. */
function render(size) {
  return sharp(svg, { density: Math.ceil((72 * size) / 512) * 2 })
    .resize(size, size)
    .flatten({ background: BACKGROUND })
    // RGBA: PNGs inside favicon.ico must have an alpha channel.
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function write(relativePath, buffer) {
  const path = resolve(root, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, buffer);
  console.log(`  ${relativePath}`);
}

async function maskable(size) {
  const art = Math.round(size * MASKABLE_ART_SCALE);
  const offset = Math.round((size - art) / 2);
  return sharp({
    create: { width: size, height: size, channels: 4, background: BACKGROUND },
  })
    .composite([{ input: await render(art), left: offset, top: offset }])
    .flatten({ background: BACKGROUND })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** An .ico file holding PNG images (supported by every current browser). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // palette colours
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

/** The badge keeps its transparency (Android only uses its alpha channel). */
function renderBadge(size) {
  return sharp(badgeSvg, { density: Math.ceil((72 * size) / 512) * 2 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

console.log("Generating icons from assets/icon.svg:");
await write("public/icons/icon-192.png", await render(192));
await write("public/icons/icon-512.png", await render(512));
await write("public/icons/icon-maskable-512.png", await maskable(512));
await write("src/app/apple-icon.png", await render(180));
await copyFile(source, resolve(root, "src/app/icon.svg"));
console.log("  src/app/icon.svg");
const favicons = await Promise.all(
  [16, 32, 48].map(async (size) => ({ size, data: await render(size) })),
);
await write("src/app/favicon.ico", ico(favicons));
await write("public/icons/badge-96.png", await renderBadge(96));
