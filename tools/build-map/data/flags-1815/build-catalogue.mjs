// One-off catalogue builder for the c. 1815 flags (spec 050 follow-up, rule D8). Not part of the build or the tests:
// it documents how `*.png` and `manifest.json` in this folder were produced (run from the repository root with
// `node tools/build-map/data/flags-1815/build-catalogue.mjs`; needs network access to Wikimedia Commons).
//
// For every entry: read the file metadata from the Commons API, REFUSE anything that is not Public domain or CC0 AND any file
// whose categories or templates carry a CC BY(-SA), GFDL, GPL, OGL or similar licence (a vector can be CC BY-SA while the
// API summary says "Public domain" because of an additional PD-old template on the old original), download
// a raster of the SVG, fit it into a 64 x 42 RGBA cell (contain, aspect preserved, transparent padding, area-averaged
// downscale) and record the SHA-256 of the committed PNG.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const here = dirname(fileURLToPath(import.meta.url));
const UA = 'mbrg-flag-catalogue/1.0 (historical flag catalogue build)';
const CELL_W = 64;
const CELL_H = 42;
/** Categories and templates of a Commons file that mean a licence other than Public domain / CC0. */
const NOT_FREE = /cc[- ]?by|cc[- ]?sa|gfdl|\bgpl\b|ogl|attribution|share ?alike|free art|copyrighted|fair use|non-?free/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** key -> Commons file, faction keys of world-1815 (SUBJECTO) and the documented c. 1815 use. */
const ENTRIES = [
  { key: 'aut', file: 'Flag of the Habsburg Monarchy.svg', name: 'Austrian Empire', factions: ['Austrian Empire'], period: '1804-1867', evidence: 'Black over yellow: the flag of the Austrian Empire (1804-1867), as stated in the Commons file description.' },
  { key: 'dnk', file: 'Flag of Denmark.svg', name: 'Denmark', factions: ['Denmark'], period: 'medieval-present', evidence: 'The Dannebrog, the Danish national flag in continuous use (document of 1219 onward); unchanged c. 1815.' },
  { key: 'fra', file: 'Flag of the Kingdom of France (1814-1830).svg', name: 'France (Bourbon Restoration)', factions: ['France'], period: '1814-1830', evidence: 'Plain white flag of the Restored Kingdom of France, 1814-1830 (the tricolour returned only for the Hundred Days).' },
  { key: 'sax', file: 'Flag of the Kingdom of Saxony (1815-1918).svg', name: 'Kingdom of Saxony', factions: ['Saxony'], period: '1815-1918', evidence: 'White over green, in use from 1815 (Commons file description: ratio 2:3, 1815-1935).' },
  { key: 'pap', file: 'Flag of the Papal States (1808-1870).svg', name: 'Papal States', factions: ['Papal States'], period: '1808-1870', evidence: 'Yellow and white flag of the Papal States, 1808-1870 (Commons file description).' },
  { key: 'rus', file: 'Naval ensign of Russia.svg', name: 'Russian Empire (St Andrew ensign)', factions: ['Russian Empire'], period: '1712-1917', evidence: 'St Andrew blue saltire on white, the Russian naval ensign from 1712 until 1917 (same design in the file).' },
  { key: 'ott', file: 'Flag of the Ottoman Empire (eight pointed star).svg', name: 'Ottoman Empire', factions: ['Ottoman Empire'], period: '1793-1844', evidence: 'Red flag with white crescent and eight-pointed star decreed in 1793 under Selim III; the five-pointed star dates from 1844.' },
  { key: 'gbr', file: 'Flag of the United Kingdom.svg', name: 'United Kingdom (Union Flag)', factions: ['United Kingdom', 'United Kingdom of Great Britain and Ireland'], period: '1801-present', evidence: 'The Union Flag in use since 1 January 1801 (Acts of Union 1800).' },
  { key: 'nld', file: 'Flag of the Netherlands.svg', name: 'Netherlands', factions: ['Netherlands', 'United Kingdom of Netherlands'], period: '1572-present', evidence: 'Red, white and blue tricolour, the Dutch flag since the 16th century and that of the United Kingdom of the Netherlands (1815). Commons uses the modern colour shades.' },
  { key: 'prt', file: 'Flag of Portugal 1707.svg', name: 'Portugal', factions: ['Portugal'], period: '1707-1816', evidence: 'White flag with the crowned royal arms of the Kingdom of Portugal, used from 1707 until the 1816 flag of the United Kingdom of Portugal, Brazil and the Algarves (Commons file description: reigns of Pedro II to Maria I); CC0 vector.' },
  { key: 'usa', file: 'Flag of the United States (1795-1818).svg', name: 'United States', factions: ['United States'], period: '1795-1818', evidence: 'Fifteen stars and fifteen stripes, in use from 1 May 1795 to 3 July 1818 (Commons file description).' },
  { key: 'eic', file: 'Flag of the British East India Company (1801).svg', name: 'British East India Company', factions: ['British East India Company'], period: '1801-1858', evidence: 'Striped flag with the 1801 Union canton, the Company flag from 1801 to 1858 (Commons file description).' },
  { key: 'mar', file: 'Flag of Morocco (1666–1915).svg', name: 'Morocco', factions: ['Morocco'], period: '1666-1915', evidence: 'Plain red flag of Morocco under the Alaouite dynasty, 1666-1915.' },
  { key: 'mrt', file: 'Flag of the Maratha Empire.svg', name: 'Maratha Confederacy', factions: ['Maratha Confederacy'], period: '18th-19th century', evidence: 'Saffron swallow-tailed bhagwa jhenda, the Maratha flag.' },
];

async function api(params) {
  const url = 'https://commons.wikimedia.org/w/api.php?format=json&' + new URLSearchParams(params);
  for (let k = 0; k < 6; k++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      await sleep(5000);
    }
  }
  throw new Error('Commons API unavailable');
}

const plain = (html) =>
  (html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Area-averaged (premultiplied alpha) downscale of RGBA into `w` x `h`. */
function downscale(png, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = (y * png.height) / h;
    const y1 = ((y + 1) * png.height) / h;
    for (let x = 0; x < w; x++) {
      const x0 = (x * png.width) / w;
      const x1 = ((x + 1) * png.width) / w;
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0);
          const weight = wx * wy;
          const at = (Math.min(sy, png.height - 1) * png.width + Math.min(sx, png.width - 1)) * 4;
          const alpha = png.data[at + 3] / 255;
          r += png.data[at] * alpha * weight;
          g += png.data[at + 1] * alpha * weight;
          b += png.data[at + 2] * alpha * weight;
          a += alpha * weight;
          area += weight;
        }
      }
      const to = (y * w + x) * 4;
      if (a > 0) {
        out[to] = Math.round(r / a);
        out[to + 1] = Math.round(g / a);
        out[to + 2] = Math.round(b / a);
        out[to + 3] = Math.round((a / area) * 255);
      }
    }
  }
  return out;
}

const manifest = [];
for (const entry of ENTRIES) {
  const title = 'File:' + entry.file;
  const info = await api({ action: 'query', prop: 'imageinfo|categories|templates', iiprop: 'url|size|sha1|timestamp|extmetadata', cllimit: 'max', tllimit: 'max', titles: title });
  const page = Object.values(info.query.pages)[0];
  const ii = page?.imageinfo?.[0];
  if (ii === undefined) throw new Error('missing on Commons: ' + title);
  const meta = ii.extmetadata ?? {};
  const licence = meta.LicenseShortName?.value ?? '';
  if (!/^(Public domain|CC0)/.test(licence)) throw new Error(`${title}: licence "${licence}" is not Public domain or CC0`);
  const tags = [...(page.categories ?? []).map((c) => c.title), ...(page.templates ?? []).map((c) => c.title)].filter((x) => NOT_FREE.test(x));
  if (tags.length > 0) throw new Error(`${title}: also carries a non-PD/CC0 licence (${tags.join(', ')})`);
  await sleep(1200);
  const res = await fetch('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(entry.file.replace(/ /g, '_')) + '?width=640', { headers: { 'User-Agent': UA } });
  if (res.status !== 200) throw new Error(`${title}: raster download ${res.status}`);
  const raster = PNG.sync.read(Buffer.from(await res.arrayBuffer()));
  const scale = Math.min(CELL_W / raster.width, CELL_H / raster.height);
  const w = Math.max(1, Math.min(CELL_W, Math.round(raster.width * scale)));
  const h = Math.max(1, Math.min(CELL_H, Math.round(raster.height * scale)));
  const fitted = downscale(raster, w, h);
  const cell = new PNG({ width: CELL_W, height: CELL_H });
  cell.data.fill(0);
  const left = Math.floor((CELL_W - w) / 2);
  const top = Math.floor((CELL_H - h) / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) cell.data[((top + y) * CELL_W + left + x) * 4 + c] = fitted[(y * w + x) * 4 + c];
  const bytes = PNG.sync.write(cell);
  mkdirSync(here, { recursive: true });
  writeFileSync(join(here, entry.key + '.png'), bytes);
  manifest.push({
    key: entry.key,
    factions: entry.factions,
    name: entry.name,
    file: entry.key + '.png',
    period: entry.period,
    evidence: entry.evidence,
    source: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(entry.file.replace(/ /g, '_')),
    sourceFile: title,
    sourceSha1: ii.sha1,
    sourceTimestamp: ii.timestamp,
    licence,
    licenceUrl: meta.LicenseUrl?.value ?? '',
    attribution: plain(meta.Artist?.value).slice(0, 200),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    width: CELL_W,
    height: CELL_H,
  });
  console.log(entry.key, licence, bytes.length);
  await sleep(1500);
}
writeFileSync(
  join(here, 'manifest.json'),
  JSON.stringify(
    {
      generated: new Date().toISOString().slice(0, 10),
      source: 'Wikimedia Commons (https://commons.wikimedia.org/); licence metadata from the Commons API',
      raster: { width: CELL_W, height: CELL_H, fit: 'contain, transparent padding, aspect preserved' },
      licenceAudit: 'licence summary Public domain/CC0 AND no CC BY(-SA), GFDL, GPL or OGL category or template on any file (Commons API categories and templates)',
      count: manifest.length,
      flags: manifest,
    },
    null,
    2,
  ) + '\n',
);
