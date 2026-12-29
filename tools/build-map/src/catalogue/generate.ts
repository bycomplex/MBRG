// The built-in flag catalogues as data for the two places that need them (spec 052 FR-979, FR-982; spec 051 FR-931): the digests of
// every cell for the server, and the cells themselves for the viewer, both written as TypeScript (the viewer's build emits no `.png`
// or `.json`). Pure: manifest texts and PNG bytes come in, the two file texts come out. Regenerate with `npm run flag-catalogue -w @mbrg/build-map`.
import { deflateSync } from 'node:zlib';
import { FLAG_LICENCE_URLS, isAttributionFlagLicence, isFlagLicence, type AttributionFlagLicence, type FlagLicence } from '@mbrg/shared';
import { sha256Hex } from '../importer/sha256';
import { pngRgbaCodec } from '../io/png-codec';

/** The committed catalogue folders under `data/`, in the order of the output, and the prefix of their ids. */
export const CATALOGUE_FOLDERS = [
  { folder: 'flags', group: 'world' },
  { folder: 'flags-1815', group: '1815' },
] as const;

export interface CatalogueInput {
  readonly group: 'world' | '1815';
  /** The text of the folder's `manifest.json`. */
  readonly manifest: string;
  /** The bytes of a PNG of the folder by its file name. */
  readonly png: (file: string) => Uint8Array;
}

interface ManifestFlag {
  readonly key: string;
  readonly name: string;
  readonly file: string;
  readonly source: string;
  readonly licence: string;
  readonly attribution: string;
}

const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const LICENCES: Readonly<Record<string, 'PD' | 'CC0'>> = { 'Public domain': 'PD', CC0: 'CC0', 'CC0 (own work)': 'CC0' };

export const DIGESTS_PATH = 'packages/shared/src/flag-catalogue-digests.ts';
export const DATA_PATH = 'apps/web/src/core/flag-catalogue-data.ts';
export const REGIONS_FOLDER = 'flags-regions';
export const REGIONS_DIR_PATH = 'apps/web/src/core/flag-catalogue-regions';
export const REGIONS_LOADERS_PATH = 'apps/web/src/core/flag-catalogue-regions-loaders.ts';
export const REGIONS_COUNTRIES_PATH = 'apps/web/src/core/flag-catalogue-regions-countries.ts';
export const CREDITS_PATH = 'apps/web/public/credits.html';

const HEADER = '// GENERATED from tools/build-map/data/flags and flags-1815 by `npm run flag-catalogue -w @mbrg/build-map`. Do not edit.\n';
const REGIONS_HEADER = '// GENERATED from tools/build-map/data/flags-regions by `npm run flag-catalogue -w @mbrg/build-map`. Do not edit.\n';

/** A TypeScript literal of a value, in plain ASCII. */
const literal = (value: unknown): string => JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function generateFlagCatalogue(inputs: readonly CatalogueInput[]): { readonly digests: string; readonly data: string } {
  const cells: Record<'PD' | 'CC0', Set<string>> = { PD: new Set(), CC0: new Set() };
  const rows: string[] = [];
  for (const input of inputs) {
    const manifest = JSON.parse(input.manifest) as { flags: ManifestFlag[] };
    for (const flag of manifest.flags) {
      const licence = LICENCES[flag.licence];
      if (licence === undefined) throw new Error(`${flag.key}: licence "${flag.licence}" is not public domain or CC0`);
      const bytes = input.png(flag.file);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok || decoded.value.width !== 64 || decoded.value.height !== 42) throw new Error(`${flag.key}: not a 64 x 42 PNG`);
      cells[licence].add(sha256Hex(decoded.value.rgba));
      rows.push(
        `  ${literal({
          id: `${input.group}:${flag.key}`,
          group: input.group,
          name: flag.name,
          licence,
          ...(licence === 'CC0' ? { licenceUrl: CC0_URL } : {}),
          ...(flag.source.startsWith('https://') ? { sourceUrl: flag.source } : {}),
          author: flag.attribution.slice(0, 200).trim(),
          png: Buffer.from(bytes).toString('base64'),
        })},\n`,
      );
    }
  }
  const list = (name: string, set: Set<string>): string => `const ${name}: ReadonlySet<string> = new Set([\n${[...set].sort().map((d) => `  '${d}',\n`).join('')}]);\n`;
  const digests =
    `${HEADER}// The SHA-256 of the raw RGBA bytes of every catalogue cell, by licence (spec 051 FR-931).\n` +
    `import type { FlagLicence } from './flag-provenance';\n\n` +
    `${list('PD', cells.PD)}\n${list('CC0', cells.CC0)}\n` +
    `/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */\n` +
    `export const isCatalogueFlag = (cellSha256: string, licence: FlagLicence): boolean => (licence === 'PD' ? PD : CC0).has(cellSha256);\n`;
  const data =
    `${HEADER}// The catalogue cells for the flag picker (a lazy chunk, see \`flag-catalogue.ts\`): each one is its committed PNG in base64, read\n` +
    `// with the shared decoder so that the pixels, and so the digest the server checks, are exactly the catalogue's.\n` +
    `import type { FlagLicence } from '@mbrg/shared';\n\n` +
    `export interface CatalogueFlag {\n  readonly id: string;\n  readonly group: 'world' | '1815';\n  readonly name: string;\n  readonly licence: FlagLicence;\n` +
    `  readonly licenceUrl?: string;\n  readonly sourceUrl?: string;\n  readonly author: string;\n  readonly png: string;\n}\n\n` +
    `export const CATALOGUE_FLAGS: readonly CatalogueFlag[] = [\n${rows.join('')}];\n`;
  return { digests, data };
}

export interface RegionalCatalogueInput {
  /** The text of `tools/build-map/data/flags-regions/manifest.json`. */
  readonly manifest: string;
  /** The bytes of a PNG of the regional catalogue by its file name. */
  readonly png: (file: string) => Uint8Array;
  /** The text of `tools/build-map/data/flags-regions/names-en.json`: the English name of every flag and country. */
  readonly namesEn: string;
}

interface RegionalManifestFlag extends ManifestFlag {
  readonly id: string;
  readonly country: string;
  readonly countryName?: string;
  readonly nameLocal: string;
  readonly sourceFile: string;
  readonly zoneCode?: string;
  /** The Commons page carries an attribution-only user template (audited); listed on the credits page. */
  readonly attributionRequested?: boolean;
}

export interface GeneratedRegionalCatalogue {
  /** `apps/web/src/core/flag-catalogue-regions/<iso3>.ts`: one lazy module per country with its regional rows. */
  readonly countryFiles: Readonly<Record<string, string>>;
  /** `apps/web/src/core/flag-catalogue-regions-loaders.ts`: ISO3 -> lazy import map (no cell data). */
  readonly loadersData: string;
  /** `apps/web/src/core/flag-catalogue-regions-countries.ts`: the small list of countries with regional flags. */
  readonly countriesData: string;
  /** `apps/web/public/credits.html`: the public attribution page for CC BY / CC BY-SA flags. */
  readonly credits: string;
  /** The SHA-256 of the raw RGBA bytes of every regional catalogue cell, by licence. */
  readonly cells: Readonly<Record<string, readonly string[]>>;
}

/** The catalogue licence of a regional manifest entry (PD/CC0, or attribution CC BY / CC BY-SA). */
function regionalLicence(raw: string): { readonly id: FlagLicence; readonly url?: string } | undefined {
  if (raw === 'Public domain') return { id: 'PD' };
  if (raw === 'CC0' || raw === 'CC0 (own work)') return { id: 'CC0', url: CC0_URL };
  if (isFlagLicence(raw) && isAttributionFlagLicence(raw)) return { id: raw, url: FLAG_LICENCE_URLS[raw] };
  return undefined;
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The `data-en` attribute of a credits name, only where the English name differs from the one shown. */
const englishAttribute = (english: string, shown: string): string => (english === shown ? '' : ` data-en="${escapeHtml(english)}"`);

interface CreditEntry {
  readonly name: string;
  readonly country: string;
  /** Kept in the page for the English view; only the stored names are shown. */
  readonly nameEn: string;
  readonly countryEn: string;
  readonly author: string;
  readonly licence: string;
  readonly licenceUrl?: string;
  readonly source: string;
}

/** The static credits page (English and Spanish chrome; catalogue names stay as stored): every attribution flag with author, licence and source. */
function creditsPage(entries: readonly CreditEntry[]): string {
  const groups = new Map<string, CreditEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.country) ?? [];
    list.push(entry);
    groups.set(entry.country, list);
  }
  const sections = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'es'))
    .map(([country, list]) => {
      const items = list
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'es'))
        .map((e) => {
          const licence =
            e.licenceUrl === undefined
              ? `<span class="flag-licence">${escapeHtml(e.licence)}</span>`
              : `<span class="flag-licence"><a href="${escapeHtml(e.licenceUrl)}" rel="license noopener noreferrer">${escapeHtml(e.licence)}</a></span>`;
          return (
            `<li><span class="flag-name"${englishAttribute(e.nameEn, e.name)}>${escapeHtml(e.name)}</span><span class="flag-author">${escapeHtml(e.author)}</span>` +
            `${licence}` +
            `<span class="flag-source"><a href="${escapeHtml(e.source)}" rel="noopener noreferrer">Wikimedia Commons</a></span></li>`
          );
        })
        .join('\n');
      return `<section><h2${englishAttribute(list[0]!.countryEn, country)}>${escapeHtml(country)}</h2><ul>${items}</ul></section>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en" data-title-es="Cr\u00e9ditos de banderas \u2014 FactionFall" data-title-en="Flag credits \u2014 FactionFall">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Flag credits \u2014 FactionFall</title>
<script src="/lang-init.js"></script>
<style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#f5f3ec;color:#1d1b16;font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
:root[lang="en"] .l-es{display:none}:root[lang="es"] .l-en{display:none}
main{max-width:980px;margin:0 auto;padding:28px 18px 56px}h1{font-size:1.7rem;margin:0 0 10px}h2{font-size:1.05rem;margin:26px 0 8px;border-bottom:1px solid #d8d2c2;padding-bottom:4px}
p{margin:8px 0;max-width:78ch}a{color:#8a3b18;text-underline-offset:2px}ul{list-style:none;margin:0;padding:0}
li{display:grid;grid-template-columns:minmax(150px,1.2fr) minmax(140px,1.6fr) auto auto;gap:2px 12px;align-items:baseline;padding:7px 0;border-bottom:1px solid #e6e0d0}
.flag-name{font-weight:600}.flag-author{color:#4a453b}.flag-licence a{font-weight:600}.flag-source{font-size:.82rem;color:#6a6457}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:.9rem;margin-bottom:16px}.note{background:#ebe6d8;border:1px solid #d8d2c2;border-radius:8px;padding:12px 14px;margin:16px 0 22px;font-size:.9rem}
.lang-wrap{position:relative;display:inline-flex;flex:none}
.lang-trigger{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 11px;border:1px solid #c9c0aa;border-radius:6px;background:#ebe6d8;color:#1d1b16;font:600 .88rem/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;white-space:nowrap}
.lang-trigger:hover,.lang-trigger[aria-expanded="true"]{border-color:#8a3b18;color:#8a3b18}
.lang-trigger:focus-visible,.lang-option:focus-visible{outline:2px solid #8a3b18;outline-offset:2px}
.lang-icon{width:15px;height:15px;flex:none}.lang-caret{width:10px;height:10px;flex:none;color:#6a6457}
.lang-trigger[aria-expanded="true"] .lang-caret{transform:rotate(180deg);color:#8a3b18}
.lang-menu{position:absolute;top:calc(100% + 4px);right:0;z-index:20;min-width:140px;display:flex;flex-direction:column;background:#f5f3ec;border:1px solid #c9c0aa;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.14);overflow:hidden}
.lang-menu[hidden]{display:none}
.lang-option{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:40px;padding:0 12px;border:0;background:transparent;color:#1d1b16;font:500 .9rem/1 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:left;cursor:pointer}
.lang-option:hover,.lang-option:focus-visible{background:#ebe6d8;color:#8a3b18}
.lang-option[aria-checked="true"]{color:#8a3b18;font-weight:600}
.lang-check{width:14px;height:14px;flex:none;visibility:hidden}
.lang-option[aria-checked="true"] .lang-check{visibility:visible}
@media (max-width:640px){li{grid-template-columns:1fr auto}.flag-author{grid-column:1 / -1}}
</style>
</head>
<body>
<main>
<div class="top">
<a href="/"><span class="l-es">\u2190 Volver al visor</span><span class="l-en">\u2190 Back to the viewer</span></a>
<div class="lang-wrap" data-lang-widget>
<button type="button" class="lang-trigger" aria-haspopup="menu" aria-expanded="false" aria-label="Language: English">
<svg class="lang-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5"/><line x1="2.8" y1="9" x2="21.2" y2="9"/><line x1="2.8" y1="15" x2="21.2" y2="15"/></svg>
<span class="lang-label">English</span>
<svg class="lang-caret" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><polyline points="2.5,4.2 6,7.8 9.5,4.2"/></svg>
</button>
<div class="lang-menu" role="menu" hidden>
<button type="button" class="lang-option" role="menuitemradio" data-set-lang="en" aria-checked="true"><span>English</span><svg class="lang-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3.2,8.4 6.5,11.6 12.8,4.6"/></svg></button>
<button type="button" class="lang-option" role="menuitemradio" data-set-lang="es" aria-checked="false"><span>Espa\u00f1ol</span><svg class="lang-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3.2,8.4 6.5,11.6 12.8,4.6"/></svg></button>
</div>
</div>
</div>
<h1><span class="l-es">Cr\u00e9ditos de banderas</span><span class="l-en">Flag credits</span></h1>
<p><span class="l-es">Banderas del cat\u00e1logo regional de FactionFall que piden atribuci\u00f3n. Cada bandera se ha redimensionado a una celda de 64\u00d742 px; el autor, la licencia y el enlace al archivo original de Wikimedia Commons son los que figuran abajo.</span><span class="l-en">Flags from FactionFall's regional catalog that require attribution. Each flag is resized to a 64\u00d742 px cell; the author, license and link to the original Wikimedia Commons file are listed below.</span></p>
<div class="note"><span class="l-es"><strong>Licencias.</strong> Las banderas con licencia CC BY o CC BY-SA se distribuyen bajo su licencia correspondiente. Las celdas de 64\u00d742 px y los atlas que las incluyen se distribuyen bajo esa misma licencia; el resto del juego no queda cubierto por ella. Las banderas de dominio p\u00fablico o CC0 no necesitan cr\u00e9dito y no aparecen en esta lista, salvo que su autor pida atribuci\u00f3n.</span><span class="l-en"><strong>Licenses.</strong> Flags under CC BY or CC BY-SA are distributed under their respective licenses. The 64\u00d742 px cells and the atlases that include them are distributed under the same licenses; the rest of the game is not covered by them. Public domain or CC0 flags need no credit and do not appear in this list, unless their author asks for attribution.</span></div>
${sections}
</main>
<script>
(function(){
var KEY='mbrg:lang',root=document.documentElement,wrap=document.querySelector('[data-lang-widget]');
if(!wrap)return;
var trigger=wrap.querySelector('.lang-trigger'),label=wrap.querySelector('.lang-label'),menu=wrap.querySelector('.lang-menu'),opts=[].slice.call(menu.querySelectorAll('.lang-option'));
var labels={en:'English',es:'Espa\u00f1ol'},aria={en:'Language: English',es:'Idioma: Espa\u00f1ol'};
var main=document.querySelector('main'),sections=main?[].slice.call(main.querySelectorAll('section')):[];
var named=[].slice.call(document.querySelectorAll('[data-en]')).map(function(el){return {el:el,es:el.textContent,en:el.getAttribute('data-en')};});
var sectionItems=sections.map(function(sec){var ul=sec.querySelector('ul');return {sec:sec,h2:sec.querySelector('h2'),ul:ul,items:ul?[].slice.call(ul.querySelectorAll('li')):[]};});
function paint(lang){
root.lang=lang;
var t=root.getAttribute(lang==='es'?'data-title-es':'data-title-en');
if(t)document.title=t;
label.textContent=labels[lang]||labels.en;
trigger.setAttribute('aria-label',aria[lang]||aria.en);
opts.forEach(function(b){b.setAttribute('aria-checked',String(b.getAttribute('data-set-lang')===lang));});
named.forEach(function(n){n.el.textContent=lang==='en'?n.en:n.es;});
if(main&&sections.length>0){
var order=lang==='en'?sectionItems.slice().sort(function(a,b){return (a.h2?a.h2.textContent:'').localeCompare(b.h2?b.h2.textContent:'','en');}):sectionItems;
order.forEach(function(entry){
if(entry.ul){
var rows=lang==='en'?entry.items.slice().sort(function(a,b){var an=a.querySelector('.flag-name'),bn=b.querySelector('.flag-name');return (an?an.textContent:'').localeCompare(bn?bn.textContent:'','en');}):entry.items;
rows.forEach(function(li){entry.ul.appendChild(li);});
}
main.appendChild(entry.sec);
});
}
}
function close(ret){
if(menu.hidden)return;
menu.hidden=true;
trigger.setAttribute('aria-expanded','false');
document.removeEventListener('click',outside);
if(ret)trigger.focus();
}
function outside(e){if(!wrap.contains(e.target))close(false);}
function open(focus){
menu.hidden=false;
trigger.setAttribute('aria-expanded','true');
document.addEventListener('click',outside);
if(focus){var cur=opts.find(function(b){return b.getAttribute('data-set-lang')===root.lang;})||opts.at(0);if(cur)cur.focus();}
}
trigger.addEventListener('click',function(e){e.stopPropagation();if(menu.hidden)open(false);else close(false);});
trigger.addEventListener('keydown',function(e){if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Enter'||e.key===' '){e.preventDefault();open(true);}else if(e.key==='Escape'&&!menu.hidden){e.preventDefault();close(true);}});
menu.addEventListener('keydown',function(e){var i=opts.indexOf(document.activeElement);if(e.key==='Escape'){e.preventDefault();close(true);}else if(e.key==='ArrowDown'){e.preventDefault();opts[(i+1)%opts.length].focus();}else if(e.key==='ArrowUp'){e.preventDefault();opts[(i-1+opts.length)%opts.length].focus();}else if(e.key==='Tab'){close(false);}});
opts.forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();var next=b.getAttribute('data-set-lang');try{window.localStorage.setItem(KEY,next);}catch(err){}paint(next);close(true);});});
paint(root.lang==='es'?'es':'en');
})();
</script>
</body>
</html>
`;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const crc32 = (bytes: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const pngChunk = (type: string, data: Uint8Array): Buffer => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** Indexed-colour PNG (colour type 3) of a 64 x 42 RGBA cell whose palette has at most 256 colours. */
function encodeIndexedPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const palette = new Map<number, number>();
  const colors: number[][] = [];
  const indices = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    const key = (rgba[i]! << 24) | (rgba[i + 1]! << 16) | (rgba[i + 2]! << 8) | rgba[i + 3]!;
    let index = palette.get(key);
    if (index === undefined) {
      index = colors.length;
      if (index > 255) throw new Error('regional cell has more than 256 colours');
      palette.set(key, index);
      colors.push([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!]);
    }
    indices[p] = index;
  }
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 3, 0, 0, 0], 8);
  const plte = Buffer.alloc(colors.length * 3);
  const trns = Buffer.alloc(colors.length);
  for (let i = 0; i < colors.length; i++) {
    plte[i * 3] = colors[i]![0]!;
    plte[i * 3 + 1] = colors[i]![1]!;
    plte[i * 3 + 2] = colors[i]![2]!;
    trns[i] = colors[i]![3]!;
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', plte),
    pngChunk('tRNS', trns),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Builds the regional catalogue data (a separate lazy viewer file) and the cell digests for the server. */
export function generateRegionalFlagCatalogue(input: RegionalCatalogueInput): GeneratedRegionalCatalogue {
  const manifest = JSON.parse(input.manifest) as { flags: RegionalManifestFlag[] };
  const cells = new Map<FlagLicence, Set<string>>();
  const addCell = (licence: FlagLicence, digest: string): void => {
    const set = cells.get(licence) ?? new Set<string>();
    set.add(digest);
    cells.set(licence, set);
  };
  const english = JSON.parse(input.namesEn) as { countries: Record<string, string>; flags: Record<string, string> };
  const englishOf = (table: Record<string, string>, key: string): string => {
    const value = Object.hasOwn(table, key) ? table[key] : undefined;
    if (value === undefined) throw new Error(`${key}: no English name in names-en.json`);
    return value;
  };
  const countryNames: Record<string, string> = {};
  const rowsByCountry = new Map<string, (readonly [string, string | null, string, string, FlagLicence, string, string, string, string?])[]>();
  const credits: CreditEntry[] = [];
  for (const flag of manifest.flags) {
    const licence = regionalLicence(flag.licence);
    if (licence === undefined) {
      throw new Error(`${flag.key}: licence "${flag.licence}" is not Public domain, CC0, CC BY or CC BY-SA`);
    }
    const bytes = input.png(flag.file);
    const decoded = pngRgbaCodec.decode(bytes);
    if (!decoded.ok || decoded.value.width !== 64 || decoded.value.height !== 42) throw new Error(`${flag.key}: not a 64 x 42 PNG`);
    if (flag.key.length < 5 || flag.key[3] !== '-' || flag.key.slice(0, 3).toUpperCase() !== flag.country) {
      throw new Error(`${flag.key}: key must start with the ISO3 country code and a hyphen`);
    }
    if (flag.id !== `region:${flag.key.slice(0, 3)}:${flag.key.slice(4)}`) throw new Error(`${flag.key}: id must be region:<iso3>:<slug>`);
    if (flag.countryName !== undefined && countryNames[flag.country] === undefined) countryNames[flag.country] = flag.countryName;
    addCell(licence.id, sha256Hex(decoded.value.rgba));
    const author = flag.attribution.trim();
    const nameEn = englishOf(english.flags, flag.key);
    const countryEn = englishOf(english.countries, flag.country);
    const row = [
      flag.key,
      flag.zoneCode ?? null,
      flag.name,
      flag.nameLocal,
      licence.id,
      flag.sourceFile.replace(/^File:/, ''),
      author,
      Buffer.from(encodeIndexedPng(decoded.value.width, decoded.value.height, decoded.value.rgba)).toString('base64'),
      ...(nameEn === flag.name ? [] : [nameEn]),
    ] as unknown as readonly [string, string | null, string, string, FlagLicence, string, string, string, string?];
    const countryRows = rowsByCountry.get(flag.country);
    if (countryRows === undefined) rowsByCountry.set(flag.country, [row]);
    else countryRows.push(row);
    if (isAttributionFlagLicence(licence.id) || flag.attributionRequested === true) {
      const source =
        'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(flag.sourceFile.replace(/^File:/, '').replace(/ /g, '_'));
      if (isAttributionFlagLicence(licence.id)) {
        credits.push({ name: flag.name, country: flag.countryName ?? flag.country, nameEn, countryEn, author, licence: licence.id, licenceUrl: FLAG_LICENCE_URLS[licence.id], source });
      } else {
        credits.push({
          name: flag.name,
          country: flag.countryName ?? flag.country,
          nameEn,
          countryEn,
          author,
          licence: licence.id === 'PD' ? 'Dominio p\u00fablico (atribuci\u00f3n)' : 'CC0 (atribuci\u00f3n)',
          source,
        });
      }
    }
  }
  for (const flag of manifest.flags) if (countryNames[flag.country] === undefined) countryNames[flag.country] = flag.country;
  const sortedCountries = Object.fromEntries(Object.entries(countryNames).sort(([a], [b]) => a.localeCompare(b)));
  const englishCountries = Object.fromEntries(Object.keys(sortedCountries).map((code) => [code, englishOf(english.countries, code)]));
  const countriesData =
    `${REGIONS_HEADER}// ISO 3166-1 alpha-3 codes and Spanish names of the countries/territories with regional flags: lets the app\n` +
    `// skip downloading the regional chunk for maps whose countries have none (spec 052 T4.9).\n` +
    `export const REGIONAL_FLAG_COUNTRIES: Readonly<Record<string, string>> = ${literal(sortedCountries)};\n\n` +
    `/** The same countries with their English names. */\n` +
    `export const REGIONAL_FLAG_COUNTRIES_EN: Readonly<Record<string, string>> = ${literal(englishCountries)};\n`;
  const sortedCodes = [...rowsByCountry.keys()].sort();
  const countryFiles: Record<string, string> = {};
  for (const code of sortedCodes) {
    const rows = rowsByCountry.get(code)!;
    const licences = new Set<AttributionFlagLicence>();
    for (const row of rows) if (isAttributionFlagLicence(row[4])) licences.add(row[4]);
    const urls = Object.fromEntries(Object.entries(FLAG_LICENCE_URLS).filter(([id]) => licences.has(id as AttributionFlagLicence)));
    countryFiles[code] =
      `${REGIONS_HEADER}// Regional catalogue rows for ${code}: compact tuples [key, zoneCode, name, nameLocal, licence, commonsFile, author, indexedPng, nameEn?].\n` +
      `// Mapped into catalogue flags by \`flag-catalogue.ts\` when this country is requested (one lazy chunk per country).\n` +
      `import type { RegionalCatalogueRow } from '../flag-catalogue-regions-types';\n\n` +
      `export const LICENCE_URLS: Readonly<Record<string, string>> = ${literal(urls)};\n` +
      `export const REGIONAL_CATALOGUE_ROWS: readonly RegionalCatalogueRow[] = ${literal(rows)};\n`;
  }
  const loadersData =
    `${REGIONS_HEADER}// Per-country lazy loaders: each country is its own chunk; no cell data lives here.\n` +
    `import type { RegionalCatalogueModule } from './flag-catalogue-regions-types';\n\n` +
    `export const REGIONAL_FLAG_LOADERS: Readonly<Record<string, () => Promise<RegionalCatalogueModule>>> = {\n` +
    `${sortedCodes.map((code) => `  ${code}: () => import('./flag-catalogue-regions/${code.toLowerCase()}'),`).join('\n')}\n` +
    `};\n`;
  return {
    countryFiles,
    loadersData,
    countriesData,
    credits: creditsPage(credits),
    cells: Object.fromEntries([...cells.entries()].map(([licence, set]) => [licence, [...set].sort()])),
  };
}

const EXPORT_MARKER = '/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */';

/**
 * Adds the regional digests to the existing generated digest file: the world and 1815 blocks stay byte for byte as they
 * were, then the regional sets and the combined `isCatalogueFlag` are appended.
 */
export function withRegionalDigests(baseDigests: string, regional: GeneratedRegionalCatalogue): string {
  const at = baseDigests.indexOf(EXPORT_MARKER);
  if (at < 0) throw new Error('unexpected digest file: export marker not found');
  const list = (name: string, set: readonly string[]): string =>
    `const ${name}: ReadonlySet<string> = new Set([\n${set.map((d) => `  '${d}',\n`).join('')}]);\n`;
  const setOf = (licence: string): readonly string[] => regional.cells[licence] ?? [];
  const attribution = Object.keys(regional.cells)
    .filter((licence) => isAttributionFlagLicence(licence as FlagLicence))
    .sort();
  const attributionSets = attribution
    .map((licence) => `  '${licence}': new Set([\n${setOf(licence).map((d) => `    '${d}',\n`).join('')}  ]),\n`)
    .join('');
  const prefix = baseDigests.slice(0, at);
  return (
    prefix +
    `// Regional catalogue cells (tools/build-map/data/flags-regions).\n` +
    `${list('REGIONAL_PD', setOf('PD'))}${list('REGIONAL_CC0', setOf('CC0'))}\n` +
    `const REGIONAL_ATTRIBUTION: Readonly<Record<string, ReadonlySet<string>>> = {\n${attributionSets}};\n\n` +
    `${EXPORT_MARKER}\n` +
    `export const isCatalogueFlag = (cellSha256: string, licence: FlagLicence): boolean =>\n` +
    `  licence === 'PD' ? PD.has(cellSha256) || REGIONAL_PD.has(cellSha256)\n` +
    `  : licence === 'CC0' ? CC0.has(cellSha256) || REGIONAL_CC0.has(cellSha256)\n` +
    `  : REGIONAL_ATTRIBUTION[licence]?.has(cellSha256) === true;\n`
  );
}
