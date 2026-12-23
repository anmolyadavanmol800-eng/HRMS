import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const logoPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'logo.jpg');
let cached;

/** Company logo bytes for PDFs, or null if the file is missing (PDFs then print text only). */
export function getLogoBuffer() {
  if (cached === undefined) {
    try {
      cached = fs.readFileSync(logoPath);
    } catch {
      cached = null;
    }
  }
  return cached;
}

/** Draws the logo at (x, y) with the given size; never throws. */
export function drawLogo(doc, x, y, size = 48) {
  const buf = getLogoBuffer();
  if (!buf) return false;
  try {
    doc.image(buf, x, y, { width: size, height: size });
    return true;
  } catch {
    return false;
  }
}

const readAsset = (name) => {
  try {
    return fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', name));
  } catch {
    return null;
  }
};
const watermarkLogo = readAsset('watermark-logo.png');
const watermarkStamp = readAsset('watermark-stamp.png');

/** Faint company board (name + GSTIN) centred behind the page. Call before any text. Never throws. */
export function drawWatermark(doc) {
  if (!watermarkLogo) return;
  try {
    const { width, height } = doc.page;
    const w = 380;
    doc.save();
    doc.opacity(0.09);
    doc.image(watermarkLogo, (width - w) / 2, height / 2 - 150, { width: w });
    doc.restore();
  } catch {
    /* a missing or broken image must never block a payslip */
  }
}

/** Company stamp with signature, right-aligned to the page margin at the given top and height. Never throws. */
export function drawStamp(doc, top, height) {
  if (!watermarkStamp || height < 30) return;
  try {
    const w = height * (2723 / 1324);
    doc.save();
    doc.opacity(0.9);
    doc.image(watermarkStamp, doc.page.width - 55 - w, top, { width: w });
    doc.restore();
  } catch {
    /* ignore */
  }
}
