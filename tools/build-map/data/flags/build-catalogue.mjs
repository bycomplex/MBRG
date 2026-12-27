// Additions builder for the current-country flag catalogue (spec 052). It keeps the original 193 world-countries
// entries byte for byte and audits, rasterises and appends the official flags of countries and dependencies that the
// library region maps play but world-countries does not include. Run from the repository root:
//   node tools/build-map/data/flags/build-catalogue.mjs
// Metadata and rasters are cached in a temporary folder outside the repository; Wikimedia is queried in batches of at
// most 50 titles, one request at a time, honouring Retry-After, with a generic User-Agent (no names, e-mails or project
// name). A file is accepted only when its Commons licence summary is Public domain or CC0 and none of its categories
// or templates carries a CC BY/BY-SA, GFDL, GPL, OGL, attribution, share-alike, copyrighted, fair use or non-free tag.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const here = dirname(fileURLToPath(import.meta.url));
const UA = 'flag-catalogue-research/1.0';
const CELL_W = 64;
const CELL_H = 42;
const BATCH = 50;
const NOT_FREE = /cc[- ]?by|cc[- ]?sa|gfdl|\bgpl\b|ogl|attribution|share ?alike|free art|copyrighted|fair use|non-?free/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cacheDir = join(tmpdir(), 'flag-world-data', 'commons');
const rasterDir = join(cacheDir, 'rasters');
const metaDir = join(cacheDir, 'meta');
mkdirSync(rasterDir, { recursive: true });
mkdirSync(metaDir, { recursive: true });

/** Official flags added on 2026-12-27 (2026-12-27 review: official flags only; unofficial local flags stay out). */
const ADDITIONS = [
  { key: 'asm', faction: 'ASM', name: 'American Samoa', file: 'Flag of American Samoa.svg', qid: 'Q16641', evidence: 'Wikidata Q16641 (American Samoa) P41; official flag of American Samoa' },
  { key: 'bmu', faction: 'BMU', name: 'Bermuda', file: 'Flag of Bermuda.svg', qid: 'Q23635', evidence: 'Wikidata Q23635 (Bermuda) P41; official flag of Bermuda' },
  { key: 'cok', faction: 'COK', name: 'Cook Islands', file: 'Flag of the Cook Islands.svg', qid: 'Q26988', evidence: 'Wikidata Q26988 (Cook Islands) P41; official flag of the Cook Islands' },
  { key: 'gum', faction: 'GUM', name: 'Guam', file: 'Flag of Guam.svg', qid: 'Q16635', evidence: 'Wikidata Q16635 (Guam) P41; official flag of Guam' },
  { key: 'mco', faction: 'MCO', name: 'Monaco', file: 'Flag of Monaco.svg', qid: 'Q235', evidence: 'Wikidata Q235 (Monaco) P41; official national flag' },
  { key: 'mnp', faction: 'MNP', name: 'Northern Mariana Islands', file: 'Flag of the Northern Mariana Islands.svg', qid: 'Q16644', evidence: 'Wikidata Q16644 (Northern Mariana Islands) P41; official flag' },
  { key: 'nfk', faction: 'NFK', name: 'Norfolk Island', file: 'Flag of Norfolk Island.svg', qid: 'Q31057', evidence: 'Wikidata Q31057 (Norfolk Island) P41; official flag adopted under the Norfolk Island Flag and Public Seal Act 1979' },
  { key: 'niu', faction: 'NIU', name: 'Niue', file: 'Flag of Niue.svg', qid: 'Q34020', evidence: 'Wikidata Q34020 (Niue) P41; official flag of Niue' },
  { key: 'nru', faction: 'NRU', name: 'Nauru', file: 'Flag of Nauru.svg', qid: 'Q697', evidence: 'Wikidata Q697 (Nauru) P41; official national flag' },
  { key: 'pcn', faction: 'PCN', name: 'Pitcairn Islands', file: 'Flag of the Pitcairn Islands.svg', qid: 'Q35672', evidence: 'Wikidata Q35672 (Pitcairn Islands) P41; official flag of the Pitcairn Islands' },
  { key: 'pyf', faction: 'PYF', name: 'French Polynesia', file: 'Flag of French Polynesia.svg', qid: 'Q30971', evidence: 'Wikidata Q30971 (French Polynesia) P41; official flag adopted in 1984' },
  { key: 'shn', faction: 'SHN', name: 'Saint Helena', file: 'Flag of Saint Helena.svg', qid: 'Q34497', evidence: 'Wikidata Q34497 (Saint Helena island) P41; official flag of Saint Helena, adopted 1984 (the combined territory item Q192184 points at the Union Jack)' },
  { key: 'sxm', faction: 'SXM', name: 'Sint Maarten', file: 'Flag of Sint Maarten.svg', qid: 'Q26273', evidence: 'Wikidata Q26273 (Sint Maarten) P41; official flag of the constituent country' },
  { key: 'tuv', faction: 'TUV', name: 'Tuvalu', file: 'Flag of Tuvalu.svg', qid: 'Q672', evidence: 'Wikidata Q672 (Tuvalu) P41; official national flag' },
  { key: 'vat', faction: 'VAT', name: 'Vatican City', file: 'Flag of Vatican City (2023–present).svg', qid: 'Q237', evidence: 'Wikidata Q237 (Vatican City) P41; official flag of Vatican City (2023-present version)' },
  { key: 'vgb', faction: 'VGB', name: 'British Virgin Islands', file: 'Flag of the British Virgin Islands.svg', qid: 'Q25305', evidence: 'Wikidata Q25305 (British Virgin Islands) P41; official flag' },
];

const plain = (html) =>
  (html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function fetchWithRetry(url) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status === 429 || res.status === 503) {
      const retryAfter = Number(res.headers.get('retry-after') ?? 0);
      const wait = retryAfter > 0 ? retryAfter * 1000 : Math.min(120000, 5000 * 2 ** attempt);
      console.log(`HTTP ${res.status}, waiting ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      continue;
    }
    return res;
  }
  throw new Error('Commons unavailable after retries');
}

async function apiBatch(titleList) {
  const missing = [];
  const cached = new Map();
  for (const requested of titleList) {
    const file = join(metaDir, createHash('sha1').update(requested).digest('hex') + '.json');
    if (existsSync(file)) cached.set(requested, JSON.parse(readFileSync(file, 'utf8')));
    else missing.push(requested);
  }
  for (let start = 0; start < missing.length; start += BATCH) {
    const chunk = missing.slice(start, start + BATCH);
    const pages = new Map();
    let cont = {};
    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        prop: 'imageinfo|categories|templates',
        iiprop: 'user|url|size|sha1|timestamp|extmetadata',
        iiurlwidth: '640',
        cllimit: 'max',
        tllimit: 'max',
        redirects: '1',
        titles: chunk.join('|'),
        ...cont,
      });
      const res = await fetchWithRetry('https://commons.wikimedia.org/w/api.php?' + params);
      if (res.status !== 200) throw new Error(`Commons API ${res.status}`);
      const json = await res.json();
      for (const p of json.query?.pages ?? []) {
        const prev = pages.get(p.title) ?? {};
        pages.set(p.title, {
          ...prev,
          ...p,
          categories: [...(prev.categories ?? []), ...(p.categories ?? [])],
          templates: [...(prev.templates ?? []), ...(p.templates ?? [])],
        });
      }
      cont = {};
      for (const [k, v] of Object.entries(json.continue ?? {})) if (k !== 'continue') cont[k] = v;
      if (Object.keys(cont).length === 0) break;
      await sleep(300);
    }
    for (const requested of chunk) {
      const page = pages.get(requested) ?? null;
      const entry = { canonical: page?.title ?? requested, page };
      writeFileSync(join(metaDir, createHash('sha1').update(requested).digest('hex') + '.json'), JSON.stringify(entry));
      cached.set(requested, entry);
    }
    await sleep(300);
  }
  return cached;
}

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

function fitCell(raster) {
  const scale = Math.min(CELL_W / raster.width, CELL_H / raster.height);
  const w = Math.max(1, Math.min(CELL_W, Math.round(raster.width * scale)));
  const h = Math.max(1, Math.min(CELL_H, Math.round(raster.height * scale)));
  const fitted = downscale(raster, w, h);
  const cell = new PNG({ width: CELL_W, height: CELL_H });
  cell.data.fill(0);
  const left = Math.floor((CELL_W - w) / 2);
  const top = Math.floor((CELL_H - h) / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) cell.data[((top + y) * CELL_W + left + x) * 4 + c] = fitted[(y * w + x) * 4 + c];
  return PNG.sync.write(cell);
}

function rasterThumbUrl(title, ii) {
  const raw = ii.thumburl ?? ii.url ?? null;
  if (raw !== null) {
    const u = new URL(raw);
    if (u.hostname === 'thumb.wikimedia.org') return raw;
    const parts = u.pathname.split('/');
    if (parts.length >= 6 && parts[1] === 'wikipedia' && parts[2] === 'commons') {
      const name = parts[parts.length - 1];
      const suffix = /\.svg$/i.test(name) ? '.png' : '';
      return `https://thumb.wikimedia.org/wikipedia/commons/thumb/${parts[3]}/${parts[4]}/${name}/500px-${name}${suffix}`;
    }
  }
  return (
    'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(title.replace(/^File:/, '').replace(/ /g, '_')) + '?width=640'
  );
}

async function downloadRaster(title, thumbUrl) {
  const file = join(rasterDir, createHash('sha1').update(title).digest('hex') + '.png');
  if (existsSync(file)) return readFileSync(file);
  const res = await fetchWithRetry(thumbUrl ?? rasterThumbUrl(title, {}));
  if (res.status !== 200) throw new Error(`raster download ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  writeFileSync(file, bytes);
  await sleep(120);
  return bytes;
}

const manifestPath = join(here, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const existingKeys = new Set(manifest.flags.map((flag) => flag.key));
const pending = ADDITIONS.filter((entry) => !existingKeys.has(entry.key));
const titles = pending.map((entry) => 'File:' + entry.file.replace(/^File:/, ''));
const api = titles.length === 0 ? new Map() : await apiBatch(titles);
const added = [];
for (const entry of pending) {
  const requested = 'File:' + entry.file;
  const cached = api.get(requested);
  const page = cached?.page;
  const ii = page?.imageinfo?.[0];
  if (page === undefined || page === null || page.missing || ii === undefined) throw new Error(`${entry.key}: missing on Commons (${entry.file})`);
  const meta = ii.extmetadata ?? {};
  const licence = String(meta.LicenseShortName?.value ?? '').trim();
  if (!/^(Public domain|CC0)$/i.test(licence)) throw new Error(`${entry.key}: licence "${licence}" is not Public domain or CC0`);
  const allTags = [...(page.categories ?? []).map((c) => c.title), ...(page.templates ?? []).map((c) => c.title)];
  const badTags = allTags.filter((tag) => NOT_FREE.test(tag));
  if (badTags.length > 0) throw new Error(`${entry.key}: also carries ${badTags.slice(0, 4).join(', ')}`);
  const title = page.title ?? requested;
  const rasterBytes = await downloadRaster(title, rasterThumbUrl(title, ii));
  const raster = PNG.sync.read(rasterBytes);
  const bytes = fitCell(raster);
  writeFileSync(join(here, entry.key + '.png'), bytes);
  const canonical = title.replace(/^File:/, '');
  const attribution = (plain(meta.Artist?.value) || plain(meta.Credit?.value) || 'Wikimedia Commons').slice(0, 200);
  const licenceLabel = /^cc0$/i.test(licence) ? 'CC0' : 'Public domain';
  added.push({
    key: entry.key,
    faction: entry.faction,
    name: entry.name,
    file: entry.key + '.png',
    source: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent('File:' + canonical.replace(/ /g, '_')),
    sourceFile: 'File:' + canonical,
    licence: licenceLabel,
    licenceUrl: licenceLabel === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : (meta.LicenseUrl?.value ?? ''),
    attribution,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
    width: CELL_W,
    height: CELL_H,
  });
  console.log('OK', entry.key, licenceLabel, bytes.length, entry.evidence);
}
if (added.length > 0) {
  const flags = [...manifest.flags, ...added].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, count: flags.length, flags }, null, 2) + '\n');
}
console.log(`total ${manifest.flags.length + added.length} flags (added ${added.length})`);
