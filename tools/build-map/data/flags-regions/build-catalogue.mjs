// Offline builder for the regional flag catalogue (spec 052 T4.9). Not part of the build or the tests: it documents
// how the `*.png` files and `manifest.json` in this folder are produced. Run from anywhere:
//   node tools/build-map/data/flags-regions/build-catalogue.mjs
//
// Every candidate comes from `sources.json` (Wikidata item and its P41 flag image, or an explicit omission reason).
// The Commons API metadata for up to 50 titles is read in one request at a time, respecting Retry-After, with a generic
// User-Agent (no user data, no project name); raw replies and downloaded rasters are cached in a temporary folder
// outside the repository (`os.tmpdir()/flag-regions-data/commons` by default). A file is accepted when its licence
// summary is Public domain, CC0, CC BY or CC BY-SA (not NC/ND) AND, for PD/CC0, no category or template carries another
// licence, and for CC BY/BY-SA no category or template carries NC/ND, OGL, GPL, copyrighted, fair use or a custom
// attribution restriction. Files missing an eligible licence are left out and recorded in `omitted`.
// Each SVG/PNG is rasterised by Commons through the API's 640 px thumbnail URL (`iiurlwidth=640`; the API may return a
// standard larger bucket), fitted into a 64 x 42 RGBA cell (contain, aspect preserved, transparent padding, area-averaged
// downscale), reduced to at most 160 colours with a median cut when needed and written as `<key>.png`.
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
// For CC BY/BY-SA files, CC-BY-SA and GFDL tags are the selected licence itself (often dual-licensed); only licences
// with extra restrictions or unknown custom attribution terms are refused.
const EXTRA_RESTRICTIONS = /cc[- ]?by[- ]?(?:nc|nd)|non ?commercial|no ?deriv|\bgpl\b|\bk?ogl\b|free art|copyrighted|fair use|non-?free|\/attribution\b/i;
// Audited user attribution templates (2026-12-27): User:Tom-L/attribution is only a link to the author and a category,
// with no condition; User:Heraldry/Attribution says the file may be shared and derived if the author is attributed, an
// attribution-only condition compatible with the catalogue credits page (no NC/ND/share-alike/extra restriction).
const HERALDRY_ATTRIBUTION = 'user:heraldry/attribution';
const PLAIN_AUTHOR_TEMPLATE = 'user:tom-l/attribution';
const SUPPORTED_CC_VERSIONS = new Set(['1.0', '2.0', '2.5', '3.0', '4.0']);

const ccLicence = (family, version) => ({
  label: `${family}-${version}`,
  cc: true,
  licenceUrl: `https://creativecommons.org/licenses/${family === 'CC-BY' ? 'by' : 'by-sa'}/${version}/`,
});

/** Canonical manifest licence of a Commons summary: PD/CC0 keep their old label; CC BY/BY-SA become `CC-BY[-SA]-x.y`. */
function licenceOf(summary) {
  const text = summary.trim();
  if (/^Public domain/i.test(text)) return { label: 'Public domain', cc: false };
  if (/^CC0/i.test(text)) return { label: 'CC0', cc: false };
  const match = /^CC[ -]BY(?:[ -](SA))?[ -](\d(?:\.\d)?)(?:[ -][a-z]{2,3})?$/i.exec(text);
  if (match === null || !SUPPORTED_CC_VERSIONS.has(match[2])) return null;
  return ccLicence(match[1] === undefined ? 'CC-BY' : 'CC-BY-SA', match[2]);
}

/**
 * Files may carry a PD template for an old design next to the CC BY/BY-SA licence of the modern drawing, and the API
 * summary then reports "Public domain". Look for the CC version in the categories and templates, preferring plain CC BY
 * over CC BY-SA and the newest supported version. Returns undefined when no attribution licence is named there.
 */
function ccLicenceFromTags(tags) {
  const plain = new Set();
  const shareAlike = new Set();
  for (const tag of tags) {
    const text = tag.toLowerCase().replace(/[_]+/g, ' ');
    for (const match of text.matchAll(/\bcc[- ]?by(?:[- ]?(sa))?[- ]?(\d(?:\.\d)?)/gi)) {
      if (!SUPPORTED_CC_VERSIONS.has(match[2])) continue;
      (match[1] === undefined ? plain : shareAlike).add(match[2]);
    }
  }
  const newest = (versions) => [...versions].sort((a, b) => Number(b) - Number(a))[0];
  const plainVersion = newest(plain);
  if (plainVersion !== undefined) return ccLicence('CC-BY', plainVersion);
  const saVersion = newest(shareAlike);
  return saVersion === undefined ? undefined : ccLicence('CC-BY-SA', saVersion);
}
const cacheDir = join(tmpdir(), 'flag-regions-data', 'commons');
const rasterDir = join(cacheDir, 'rasters');
const metaDir = join(cacheDir, 'meta');
mkdirSync(rasterDir, { recursive: true });
mkdirSync(metaDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sources = JSON.parse(readFileSync(join(here, 'sources.json'), 'utf8'));
const plain = (html) =>
  (html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bull: '•' };
const decodeEntities = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (all, entity) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? all;
  });

/** Visible author text without HTML, citation markers, permission tails or wiki boilerplate. */
function cleanAuthor(raw) {
  let text = String(raw ?? '');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/<ref\b[^>]*\/>/gi, ' ');
  text = text.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, ' ');
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, ' ');
  text = text.replace(/<\/?(?:p|div|li|ul|ol|tr|td|th|table|hr|blockquote)[^>]*>/gi, ' ');
  text = text.replace(/<[^>]*>/g, '');
  text = text.replace(/<\/?[a-z][^>]*>/gi, '');
  text = text.replace(/\s+/g, ' ').trim();
  text = text.replace(/\[\s*\d+\s*\]/g, ' ');
  text = text.replace(/\s*,?\s*\bown work\b/gi, ' ');
  text = text.replace(/\biThe source code of this SVG/gi, 'The source code of this SVG');
  text = text.replace(/\s*The source code of this SVG is valid\s*\.?/gi, ' ');
  text = text.replace(/\s*This W3C-unspecified vector image was created with [^.]+\.?/gi, ' ');
  text = text.replace(/\s*This vector image was created with [^.]+\.?/gi, ' ');
  text = text.replace(/\s*This image was created with [^.]+\.?/gi, ' ');
  text = text.replace(/\s+with Inkscape\b/gi, ' ');
  text = text.replace(/\s*\bby v\b/gi, ' ');
  text = text.replace(/\s*Autorizaci[oó]n:\s*[\s\S]*$/i, ' ');
  text = text.replace(/\s*\(this image was originally loaded[\s\S]*$/i, ' ');
  text = text.replace(/\s*\.?\s*Base:\s*.*$/i, ' ');
  text = text.replace(/https?:\/\/\S+/gi, ' ');
  text = text.replace(/\s*,?\s*(?:de\s+)?direcci[oó]n\b[^.]*\.?/gi, '');
  text = text.replace(/\s*\(of code\)/gi, ' ');
  text = text.replace(/\s*\([^()]*\bUser(?:\s+talk)?:[^()]*\)/gi, ' ');
  text = text.replace(/\b(?:[a-z]{2}:)?User(?:\s+talk)?:\s*/gi, '');
  text = text.replace(/\s*\(talk(?:\s*·\s*contribs)?\)/gi, ' ');
  text = text.replace(/\s*\btalk\s*-\s*gallery\s*-\s*wikipedia\b/gi, ' ');
  text = text.replace(/\s*\([Dd][•·]\s*[A-Z]{2}\)/g, '');
  text = text.replace(/\bFile:[\w .-]+\.(?:svg|png|jpe?g|gif):\s*/gi, '');
  text = text.replace(/\b[\w.-]+\.(?:svg|png|jpe?g|gif):\s*\*?\s*/gi, '');
  text = text.replace(/\s*\(Image:[^)]*\)/gi, ' ');
  text = text.replace(/^diese Datei:\s*/i, '').replace(/^this file:\s*/i, '');
  text = text.replace(/\s+([,.;:)]+)/g, '$1').replace(/\(\s+/g, '(').replace(/\s+/g, ' ').trim();
  text = text.replace(/[.,;:\s\u2026]+$/g, '');
  while ((text.match(/\(/g)?.length ?? 0) < (text.match(/\)/g)?.length ?? 0)) text = text.replace(/\)([^)]*)$/, '$1').trim();
  text = text.replace(/\s+([,.;:)]+)/g, '$1').replace(/\(\s+/g, '(').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 4; i++) text = text.replace(/(\bderivative work:\s*[^,;]+?)(?:\s+\1(?=\s*$|$))$/i, '$1');
  text = text.replace(/(\bderivative work:\s*.+?)(?:\s+derivative work:\s*\1)+$/i, '$1');
  return text;
}
const usableAuthor = (text) => text.length >= 2 && !/^(?:wikimedia commons|unknown|own work|self[- ]published work|author unknown|desconocido)\b/i.test(text);
/** Caps at 200 characters on a word boundary, so no name is cut in the middle of a word. */
function capAuthor(text, max = 200) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return (at > 0 ? cut.slice(0, at) : cut).replace(/[.,;:\s]+$/g, '');
}
/** Author shown in the credits and provenance: Attribution-required files get clean text and the uploader fallback. */
function attributionOf(licenceInfo, meta, ii) {
  if (!licenceInfo.cc) return (plain(meta.Artist?.value) || plain(meta.Credit?.value) || 'Wikimedia Commons').slice(0, 200);
  for (const raw of [meta.Artist?.value, meta.Attribution?.value]) {
    const cleaned = cleanAuthor(raw);
    if (usableAuthor(cleaned)) return capAuthor(cleaned);
  }
  return capAuthor(cleanAuthor(ii.user ?? '') || 'Wikimedia Commons');
}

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
  const cached = new Map();
  const missing = [];
  for (const requested of titleList) {
    const file = join(metaDir, createHash('sha1').update(requested).digest('hex') + '.json');
    if (existsSync(file)) cached.set(requested, JSON.parse(readFileSync(file, 'utf8')));
    else missing.push(requested);
  }
  for (let start = 0; start < missing.length; start += BATCH) {
    const chunk = missing.slice(start, start + BATCH);
    const pages = new Map();
    const redirects = new Map();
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
      for (const n of json.query?.normalized ?? []) redirects.set(n.from, n.to);
      for (const r of json.query?.redirects ?? []) redirects.set(r.from, r.to);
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
    const resolve = (title) => {
      let current = title;
      for (let i = 0; i < 5; i++) {
        const next = redirects.get(current);
        if (next === undefined) break;
        current = next;
      }
      return current;
    };
    for (const requested of chunk) {
      const canonical = resolve(requested);
      const page = pages.get(canonical) ?? null;
      const entry = { canonical, page };
      const file = join(metaDir, createHash('sha1').update(requested).digest('hex') + '.json');
      writeFileSync(file, JSON.stringify(entry));
      cached.set(requested, entry);
    }
    await sleep(300);
  }
  const pages = [];
  const redirects = [];
  const seen = new Set();
  for (const requested of titleList) {
    const entry = cached.get(requested);
    if (entry === undefined) continue;
    if (entry.canonical !== requested) redirects.push([requested, entry.canonical]);
    if (entry.page !== null) {
      if (!seen.has(entry.canonical)) {
        seen.add(entry.canonical);
        pages.push({ ...entry.page, title: entry.canonical });
      }
    } else if (!seen.has('missing:' + entry.canonical)) {
      seen.add('missing:' + entry.canonical);
      pages.push({ title: entry.canonical, missing: true });
    }
  }
  return { pages, redirects };
}

function resolveTitle(title, redirects) {
  let current = title;
  const map = new Map(redirects);
  for (let i = 0; i < 5; i++) {
    const next = map.get(current);
    if (next === undefined) break;
    current = next;
  }
  return current;
}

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

const MAX_COLORS = 160;

/** Median-cut palette of at most `maxColors` RGBA colours, weighted by pixel count. */
function medianCut(png, maxColors) {
  const counts = new Map();
  for (let i = 0; i < png.data.length; i += 4) {
    const key = (png.data[i] << 24) | (png.data[i + 1] << 16) | (png.data[i + 2] << 8) | png.data[i + 3];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let boxes = [[...counts.entries()].map(([key, count]) => ({ r: (key >>> 24) & 255, g: (key >>> 16) & 255, b: (key >>> 8) & 255, a: key & 255, count }))];
  while (boxes.length < maxColors) {
    let best = -1;
    let bestRange = 0;
    let bestAxis = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length <= 1) continue;
      for (const axis of ['r', 'g', 'b', 'a']) {
        let lo = 255;
        let hi = 0;
        for (const p of box) {
          if (p[axis] < lo) lo = p[axis];
          if (p[axis] > hi) hi = p[axis];
        }
        const range = (hi - lo) * (axis === 'a' ? 0.5 : 1);
        if (range > bestRange) {
          bestRange = range;
          best = i;
          bestAxis = axis;
        }
      }
    }
    if (best < 0 || bestRange === 0) break;
    const box = boxes.splice(best, 1)[0].sort((a, b) => a[bestAxis] - b[bestAxis]);
    let total = 0;
    for (const p of box) total += p.count;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < box.length - 1; i++) {
      acc += box[i].count;
      if (acc >= total / 2) {
        split = i + 1;
        break;
      }
    }
    boxes.push(box.slice(0, split), box.slice(split));
  }
  const palette = boxes.map((box) => {
    let r = 0, g = 0, b = 0, a = 0, w = 0;
    for (const p of box) {
      r += p.r * p.count;
      g += p.g * p.count;
      b += p.b * p.count;
      a += p.a * p.count;
      w += p.count;
    }
    return [Math.round(r / w), Math.round(g / w), Math.round(b / w), Math.round(a / w)];
  });
  const out = Buffer.from(png.data);
  for (let i = 0; i < png.data.length; i += 4) {
    let best = palette[0];
    let bestDistance = Infinity;
    for (const p of palette) {
      const dr = png.data[i] - p[0];
      const dg = png.data[i + 1] - p[1];
      const db = png.data[i + 2] - p[2];
      const da = png.data[i + 3] - p[3];
      const distance = dr * dr * 0.3 + dg * dg * 0.6 + db * db * 0.1 + da * da * 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = p;
      }
    }
    out[i] = best[0];
    out[i + 1] = best[1];
    out[i + 2] = best[2];
    out[i + 3] = best[3];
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
  const unique = new Set();
  for (let i = 0; i < cell.data.length; i += 4) unique.add((cell.data[i] << 24) | (cell.data[i + 1] << 16) | (cell.data[i + 2] << 8) | cell.data[i + 3]);
  if (unique.size > MAX_COLORS) cell.data.set(medianCut(cell, MAX_COLORS));
  return PNG.sync.write(cell);
}

/** Commons thumbnails on thumb.wikimedia.org (500 px is an accepted bucket; upload.wikimedia.org rate-limits originals). */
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
  const key = createHash('sha1').update(title).digest('hex');
  const cacheFile = join(rasterDir, key + '.png');
  if (existsSync(cacheFile)) return readFileSync(cacheFile);
  const url = thumbUrl ?? rasterThumbUrl(title, {});
  const res = await fetchWithRetry(url);
  if (res.status !== 200) throw new Error(`raster download ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  writeFileSync(cacheFile, bytes);
  await sleep(120);
  return bytes;
}

const selected = sources.flags;
const omitted = [...(sources.omitted ?? [])];
const manifestFlags = [];
mkdirSync(here, { recursive: true });

for (let i = 0; i < selected.length; i += BATCH) {
  const batch = selected.slice(i, i + BATCH);
  const titles = batch.map((e) => 'File:' + e.file.replace(/^File:/, ''));
  const { pages, redirects } = await apiBatch(titles);
  const pageByTitle = new Map(pages.map((p) => [p.title, p]));
  for (const entry of batch) {
    const requested = 'File:' + entry.file.replace(/^File:/, '');
    const title = resolveTitle(requested, redirects);
    const page = pageByTitle.get(title);
    const ii = page?.imageinfo?.[0];
    const refuse = (reason) => {
      omitted.push({ country: entry.country, name: entry.name, zoneCode: entry.zoneCode, qid: entry.qid, file: title, reason });
      console.log('OMIT', entry.key, reason);
    };
    if (page === undefined || page.missing || ii === undefined) {
      refuse('missing on Commons');
      continue;
    }
    const meta = ii.extmetadata ?? {};
    const rawLicence = meta.LicenseShortName?.value ?? '';
    const allTags = [...(page.categories ?? []).map((c) => c.title), ...(page.templates ?? []).map((c) => c.title)];
    let licenceInfo = licenceOf(rawLicence);
    if (licenceInfo === null) {
      refuse(
        rawLicence.trim() === ''
          ? 'no machine-readable licence on Commons (none of Public domain, CC0, CC BY or CC BY-SA)'
          : `licence "${rawLicence}" is not Public domain, CC0, CC BY or CC BY-SA`,
      );
      continue;
    }
    if (!licenceInfo.cc) {
      // A PD template for the design next to the CC licence of the drawing: use the CC licence named in the tags.
      const fromTags = ccLicenceFromTags(allTags);
      if (fromTags !== undefined) licenceInfo = fromTags;
    }
    const attributionRequested = allTags.some((x) => x.toLowerCase() === HERALDRY_ATTRIBUTION);
    const auditedAttribution = (tag) => {
      const key = tag.toLowerCase();
      return key === PLAIN_AUTHOR_TEMPLATE || key === HERALDRY_ATTRIBUTION;
    };
    const tags = allTags.filter(
      (x) => !auditedAttribution(x) && (licenceInfo.cc ? EXTRA_RESTRICTIONS : NOT_FREE).test(x),
    );
    if (tags.length > 0) {
      refuse(
        licenceInfo.cc
          ? `also carries a restricted licence (${tags.slice(0, 4).join(', ')})`
          : `also carries a non-PD/CC0 licence (${tags.slice(0, 4).join(', ')})`,
      );
      continue;
    }
    let rasterBytes;
    try {
      rasterBytes = await downloadRaster(title, rasterThumbUrl(title, ii));
    } catch (err) {
      refuse(String(err.message ?? err));
      continue;
    }
    let raster;
    try {
      raster = PNG.sync.read(rasterBytes);
    } catch {
      refuse('raster is not a PNG');
      continue;
    }
    const bytes = fitCell(raster);
    writeFileSync(join(here, entry.key + '.png'), bytes);
    const canonical = title.replace(/^File:/, '');
    manifestFlags.push({
      key: entry.key,
      id: entry.id,
      country: entry.country,
      ...(entry.zoneCode === undefined ? {} : { zoneCode: entry.zoneCode }),
      name: entry.name,
      nameLocal: entry.nameLocal,
      ...(entry.countryName === undefined ? {} : { countryName: entry.countryName }),
      file: entry.key + '.png',
      qid: entry.qid,
      evidence: entry.evidence,
      source: 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(canonical.replace(/ /g, '_')),
      sourceFile: 'File:' + canonical,
      sourceSha1: ii.sha1,
      sourceTimestamp: ii.timestamp,
      licence: licenceInfo.label,
      licenceUrl: licenceInfo.cc ? licenceInfo.licenceUrl : (meta.LicenseUrl?.value ?? ''),
      attribution: attributionOf(licenceInfo, meta, ii),
      ...(attributionRequested ? { attributionRequested: true } : {}),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      width: CELL_W,
      height: CELL_H,
    });
    console.log('OK', entry.key, licenceInfo.label, bytes.length);
  }
}

manifestFlags.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
writeFileSync(
  join(here, 'manifest.json'),
  JSON.stringify(
    {
      generated: sources.generated ?? new Date().toISOString().slice(0, 10),
      source: 'Wikimedia Commons (https://commons.wikimedia.org/); flags resolved from Wikidata P41 and licence metadata from the Commons API',
      raster: { width: CELL_W, height: CELL_H, fit: 'contain, transparent padding, aspect preserved' },
      licenceAudit:
        'licence summary Public domain, CC0, CC BY or CC BY-SA (not NC/ND), plus the hardened category/template audit (no extra restricted licence, no CC BY-SA/GFDL on PD/CC0 files); all entries are rasterised from the current flag file',
      count: manifestFlags.length,
      flags: manifestFlags,
      omitted,
    },
    null,
    2,
  ) + '\n',
);
console.log(`wrote ${manifestFlags.length} flags, ${omitted.length} omitted`);
