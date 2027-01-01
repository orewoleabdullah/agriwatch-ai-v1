/**
 * Exports `public/og-preview.svg` -> `public/og-preview.png` (1200x630)
 * using Playwright or Sharp when available in the local environment.
 *
 * Usage:
 *   node scripts/generate-og-preview.mjs
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const svgPath = path.join(rootDir, 'public', 'og-preview.svg');
const pngPath = path.join(rootDir, 'public', 'og-preview.png');

if (!fs.existsSync(svgPath)) {
  console.error(`Missing source SVG: ${svgPath}`);
  process.exit(1);
}

const svgContent = fs.readFileSync(svgPath, 'utf8');

async function exportWithSharp() {
  const { default: sharp } = await import('sharp');
  await sharp(Buffer.from(svgContent))
    .resize(1200, 630, { fit: 'cover' })
    .png({ quality: 92, compressionLevel: 9 })
    .toFile(pngPath);
  console.log(`Generated ${pngPath} via sharp (1200x630).`);
}

function exportWithRsvgOrInkscape() {
  execFileSync('rsvg-convert', ['-w', '1200', '-h', '630', '-o', pngPath, svgPath], {
    stdio: 'inherit',
  });
  console.log(`Generated ${pngPath} via rsvg-convert (1200x630).`);
}

async function main() {
  try {
    await exportWithSharp();
    return;
  } catch {
    // Fallback to rsvg-convert if sharp is not installed
  }

  try {
    exportWithRsvgOrInkscape();
    return;
  } catch {
    console.error(
      'Unable to rasterize og-preview.svg automatically. Install `sharp` (`npm i -D sharp`) or `rsvg-convert` and re-run `node scripts/generate-og-preview.mjs`.'
    );
    process.exitCode = 1;
  }
}

void main();
