import { readFileSync } from 'node:fs';
import { MAP_SOURCES } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnMap } from '@mbrg/protocol';
import type { ImportSession } from '../src/core/import-session';
import {
  LIBRARY_CONTEXT_URL,
  LIBRARY_INDEX_URL,
  libraryCountryUrl,
  libraryRegionThumbUrl,
  libraryRegionUrl,
  type LibraryIndex,
  type LibraryMap,
} from '../src/core/map-library';
import { libraryCreditLine } from '../src/core/map-credit';
import { readHistoricalMap } from '../src/core/historical-library';
import { STRINGS, fillTemplate } from '../src/core/strings';
import {
  FEATURED_COUNTRY_IDS,
  filterNonFeatured,
  layoutLibraryPreview,
  mountImportLibrary,
} from '../src/ui/import-library';
import importMainSource from '../src/ui/import-main.ts?raw';
import type { PlayNet } from '../src/ui/live-net';
import { randomUint32 } from '../src/ui/web-crypto';

// Minimal in-memory DOM shim for testing mountImportLibrary in Node without jsdom.
type Listener = (ev: Record<string, unknown>) => void;

const focusedEls: FakeEl[] = [];
const canvasLog: { kind: string; args: unknown[] }[] = [];

class FakeEl {
  tagName: string;
  className = '';
  id = '';
  textContent = '';
  type = '';
  value = '';
  placeholder = '';
  autocomplete = '';
  htmlFor = '';
  maxLength = 0;
  accept = '';
  hidden = false;
  disabled = false;
  tabIndex = 0;
  width = 800;
  height = 520;
  files: File[] | null = null;
  src = '';
  alt = '';
  loading = '';
  decoding = '';
  scrollCalls: unknown[] = [];
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  listeners = new Map<string, Listener[]>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  append(...nodes: (FakeEl | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const t = new FakeEl('#text');
        t.textContent = node;
        this.children.push(t);
      } else {
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes: (FakeEl | string)[]): void {
    this.children = [];
    this.append(...nodes);
  }

  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
    if (name === 'id') this.id = val;
    if (name === 'class') this.className = val;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const event = { preventDefault: () => {}, target: this, ...ev };
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }

  click(): void {
    if (this.disabled) return;
    this.dispatch('click');
  }

  scrollIntoView(opts?: unknown): void {
    this.scrollCalls.push(opts);
  }

  focus(): void {
    focusedEls.push(this);
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }

  getContext(): Record<string, unknown> {
    return {
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: (x: number, y: number) => canvasLog.push({ kind: 'M', args: [Math.round(x), Math.round(y)] }),
      lineTo: (x: number, y: number) => canvasLog.push({ kind: 'L', args: [Math.round(x), Math.round(y)] }),
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      rect: (...args: number[]) => canvasLog.push({ kind: 'clip', args: args.map(Math.round) }),
      clip: () => {},
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
    };
  }
}

function findAll(root: FakeEl, pred: (el: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
  if (pred(root)) out.push(root);
  for (const child of root.children) findAll(child, pred, out);
  return out;
}

function findOne(root: FakeEl, pred: (el: FakeEl) => boolean): FakeEl | undefined {
  return findAll(root, pred)[0];
}

function allText(root: FakeEl): string {
  const parts: string[] = [];
  if (root.textContent !== '') parts.push(root.textContent);
  for (const child of root.children) parts.push(allText(child));
  return parts.join(' ');
}

const click = (parent: FakeEl, pred: (el: FakeEl) => boolean): void => findOne(parent, pred)!.click();

const flush = async (ticks = 6): Promise<void> => {
  for (let i = 0; i < ticks; i++) await Promise.resolve();
};

const encodeJson = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));

const SAMPLE_INDEX: { v: 1; countries: LibraryIndex['countries'] } = {
  v: 1,
  countries: [
    { id: 'ES', name: 'España', zones: 2, regions: 0, bytes: 100 },
    { id: 'IT', name: 'Italia', zones: 2, regions: 0, bytes: 100 },
    { id: 'MX', name: 'México', zones: 2, regions: 0, bytes: 100 },
    { id: 'FR', name: 'Francia', zones: 2, regions: 0, bytes: 100 },
  ],
};

function squareRing(x0: number, y0: number, size: number): [number, number][] {
  return [
    [x0, y0],
    [x0 + size, y0],
    [x0 + size, y0 + size],
    [x0, y0 + size],
    [x0, y0],
  ];
}

const SAMPLE_ES: LibraryMap = {
  id: 'ES',
  name: 'España',
  zones: [
    { key: 'z1', name: 'Madrid', region: 'Centro', polygons: [{ outer: squareRing(-4, 40, 2), holes: [] }] },
    { key: 'z2', name: 'Toledo', region: 'Centro', polygons: [{ outer: squareRing(-4, 38, 2), holes: [] }] },
    { key: 'z3', name: 'Sevilla', region: 'Sur', polygons: [{ outer: squareRing(-6, 36, 2), holes: [] }] },
    { key: 'z4', name: 'Islote', region: 'Sur', polygons: [{ outer: squareRing(-16, 28, 0.5), holes: [] }] },
  ],
  exclude: ['z4'],
  regions: ['Centro', 'Sur'],
  params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
  insets: [{ select: [{ property: 'key', in: ['z3'] }], at: [200, 1200] }],
};

// Minimal encoded country JSON compatible with readLibraryCountry (delta-varint base64url rings).
function encodeZigZag(n: number): number {
  return n >= 0 ? n * 2 : -n * 2 - 1;
}

function encodeRingBase64Url(points: readonly [number, number][]): string {
  const bytes: number[] = [];
  let px = 0;
  let py = 0;
  points.forEach(([x, y], i) => {
    const dx = i === 0 ? x : x - px;
    const dy = i === 0 ? y : y - py;
    px = x;
    py = y;
    for (const v of [dx, dy]) {
      let u = encodeZigZag(v);
      while (u >= 0x80) {
        bytes.push((u & 0x7f) | 0x80);
        u = Math.floor(u / 0x80);
      }
      bytes.push(u);
    }
  });
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += alphabet[a >> 2]!;
    out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += alphabet[c & 63]!;
  }
  return out;
}

const SEA = [{ name: 'Mar Uno', lon: 1, lat: 1 }];
const CONTEXT_BYTES = encodeJson({ type: 'FeatureCollection', features: [{}] });

function encodedCountryJson(opts: { id: string; name: string; withRegions: boolean; withExcluded?: boolean; withSea?: boolean }): Uint8Array {
  const zones: { k: string; n: string; r?: string }[] = opts.withRegions
    ? [
        { k: 'z1', n: 'Madrid', r: 'Centro' },
        { k: 'z2', n: 'Toledo', r: 'Centro' },
        { k: 'z3', n: 'Sevilla', r: 'Sur' },
      ]
    : [
        { k: 'z1', n: 'Zona Uno' },
        { k: 'z2', n: 'Zona Dos' },
      ];
  const exclude: string[] = [];
  const geometry: [number, string[][]][] = [
    [0, [[encodeRingBase64Url([[0, 0], [10, 0], [10, 10], [0, 10]])]]],
    [1, [[encodeRingBase64Url([[10, 0], [20, 0], [20, 10], [10, 10]])]]],
  ];
  if (opts.withRegions) {
    geometry.push([2, [[encodeRingBase64Url([[20, 0], [30, 0], [30, 10], [20, 10]])]]]);
  }
  if (opts.withExcluded) {
    zones.push({ k: 'z4', n: 'Peñón Remoto', ...(opts.withRegions ? { r: 'Sur' } : {}) });
    exclude.push('z4');
  }
  return encodeJson({
    v: 1,
    id: opts.id,
    name: opts.name,
    grid: 0.1,
    zones,
    geometry,
    params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
    insets: [],
    exclude,
    ...(opts.withSea ? { seas: SEA } : {}),
  });
}

function fakePkg() {
  return {
    territories: 3,
    factions: 2,
    files: {
      'map.json': new Uint8Array([1]),
      'ids.png': new Uint8Array([2]),
      'presentation.json': new Uint8Array([3]),
    },
    warnings: [],
  };
}

function fakeOwnMap(name: string): OwnMap {
  return {
    id: 'u-abc1234567890def',
    name,
    version: 1,
    digest: '0'.repeat(64),
    territories: 3,
    factions: 2,
    bytes: 1234,
    flags: false,
    updatedAt: 1700000000000,
  };
}

describe('map library UI: Históricos tab', () => {
  const prevDoc = globalThis.document;
  const prevWin = (globalThis as unknown as { window?: unknown }).window;
  const realFile = (url: string): Promise<Uint8Array> =>
    Promise.resolve(new Uint8Array(readFileSync(new URL(`../public${url}`, import.meta.url))));

  function setup(loadBytes: (url: string) => Promise<Uint8Array | null> = realFile) {
    const parent = new FakeEl('div');
    const runCalls: unknown[] = [];
    const session: ImportSession = {
      run: vi.fn((req) => {
        runCalls.push(req);
        return Promise.resolve({ ok: true, package: fakePkg() } as never);
      }) as ImportSession['run'],
      cancel: vi.fn(),
      running: () => false,
    };
    const load = vi.fn(loadBytes);
    let volver: (() => void) | undefined;
    mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net: { uploadOwnMap: vi.fn((name: string) => Promise.resolve({ ok: true as const, value: fakeOwnMap(name) })) } as unknown as PlayNet,
      loadBytes: load,
      catalogueLoader: () => Promise.resolve([]),
      onOpenAdvanced: vi.fn(),
      setBackAction: (action) => {
        volver = action;
      },
    });
    const byId = (id: string): FakeEl | undefined => findOne(parent, (el) => el.id === id);
    const cards = (): FakeEl[] => findAll(parent, (el) => el.dataset.historicalId !== undefined);
    const openTab = async (): Promise<void> => {
      await flush();
      byId('lib-tab-historical')!.click();
      await flush(10);
    };
    return { parent, load, runCalls, byId, cards, openTab, volver: () => volver };
  }

  beforeEach(() => {
    (globalThis as unknown as { document: unknown }).document = { createElement: (tag: string) => new FakeEl(tag) };
    (globalThis as unknown as { window: unknown }).window = { innerWidth: 1280, matchMedia: () => ({ matches: false }) };
  });

  afterEach(() => {
    if (prevDoc === undefined) delete (globalThis as unknown as { document?: unknown }).document;
    else (globalThis as unknown as { document: unknown }).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as unknown as { window?: unknown }).window;
    else (globalThis as unknown as { window: unknown }).window = prevWin;
  });

  it('sits between Regiones and Inventados and shows ten cards by year, the time only in the panel', async () => {
    const s = setup();
    await s.openTab();
    expect(findAll(s.parent, (el) => el.className === 'lib-tab').map((tab) => tab.textContent)).toStrictEqual([
      STRINGS.libTabCountries,
      STRINGS.libTabRegions,
      STRINGS.libTabHistorical,
      STRINGS.libTabInvented,
    ]);
    const cards = s.cards();
    expect(cards).toHaveLength(10);
    const years = cards.map((card) => Number.parseInt(card.dataset.historicalId!, 10));
    expect(years).toStrictEqual([...years].sort((a, b) => a - b));
    const europe = cards.find((card) => card.dataset.historicalId === '1200-europe')!;
    expect(allText(europe).trim()).toBe('Europa 1200 78 facciones');
    expect(findOne(europe, (el) => el.tagName === 'IMG')!.getAttribute('src')).toBe('/library/historical/thumbs/1200-europe.png');
    expect(findOne(s.parent, (el) => el.tagName === 'INPUT')).toBeUndefined();
    expect(allText(s.byId('lib-hist-panel')!)).toContain('16 facciones · aprox. 15 min');

    europe.click();
    expect(europe.getAttribute('aria-pressed')).toBe('true');
    expect(cards.filter((card) => card.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    expect(allText(s.byId('lib-hist-panel')!)).toContain('Europa 1200 78 facciones · aprox. 1 h 17 min');
  });

  it('shows the index and map errors with a retry', async () => {
    const failing = new Set(['/library/historical/index.json', '/library/historical/700-mediterranean.json']);
    const s = setup((url) => (failing.delete(url) ? Promise.resolve(null) : realFile(url)));
    const retry = async (): Promise<void> => {
      expect(allText(s.parent)).toContain(STRINGS.libLoadError);
      click(s.parent, (el) => el.textContent === STRINGS.createRetry);
      await flush(10);
    };
    await s.openTab();
    expect(s.cards()).toHaveLength(0);
    await retry();
    expect(s.cards()).toHaveLength(10);

    s.byId('lib-hist-continue')!.click();
    await flush(10);
    expect(s.byId('lib-map-name')).toBeUndefined();
    await retry();
    expect(s.byId('lib-map-name')!.value).toBe('Mediterráneo 700');
  });

  it('reviews with the linked CC BY credit, keeps tab and map on "Volver" and converts naming cliopatria', async () => {
    const s = setup();
    await s.openTab();
    s.cards().find((card) => card.dataset.historicalId === '1200-europe')!.click();
    s.byId('lib-hist-continue')!.click();
    await flush(10);
    expect(s.byId('lib-map-name')!.value).toBe('Europa 1200');
    expect(findOne(s.parent, (el) => el.className === 'lib-group-stack')).toBeUndefined();
    const credit = findOne(s.parent, (el) => el.className === 'lib-credit-line')!;
    expect(credit.children.map((part) => part.textContent).join('')).toBe(libraryCreditLine('cliopatria'));
    expect(findAll(credit, (el) => el.tagName === 'A').map((a) => [a.textContent, a.getAttribute('href')])).toStrictEqual([
      ['Cliopatria', MAP_SOURCES.cliopatria.url],
      ['CC BY 4.0', MAP_SOURCES.cliopatria.licenceUrl],
    ]);

    s.volver()!();
    expect(s.byId('lib-tab-historical')!.getAttribute('aria-selected')).toBe('true');
    expect(s.cards().find((card) => card.getAttribute('aria-pressed') === 'true')!.dataset.historicalId).toBe('1200-europe');

    s.byId('lib-hist-continue')!.click();
    await flush(10);
    click(s.parent, (el) => el.textContent === STRINGS.libCreateBtn);
    await flush(20);
    expect((s.runCalls[0] as { source?: string }).source).toBe('cliopatria');
    expect((s.runCalls[0] as { context?: unknown }).context).toBeInstanceOf(Blob);
  });

  it('cuts the review preview at the crop of the converted map', async () => {
    const s = setup();
    await s.openTab();
    canvasLog.length = 0;
    s.byId('lib-hist-continue')!.click();
    await flush(10);
    const parsed = readHistoricalMap(await realFile('/library/historical/700-mediterranean.json'));
    if (!parsed.ok) throw new Error(parsed.error);
    const crop = parsed.value.params.crop!;
    const [x, y, w, h] = canvasLog.find((entry) => entry.kind === 'clip')!.args as [number, number, number, number];
    expect(w / h).toBeCloseTo(crop.width / crop.height, 1);
    // 800x520 canvas with 20 px of padding: the crop fills one side of the free area, centred.
    expect(Math.min(x, y)).toBeCloseTo(20, -0.5);
    expect([2 * x + w, 2 * y + h]).toStrictEqual([800, 520]);
  });

  it('does not open a map whose download ends after leaving the tab', async () => {
    let release: (() => void) | undefined;
    const s = setup((url) =>
      url.endsWith('/700-mediterranean.json')
        ? new Promise((resolve) => (release = () => void realFile(url).then(resolve)))
        : realFile(url),
    );
    await s.openTab();
    s.byId('lib-hist-continue')!.click();
    s.byId('lib-tab-invented')!.click();
    release!();
    await flush(10);
    expect(s.byId('lib-map-name')).toBeUndefined();
    expect(s.byId('lib-tab-invented')!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('map library UI', () => {
  const prevDoc = globalThis.document;

  beforeEach(() => {
    focusedEls.length = 0;
    canvasLog.length = 0;
    (globalThis as unknown as { document: { createElement: (tag: string) => FakeEl } }).document = {
      createElement: (tag: string) => new FakeEl(tag),
    };
  });

  afterEach(() => {
    if (prevDoc === undefined) delete (globalThis as unknown as { document?: unknown }).document;
    else (globalThis as unknown as { document: unknown }).document = prevDoc;
  });

  function setup(overrides?: {
    loadBytes?: (url: string) => Promise<Uint8Array | null>;
    sessionRun?: ImportSession['run'];
    sessionCancel?: () => void;
    uploadOwnMap?: PlayNet['uploadOwnMap'];
    seeds?: number[];
  }) {
    const parent = new FakeEl('div');
    const ownFileSlot = new FakeEl('div');
    const onOpenAdvanced = vi.fn();
    let seedIdx = 0;
    const seeds = overrides?.seeds ?? [101, 202, 303];
    const runCalls: unknown[] = [];
    const cancel = vi.fn(overrides?.sessionCancel ?? (() => {}));
    const session: ImportSession = {
      run: vi.fn((req, onStage) => {
        runCalls.push(req);
        if (overrides?.sessionRun !== undefined) return overrides.sessionRun(req, onStage);
        return Promise.resolve({ ok: true, package: fakePkg() } as never);
      }) as ImportSession['run'],
      cancel,
      running: () => false,
    };
    const uploadOwnMap = vi.fn(
      overrides?.uploadOwnMap ?? ((name: string) => Promise.resolve({ ok: true as const, value: fakeOwnMap(name) })),
    );
    const net = { uploadOwnMap } as unknown as PlayNet;
    const loadBytes = vi.fn(
      overrides?.loadBytes ??
        ((url: string) => {
          if (url === LIBRARY_INDEX_URL) return Promise.resolve(encodeJson(SAMPLE_INDEX));
          if (url === libraryCountryUrl('ES')) {
            return Promise.resolve(encodedCountryJson({ id: 'ES', name: 'España', withRegions: true, withExcluded: true }));
          }
          if (url === libraryCountryUrl('FR')) {
            return Promise.resolve(encodedCountryJson({ id: 'FR', name: 'Francia', withRegions: false }));
          }
          return Promise.resolve(null);
        }),
    );
    const dispose = mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net,
      authBase: 'https://example.test',
      loadBytes,
      randomUint32: () => seeds[seedIdx++ % seeds.length]!,
      ownFileSlot: ownFileSlot as unknown as HTMLElement,
      catalogueLoader: () => Promise.resolve([]),
      onOpenAdvanced,
    });
    return { parent, ownFileSlot, onOpenAdvanced, session, runCalls, cancel, uploadOwnMap, loadBytes, dispose };
  }

  it('shows the tabs, featured cards without duplicates, and accent-insensitive search', async () => {
    const { parent } = setup();
    await flush();

    const tabs = findAll(parent, (el) => el.getAttribute('role') === 'tab');
    expect(tabs.map((t) => t.textContent)).toStrictEqual([
      STRINGS.libTabCountries,
      STRINGS.libTabRegions,
      STRINGS.libTabHistorical,
      STRINGS.libTabInvented,
    ]);

    const featured = findAll(parent, (el) => el.className === 'lib-card');
    const rows = findAll(parent, (el) => el.className === 'lib-catalog-row');
    expect(featured.map((c) => c.dataset.countryId)).toStrictEqual([...FEATURED_COUNTRY_IDS]);
    expect(rows.map((r) => r.dataset.countryId)).toStrictEqual(['FR']);
    expect(filterNonFeatured(SAMPLE_INDEX.countries).map((c) => c.id)).toStrictEqual(['FR']);

    // Search without accents finds Mexico and hides featured cards (no duplicates).
    const search = findOne(parent, (el) => el.id === 'lib-search-countries')!;
    search.value = 'mexico';
    search.dispatch('input');
    const afterSearch = findAll(parent, (el) => el.className === 'lib-catalog-row');
    expect(afterSearch.map((r) => r.dataset.countryId)).toStrictEqual(['MX']);
    expect(findOne(parent, (el) => el.className === 'lib-card-grid')!.hidden).toBe(true);

    // Unmatched search shows empty message.
    search.value = 'atlantida';
    search.dispatch('input');
    expect(findAll(parent, (el) => el.className === 'lib-catalog-row')).toHaveLength(0);
    expect(findOne(parent, (el) => el.textContent === STRINGS.libEmptySearch)!.hidden).toBe(false);
  });

  it('shows download error and recovers on retry', async () => {
    let attempts = 0;
    const { parent } = setup({
      loadBytes: (url) => {
        if (url === LIBRARY_INDEX_URL && attempts++ === 0) return Promise.resolve(null);
        if (url === LIBRARY_INDEX_URL) return Promise.resolve(encodeJson(SAMPLE_INDEX));
        return Promise.resolve(null);
      },
    });
    await flush();
    expect(allText(parent)).toContain(STRINGS.libLoadError);
    const retryBtn = findOne(parent, (el) => el.textContent === STRINGS.createRetry)!;
    retryBtn.click();
    await flush();
    expect(findAll(parent, (el) => el.className === 'lib-card')).toHaveLength(3);
  });

  it('uses ul/li around catalog buttons (never role=listitem on button)', async () => {
    const { parent } = setup();
    await flush();
    const list = findOne(parent, (el) => el.tagName === 'UL' && el.className === 'lib-catalog')!;
    expect(list).toBeDefined();
    const items = findAll(list, (el) => el.tagName === 'LI');
    expect(items).toHaveLength(1);
    const btn = findOne(items[0]!, (el) => el.tagName === 'BUTTON')!;
    expect(btn.getAttribute('role')).toBeNull();
  });

  it('ignores late index, country and disposed callbacks', async () => {
    // Case 1: slow index + switch to Inventados + create -> late index must NOT wipe progress/cancel.
    let resolveIndex!: (v: Uint8Array | null) => void;
    const s1 = setup({
      loadBytes: (url) => (url === LIBRARY_INDEX_URL ? new Promise((r) => (resolveIndex = r)) : Promise.resolve(null)),
      sessionRun: (() => new Promise(() => {})) as ImportSession['run'],
    });
    await flush();
    findOne(s1.parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    findOne(s1.parent, (el) => el.textContent === STRINGS.libInvUseBtn)!.click();
    await flush();
    findOne(s1.parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    expect(findOne(s1.parent, (el) => el.textContent === STRINGS.libCancelBtn)).toBeDefined();
    expect(allText(s1.parent)).toContain(STRINGS.libStageReading);
    expect(allText(s1.parent)).not.toContain(STRINGS.convStageReading);
    resolveIndex(encodeJson(SAMPLE_INDEX));
    await flush();
    expect(findOne(s1.parent, (el) => el.textContent === STRINGS.libCancelBtn)).toBeDefined();

    // Case 2: slow country + use invented -> late country must NOT replace map or name.
    let resolveCountry!: (v: Uint8Array | null) => void;
    const s2 = setup({
      loadBytes: (url) => {
        if (url === LIBRARY_INDEX_URL) return Promise.resolve(encodeJson(SAMPLE_INDEX));
        if (url === libraryCountryUrl('ES')) return new Promise((r) => (resolveCountry = r));
        return Promise.resolve(null);
      },
    });
    await flush();
    findOne(s2.parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    findOne(s2.parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    findOne(s2.parent, (el) => el.textContent === STRINGS.libInvUseBtn)!.click();
    await flush();
    expect(findOne(s2.parent, (el) => el.id === 'lib-map-name')!.value).toContain('36');
    resolveCountry(encodedCountryJson({ id: 'ES', name: 'España', withRegions: true }));
    await flush();
    expect(findOne(s2.parent, (el) => el.id === 'lib-map-name')!.value).toContain('36');

    // Case 3: disposed (advanced importer opened) -> late index must NOT overwrite parent.
    let resolveLate!: (v: Uint8Array | null) => void;
    const s3 = setup({
      loadBytes: () => new Promise((r) => (resolveLate = r)),
    });
    s3.dispose();
    s3.parent.replaceChildren('ADVANCED');
    resolveLate(encodeJson(SAMPLE_INDEX));
    await flush();
    expect(allText(s3.parent)).toBe('ADVANCED');
  });

  it('never leaves loadingIndex stuck when index finishes while away or after returning', async () => {
    // (a) slow index -> guide -> index arrives during guide -> back to library shows countries.
    let resolveA!: (v: Uint8Array | null) => void;
    const a = setup({
      loadBytes: (url) => (url === LIBRARY_INDEX_URL ? new Promise((r) => (resolveA = r)) : Promise.resolve(null)),
    });
    await flush();
    findOne(a.ownFileSlot, (el) => el.textContent === STRINGS.libOwnFileBtn)!.click();
    await flush();
    resolveA(encodeJson(SAMPLE_INDEX));
    await flush();
    findOne(a.parent, (el) => el.textContent === STRINGS.libGuideBackBtn)!.click();
    await flush();
    expect(findAll(a.parent, (el) => el.className === 'lib-card')).toHaveLength(3);
    expect(allText(a.parent)).not.toContain(STRINGS.libLoading);

    // (b) slow index -> guide -> back -> index arrives after returning -> countries render.
    let resolveB!: (v: Uint8Array | null) => void;
    const b = setup({
      loadBytes: (url) => (url === LIBRARY_INDEX_URL ? new Promise((r) => (resolveB = r)) : Promise.resolve(null)),
    });
    await flush();
    findOne(b.ownFileSlot, (el) => el.textContent === STRINGS.libOwnFileBtn)!.click();
    await flush();
    findOne(b.parent, (el) => el.textContent === STRINGS.libGuideBackBtn)!.click();
    await flush();
    resolveB(encodeJson(SAMPLE_INDEX));
    await flush();
    expect(findAll(b.parent, (el) => el.className === 'lib-card')).toHaveLength(3);
    expect(allText(b.parent)).not.toContain(STRINGS.libLoading);

    // (c) slow index -> invented -> create -> saved -> "Importar otro mapa" shows countries.
    let resolveC!: (v: Uint8Array | null) => void;
    const c = setup({
      loadBytes: (url) => (url === LIBRARY_INDEX_URL ? new Promise((r) => (resolveC = r)) : Promise.resolve(null)),
    });
    await flush();
    findOne(c.parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    findOne(c.parent, (el) => el.textContent === STRINGS.libInvUseBtn)!.click();
    await flush();
    findOne(c.parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush(10);
    resolveC(encodeJson(SAMPLE_INDEX));
    await flush();
    findOne(c.parent, (el) => el.textContent === STRINGS.libImportAnotherBtn)!.click();
    await flush();
    findOne(c.parent, (el) => el.id === 'lib-tab-countries')!.click();
    await flush();
    expect(findAll(c.parent, (el) => el.className === 'lib-card')).toHaveLength(3);
    expect(allText(c.parent)).not.toContain(STRINGS.libLoading);

    // (d) index fails while outside Countries tab -> returning shows error + working Retry.
    let attempts = 0;
    let resolveD!: (v: Uint8Array | null) => void;
    const d = setup({
      loadBytes: (url) => {
        if (url !== LIBRARY_INDEX_URL) return Promise.resolve(null);
        attempts++;
        if (attempts === 1) return new Promise((r) => (resolveD = r));
        return Promise.resolve(encodeJson(SAMPLE_INDEX));
      },
    });
    await flush();
    findOne(d.parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    resolveD(null);
    await flush();
    findOne(d.parent, (el) => el.id === 'lib-tab-countries')!.click();
    await flush();
    expect(allText(d.parent)).toContain(STRINGS.libLoadError);
    findOne(d.parent, (el) => el.textContent === STRINGS.createRetry)!.click();
    await flush();
    expect(findAll(d.parent, (el) => el.className === 'lib-card')).toHaveLength(3);
  });

  it('shows regions grouping, sends regions in convert request, and warns about excluded zones', async () => {
    const { parent, runCalls } = setup();
    await flush();

    // Open Spain (has regions and excluded zone).
    findOne(parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    const grpRegions = findOne(parent, (el) => el.id === 'lib-grp-regions')!;
    expect(grpRegions).toBeDefined();
    expect(allText(parent)).toContain('Peñón Remoto');
    expect(allText(parent)).toContain('No caben en el mapa:');

    grpRegions.click();
    findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush();
    const req = runCalls[0] as { curation: string };
    expect(JSON.parse(req.curation).factionBy.property).toBe('region');

    // Back and open France (no regions).
    const s2 = setup();
    await flush();
    findOne(s2.parent, (el) => el.dataset.countryId === 'FR')!.click();
    await flush();
    expect(findOne(s2.parent, (el) => el.id === 'lib-grp-regions')).toBeUndefined();
    expect(allText(s2.parent)).not.toContain('No caben en el mapa:');
  });

  it('switches to Inventados without any Semilla text, changes geometry on reroll, and restores focus', async () => {
    const { parent } = setup({ seeds: [11, 22] });
    await flush();

    // Arrow keys walk the four tabs from Países to Inventados, focusing each new tab.
    const oldTabCountries = findOne(parent, (el) => el.id === 'lib-tab-countries')!;
    oldTabCountries.dispatch('keydown', { key: 'ArrowRight' });
    await flush();
    const newTabRegions = findOne(parent, (el) => el.id === 'lib-tab-regions')!;
    expect(focusedEls.at(-1)).toBe(newTabRegions);
    newTabRegions.dispatch('keydown', { key: 'ArrowRight' });
    await flush();
    const newTabHistorical = findOne(parent, (el) => el.id === 'lib-tab-historical')!;
    expect(focusedEls.at(-1)).toBe(newTabHistorical);
    newTabHistorical.dispatch('keydown', { key: 'ArrowRight' });
    await flush();
    const newTabInvented = findOne(parent, (el) => el.id === 'lib-tab-invented')!;
    expect(focusedEls.at(-1)).toBe(newTabInvented);
    expect(allText(parent).toLowerCase()).not.toContain('semilla');

    const countBtn = findOne(parent, (el) => el.dataset.count === '16')!;
    countBtn.click();
    await flush();
    expect(focusedEls.at(-1)).toBe(findOne(parent, (el) => el.dataset.count === '16'));
    const beforeDraw = JSON.stringify(canvasLog);
    canvasLog.length = 0;

    const rerollBtn = findOne(parent, (el) => el.textContent === STRINGS.libInvReroll)!;
    rerollBtn.click();
    await flush();
    expect(focusedEls.at(-1)).toBe(findOne(parent, (el) => el.textContent === STRINGS.libInvReroll));
    expect(JSON.stringify(canvasLog)).not.toBe(beforeDraw);

    findOne(parent, (el) => el.textContent === STRINGS.libInvUseBtn)!.click();
    await flush();
    expect(findOne(parent, (el) => el.id === 'lib-grp-regions')).toBeUndefined();
    expect(findOne(parent, (el) => el.id === 'lib-map-name')!.value).toContain('16');
  });

  it('double-clicking "Crear mapa" uploads once, disables cancel during upload, and shows saved card', async () => {
    let resolveRun!: (v: unknown) => void;
    let resolveUpload!: (v: unknown) => void;
    const { parent, session, uploadOwnMap } = setup({
      sessionRun: (() =>
        new Promise((resolve) => {
          resolveRun = resolve as (v: unknown) => void;
        })) as ImportSession['run'],
      uploadOwnMap: () =>
        new Promise((resolve) => {
          resolveUpload = resolve as (v: unknown) => void;
        }) as ReturnType<PlayNet['uploadOwnMap']>,
    });
    await flush();
    findOne(parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();

    const createBtn = findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)!;
    createBtn.click();
    createBtn.click();
    expect(session.run).toHaveBeenCalledTimes(1);

    resolveRun({ ok: true, package: fakePkg() });
    await flush(10);
    expect(uploadOwnMap).toHaveBeenCalledTimes(1);
    const cancelDuringUpload = findOne(parent, (el) => el.textContent === STRINGS.libCancelBtn)!;
    expect(cancelDuringUpload.disabled).toBe(true);

    resolveUpload({ ok: true, value: fakeOwnMap('España') });
    await flush(10);
    expect(allText(parent)).toContain(STRINGS.libSavedHeading);
    const matchLink = findOne(parent, (el) => el.textContent === STRINGS.libCreateMatchBtn)!;
    expect(matchLink.getAttribute('href')).toBe('?create=1&map=u-abc1234567890def');
  });

  it('distinguishes uncertain upload failure, clear refusal, auth expiry, and retries without re-converting', async () => {
    // Uncertain network failure -> says unknown + link to ?maps=1; retry reuses package without re-running worker.
    let calls = 0;
    const s1 = setup({
      uploadOwnMap: () => {
        calls++;
        if (calls === 1) return Promise.resolve({ ok: false as const, outcome: 'network', status: undefined });
        return Promise.resolve({ ok: true as const, value: fakeOwnMap('España') });
      },
    });
    await flush();
    findOne(s1.parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    findOne(s1.parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush(10);
    expect(allText(s1.parent)).toContain(STRINGS.convUploadErrTitle);
    expect(allText(s1.parent)).toContain(STRINGS.convUploadUncertainNote);
    expect(findOne(s1.parent, (el) => el.getAttribute('href') === '?maps=1')).toBeDefined();

    findOne(s1.parent, (el) => el.textContent === STRINGS.createRetry)!.click();
    await flush(10);
    expect(s1.session.run).toHaveBeenCalledTimes(1);
    expect(s1.uploadOwnMap).toHaveBeenCalledTimes(2);
    expect(allText(s1.parent)).toContain(STRINGS.libSavedHeading);

    // Clear refusal keeps convErrNoQuotaNote.
    const s2 = setup({
      uploadOwnMap: () => Promise.resolve({ ok: false as const, outcome: 'map-limit', status: 409 }),
    });
    await flush();
    findOne(s2.parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    findOne(s2.parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush(10);
    expect(allText(s2.parent)).toContain(STRINGS.convErrNoQuotaNote);
    expect(allText(s2.parent)).not.toContain(STRINGS.convUploadUncertainNote);

    // Expired session shows sign-in link.
    const s3 = setup({
      uploadOwnMap: () => Promise.resolve({ ok: false as const, outcome: 'unauthorized', status: 401 }),
    });
    await flush();
    findOne(s3.parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    findOne(s3.parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush(10);
    const signIn = findOne(s3.parent, (el) => el.textContent === STRINGS.accountSignIn)!;
    expect(signIn).toBeDefined();
    expect(signIn.getAttribute('href')).toBe('https://example.test/auth/start?return=%3Fimport%3D1');
  });

  it('cancelling guide inspect on back ignores late result', async () => {
    let resolveInspect!: (v: unknown) => void;
    const { parent, ownFileSlot, onOpenAdvanced, cancel } = setup({
      sessionRun: (() =>
        new Promise((resolve) => {
          resolveInspect = resolve as (v: unknown) => void;
        })) as ImportSession['run'],
    });
    await flush();
    findOne(ownFileSlot, (el) => el.textContent === STRINGS.libOwnFileBtn)!.click();
    await flush();
    const input = findOne(parent, (el) => el.type === 'file')!;
    input.files = [new File(['{}'], 'map.geojson', { type: 'application/json' })];
    input.dispatch('change');
    await flush();

    findOne(parent, (el) => el.textContent === STRINGS.libGuideOpenBtn)!.click();
    findOne(parent, (el) => el.textContent === STRINGS.libGuideBackBtn)!.click();
    expect(cancel).toHaveBeenCalledTimes(1);

    resolveInspect({ ok: true, summary: { features: 2, skippedNull: 0, positions: 8, extent: null, properties: [] } });
    await flush(10);
    expect(onOpenAdvanced).not.toHaveBeenCalled();
  });

  it('cancelling during conversion stops it and never uploads', async () => {
    let resolveRun!: (v: unknown) => void;
    const { parent, cancel, uploadOwnMap } = setup({
      sessionRun: (() =>
        new Promise((resolve) => {
          resolveRun = resolve as (v: unknown) => void;
        })) as ImportSession['run'],
    });
    await flush();
    findOne(parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();

    findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    const cancelBtn = findOne(parent, (el) => el.textContent === STRINGS.libCancelBtn)!;
    cancelBtn.click();
    expect(cancel).toHaveBeenCalledTimes(1);

    // Late completion must still never upload.
    resolveRun({ ok: true, package: fakePkg() });
    await flush(10);
    expect(uploadOwnMap).not.toHaveBeenCalled();
    expect(findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)).toBeDefined();
  });

  it('opens the 3-step own-file guide and hands off to the advanced importer', async () => {
    const { parent, ownFileSlot, onOpenAdvanced } = setup();
    await flush();

    findOne(ownFileSlot, (el) => el.textContent === STRINGS.libOwnFileBtn)!.click();
    await flush();
    expect(allText(parent)).toContain(STRINGS.libGuideHeading);

    findOne(parent, (el) => el.textContent === STRINGS.libGuideOpenBtn)!.click();
    expect(onOpenAdvanced).toHaveBeenCalledTimes(1);
  });

  it('takes "Volver" out of the own-file guide, and brings it back from the advanced importer', async () => {
    let volver: (() => void) | undefined;
    let resume: (() => void) | undefined;
    const parent = new FakeEl('div');
    const ownFileSlot = new FakeEl('div');
    mountImportLibrary(parent as unknown as HTMLElement, {
      session: { run: vi.fn(), cancel: vi.fn(), running: () => false } as unknown as ImportSession,
      net: {} as PlayNet,
      loadBytes: () => Promise.resolve(null),
      catalogueLoader: () => Promise.resolve([]),
      ownFileSlot: ownFileSlot as unknown as HTMLElement,
      onOpenAdvanced: (_handoff, back) => {
        resume = back;
      },
      setBackAction: (action) => {
        volver = action;
      },
    });
    await flush();
    const openGuide = (): void => findOne(ownFileSlot, (el) => el.textContent === STRINGS.libOwnFileBtn)!.click();

    openGuide();
    volver!();
    expect(allText(parent)).not.toContain(STRINGS.libGuideHeading);
    expect(findOne(parent, (el) => el.id === 'lib-tab-countries')).toBeDefined();
    expect(volver).toBeUndefined();

    openGuide();
    findOne(parent, (el) => el.textContent === STRINGS.libGuideOpenBtn)!.click();
    parent.replaceChildren();
    resume!();
    expect(allText(parent)).toContain(STRINGS.libGuideHeading);
    volver!();
    expect(findOne(parent, (el) => el.id === 'lib-tab-countries')).toBeDefined();
  });

  it('bypasses the library when reimporting an existing map', () => {
    const branch = importMainSource.match(/if \(reimportMapId !== undefined\) \{[\s\S]*?\n      \}/)?.[0] ?? '';
    expect(branch).toContain('showStep1();');
    expect(branch).toContain('return;');
    expect(branch).not.toContain('showLibrary');
  });

  it('positions inset zones inside insetRects in layoutLibraryPreview', () => {
    const layout = layoutLibraryPreview(SAMPLE_ES, 800, 520, 'regions', 18);
    expect(layout.polygons.length).toBeGreaterThanOrEqual(3);
    expect(layout.insetRects).toHaveLength(1);
    const rect = layout.insetRects[0]!;
    expect(rect.x).toBeGreaterThan(0);
    expect(rect.y).toBeGreaterThan(0);
    const insetPoly = layout.polygons.find((p) => p.name === 'Sevilla')!;
    expect(insetPoly).toBeDefined();
    for (const [x, y] of insetPoly.outer) {
      expect(x).toBeGreaterThanOrEqual(rect.x - 0.5);
      expect(x).toBeLessThanOrEqual(rect.x + rect.w + 0.5);
      expect(y).toBeGreaterThanOrEqual(rect.y - 0.5);
      expect(y).toBeLessThanOrEqual(rect.y + rect.h + 0.5);
    }
  });

  it('colors zones by key even when two zones share the same name', () => {
    const dupMap: LibraryMap = {
      id: 'XX',
      name: 'Dup',
      zones: [
        { key: 'a', name: 'Mismo', region: 'Norte', polygons: [{ outer: squareRing(0, 0, 1), holes: [] }] },
        { key: 'b', name: 'Mismo', region: 'Sur', polygons: [{ outer: squareRing(2, 0, 1), holes: [] }] },
      ],
      exclude: [],
      regions: ['Norte', 'Sur'],
      params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
      insets: [],
    };
    const byZones = layoutLibraryPreview(dupMap, 800, 520, 'zones', 18);
    expect(byZones.polygons).toHaveLength(2);
    expect(byZones.polygons[0]!.color).not.toBe(byZones.polygons[1]!.color);

    const byRegions = layoutLibraryPreview(dupMap, 800, 520, 'regions', 18);
    expect(byRegions.polygons).toHaveLength(2);
    expect(byRegions.polygons[0]!.color).not.toBe(byRegions.polygons[1]!.color);

    const stored: LibraryMap = {
      ...dupMap,
      zones: dupMap.zones.map((zone, i) => ({ ...zone, color: i === 0 ? '#123456' : '#654321' })),
      regionColors: ['#abcdef', '#fedcba'],
    };
    const storedZones = layoutLibraryPreview(stored, 800, 520, 'zones', 18);
    expect(storedZones.polygons.find((p) => p.name === 'Mismo' && p.color === '#123456')).toBeDefined();
    expect(storedZones.polygons.find((p) => p.color === '#654321')).toBeDefined();
    const storedRegions = layoutLibraryPreview(stored, 800, 520, 'regions', 18);
    expect(storedRegions.polygons.map((p) => p.color).sort()).toStrictEqual(['#abcdef', '#fedcba']);
  });

  it('derives an unsigned 32-bit seed from crypto.getRandomValues', () => {
    const seed = randomUint32({
      getRandomValues: (arr) => {
        arr[0] = 0xff;
        arr[1] = 0x00;
        arr[2] = 0x01;
        arr[3] = 0x02;
        return arr;
      },
    });
    expect(seed).toBe(0xff000102);
  });
});

describe('map library UI: Regiones tab', () => {
  const prevDoc = globalThis.document;
  const prevWin = (globalThis as unknown as { window?: unknown }).window;

  const REGION_INDEX: LibraryIndex = {
    countries: SAMPLE_INDEX.countries,
    regions: [
      { id: 'eu-east', name: 'Europa del Este', continent: 'Europa', modes: { countries: 2, provinces: 3 }, bytes: 200 },
      { id: 'eu', name: 'Europa', continent: 'Europa', modes: { countries: 4 }, bytes: 400 },
      { id: 'eu-west', name: 'Europa del Oeste', continent: 'Europa', modes: { countries: 2, provinces: 2 }, bytes: 200 },
      { id: 'am-south', name: 'América del Sur', continent: 'América', modes: { countries: 2, provinces: 2 }, bytes: 200 },
    ],
  };

  function makeSubregion(
    id: string,
    name: string,
    continent: string,
    c1: [string, string],
    c2: [string, string],
    extra: { seas?: unknown; excludeSecond?: boolean } = {},
  ): Uint8Array {
    const seas = extra.seas === undefined ? {} : { seas: extra.seas };
    return encodeJson({
      v: 1,
      id,
      name,
      continent,
      countries: [
        { id: c1[0], name: c1[1] },
        { id: c2[0], name: c2[1] },
      ],
      parts: [],
      zones: [
        { k: `${c1[0]}:z1`, n: `${c1[1]} Norte`, c: c1[0] },
        { k: `${c1[0]}:z2`, n: `${c1[1]} Sur`, c: c1[0] },
        { k: `${c2[0]}:z1`, n: `${c2[1]} Este`, c: c2[0] },
      ],
      grid: 0.1,
      geometry: [
        [0, [[encodeRingBase64Url([[0, 0], [10, 0], [10, 10], [0, 10]])]]],
        [1, [[encodeRingBase64Url([[0, 10], [10, 10], [10, 20], [0, 20]])]]],
        [2, [[encodeRingBase64Url([[10, 0], [20, 0], [20, 10], [10, 10]])]]],
      ],
      modes: {
        countries: {
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          insets: [],
          exclude: extra.excludeSecond ? [c2[0]] : [],
          omit: [],
          leftOut: [],
          ...seas,
        },
        provinces: {
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          insets: [],
          exclude: extra.excludeSecond ? [`${c2[0]}:z1`] : [],
          omit: [],
          leftOut: [],
          ...seas,
        },
      },
    });
  }

  function makeContinent(): Uint8Array {
    return encodeJson({
      v: 1,
      id: 'eu',
      name: 'Europa',
      continent: 'Europa',
      countries: [
        { id: 'PL', name: 'Polonia' },
        { id: 'UA', name: 'Ucrania' },
        { id: 'FR', name: 'Francia' },
        { id: 'ES', name: 'España' },
      ],
      parts: ['eu-east', 'eu-west'],
      modes: {
        countries: {
          params: { side: 2048, margin: 0.02, minPieceSize: 40, projection: 'laea', tiling: false },
          insets: [],
          exclude: [],
          omit: [],
          leftOut: [],
        },
      },
    });
  }

  const FILES: Record<string, () => Uint8Array> = {
    [LIBRARY_INDEX_URL]: () => encodeJson({ v: 1, ...REGION_INDEX }),
    [libraryRegionUrl('eu-east')]: () => makeSubregion('eu-east', 'Europa del Este', 'Europa', ['PL', 'Polonia'], ['UA', 'Ucrania']),
    [libraryRegionUrl('eu-west')]: () => makeSubregion('eu-west', 'Europa del Oeste', 'Europa', ['FR', 'Francia'], ['ES', 'España']),
    [libraryRegionUrl('am-south')]: () => makeSubregion('am-south', 'América del Sur', 'América', ['AR', 'Argentina'], ['CL', 'Chile']),
    [libraryRegionUrl('eu')]: () => makeContinent(),
  };

  function setupRegions(overrides?: {
    loadBytes?: (url: string) => Promise<Uint8Array | null>;
    sessionRun?: ImportSession['run'];
    phone?: boolean;
    reducedMotion?: boolean;
  }) {
    const parent = new FakeEl('div');
    const ownFileSlot = new FakeEl('div');
    const runCalls: unknown[] = [];
    const cancel = vi.fn();
    const session: ImportSession = {
      run: vi.fn((req, onStage) => {
        runCalls.push(req);
        if (overrides?.sessionRun !== undefined) return overrides.sessionRun(req, onStage);
        return Promise.resolve({ ok: true, package: fakePkg() } as never);
      }) as ImportSession['run'],
      cancel,
      running: () => false,
    };
    const uploadOwnMap = vi.fn((name: string) => Promise.resolve({ ok: true as const, value: fakeOwnMap(name) }));
    const net = { uploadOwnMap } as unknown as PlayNet;
    const loadBytes = vi.fn(
      overrides?.loadBytes ?? ((url: string) => Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null)),
    );
    let volver: (() => void) | undefined;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: overrides?.phone ? 390 : 1280,
      matchMedia: (q: string) => ({
        matches:
          q.includes('max-width: 900px')
            ? overrides?.phone === true
            : q.includes('prefers-reduced-motion: reduce')
              ? overrides?.reducedMotion === true
              : false,
      }),
    };
    const dispose = mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net,
      loadBytes,
      catalogueLoader: () => Promise.resolve([]),
      ownFileSlot: ownFileSlot as unknown as HTMLElement,
      onOpenAdvanced: vi.fn(),
      setBackAction: (action) => {
        volver = action;
      },
    });
    return { parent, ownFileSlot, session, runCalls, cancel, uploadOwnMap, loadBytes, dispose, volver: () => volver };
  }

  beforeEach(() => {
    focusedEls.length = 0;
    (globalThis as unknown as { document: { createElement: (tag: string) => FakeEl } }).document = {
      createElement: (tag: string) => new FakeEl(tag),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    if (prevDoc === undefined) delete (globalThis as unknown as { document?: unknown }).document;
    else (globalThis as unknown as { document: unknown }).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as unknown as { window?: unknown }).window;
    else (globalThis as unknown as { window: unknown }).window = prevWin;
  });

  it('derives continents dynamically, uses real thumbnails, and hides provinces on whole continents', async () => {
    const { parent } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();

    const contBtns = findAll(parent, (el) => el.className === 'reg-cont-btn');
    expect(contBtns.map((b) => b.textContent)).toStrictEqual(['América', 'Europa']);

    contBtns.find((b) => b.dataset.continent === 'Europa')!.click();
    const cards = findAll(parent, (el) => el.dataset.regionId !== undefined);
    // Whole continent comes first.
    expect(cards.map((c) => c.dataset.regionId)).toStrictEqual(['eu', 'eu-east', 'eu-west']);
    const thumb = findOne(cards[0]!, (el) => el.tagName === 'IMG')!;
    expect(thumb.getAttribute('src')).toBe(libraryRegionThumbUrl('eu', 'countries'));

    // Whole continent offers only countries mode.
    expect(findOne(parent, (el) => el.id === 'lib-reg-mode-countries')).toBeDefined();
    expect(findOne(parent, (el) => el.id === 'lib-reg-mode-provinces')).toBeUndefined();
    expect(allText(parent)).toContain(STRINGS.libRegionWholeNote);
    expect(allText(parent)).toContain('3 min');

    // Picking a subregion reveals provinces mode with faction count & approx duration.
    findOne(parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    expect(findOne(parent, (el) => el.id === 'lib-reg-mode-provinces')).toBeDefined();
    expect(allText(parent)).toContain('2 facciones · aprox. 1 min');
    expect(allText(parent)).toContain('3 facciones · aprox. 2 min');
  });

  it('takes "Volver" and step I back from the review to the choice, keeping tab, continent, mode and search', async () => {
    const s = setupRegions();
    await flush();
    findOne(s.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    expect(s.volver()).toBeUndefined();

    const toReview = async (): Promise<void> => {
      click(s.parent, (el) => el.id === 'lib-reg-continue');
      await flush(10);
      expect(findOne(s.parent, (el) => el.id === 'lib-map-name')).toBeDefined();
    };
    const expectChoiceKept = (): void => {
      expect(s.volver()).toBeUndefined();
      expect(findOne(s.parent, (el) => el.id === 'lib-tab-regions')!.getAttribute('aria-selected')).toBe('true');
      expect(findOne(s.parent, (el) => el.id === 'lib-search-regions')!.value).toBe('oeste');
      expect(findOne(s.parent, (el) => el.dataset.regionId === 'eu-west')!.getAttribute('aria-pressed')).toBe('true');
      expect(findOne(s.parent, (el) => el.id === 'lib-reg-mode-provinces')!.getAttribute('aria-pressed')).toBe('true');
    };
    findAll(s.parent, (el) => el.className === 'reg-cont-btn').find((b) => b.dataset.continent === 'Europa')!.click();
    const search = findOne(s.parent, (el) => el.id === 'lib-search-regions')!;
    search.value = 'oeste';
    search.dispatch('input');
    click(s.parent, (el) => el.id === 'lib-reg-mode-provinces');

    await toReview();
    s.volver()!();
    expectChoiceKept();

    await toReview();
    const stepOne = findOne(s.parent, (el) => el.className === 'import-step is-done')!;
    expect(stepOne.tagName).toBe('BUTTON');
    stepOne.click();
    expectChoiceKept();
    // On the choice itself step I is plain text again.
    expect(findAll(s.parent, (el) => el.className.startsWith('import-step ') && el.tagName === 'BUTTON')).toHaveLength(0);
  });

  it('leaves "Volver" alone while creating and on the saved step, and returns to the review from errors', async () => {
    let resolveRun!: (res: never) => void;
    const s = setupRegions({ sessionRun: () => new Promise((resolve) => (resolveRun = resolve)) });
    await flush();
    findOne(s.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findAll(s.parent, (el) => el.className === 'reg-cont-btn').find((b) => b.dataset.continent === 'Europa')!.click();
    click(s.parent, (el) => el.dataset.regionId === 'eu-east');
    click(s.parent, (el) => el.id === 'lib-reg-continue');
    await flush(10);
    const create = async (): Promise<void> => {
      click(s.parent, (el) => el.textContent === STRINGS.libCreateBtn);
      await flush(10);
    };
    await create();
    expect(s.volver()).toBeUndefined();
    expect(findAll(s.parent, (el) => el.className.startsWith('import-step ') && el.tagName === 'BUTTON')).toHaveLength(0);

    resolveRun({ ok: false, problem: 'worker-failed' } as never);
    await flush(10);
    expect(findOne(s.parent, (el) => el.textContent === STRINGS.libBackReviewBtn)).toBeDefined();
    s.volver()!();
    expect(findOne(s.parent, (el) => el.id === 'lib-map-name')).toBeDefined();

    await create();
    resolveRun({ ok: true, package: fakePkg() } as never);
    await flush(10);
    expect(allText(s.parent)).toContain(STRINGS.libSavedHeading);
    expect(s.volver()).toBeUndefined();
  });

  it('shows no play time on the region cards, but keeps it in the panel for whole continents', async () => {
    const { parent } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findAll(parent, (el) => el.className === 'reg-cont-btn').find((b) => b.dataset.continent === 'Europa')!.click();
    const meta = (id: string): string =>
      findOne(findOne(parent, (el) => el.dataset.regionId === id)!, (el) => el.className.startsWith('lib-card-meta'))!.textContent;
    expect(meta('eu')).toBe('4 países');
    expect(meta('eu-east')).toBe('2 países · 3 provincias');
    click(parent, (el) => el.dataset.regionId === 'eu');
    expect(allText(findOne(parent, (el) => el.id === 'lib-reg-mode-countries')!)).toContain('aprox. 3 min');
  });

  it('shows the provinces picture only on the chosen card, and only once it has loaded', async () => {
    const probes: FakeEl[] = [];
    (globalThis as unknown as { document: { createElement: (tag: string) => FakeEl } }).document = {
      createElement: (tag: string) => {
        const el = new FakeEl(tag);
        if (tag === 'img') probes.push(el);
        return el;
      },
    };
    const { parent } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findAll(parent, (el) => el.className === 'reg-cont-btn').find((b) => b.dataset.continent === 'Europa')!.click();
    const src = (id: string): string =>
      findOne(findOne(parent, (el) => el.dataset.regionId === id)!, (el) => el.tagName === 'IMG')!.getAttribute('src')!;
    const lastProbe = (): FakeEl => probes[probes.length - 1]!;

    click(parent, (el) => el.dataset.regionId === 'eu-east');
    click(parent, (el) => el.id === 'lib-reg-mode-provinces');
    // A missing picture never loads: the countries one stays.
    expect(src('eu-east')).toBe(libraryRegionThumbUrl('eu-east', 'countries'));
    expect(lastProbe().getAttribute('src')).toBe(libraryRegionThumbUrl('eu-east', 'provinces'));
    lastProbe().dispatch('load');
    expect(src('eu-east')).toBe(libraryRegionThumbUrl('eu-east', 'provinces'));
    expect(src('eu-west')).toBe(libraryRegionThumbUrl('eu-west', 'countries'));

    click(parent, (el) => el.id === 'lib-reg-mode-countries');
    expect(src('eu-east')).toBe(libraryRegionThumbUrl('eu-east', 'countries'));

    click(parent, (el) => el.id === 'lib-reg-mode-provinces');
    const late = lastProbe();
    click(parent, (el) => el.dataset.regionId === 'eu-west');
    late.dispatch('load');
    expect(src('eu-east')).toBe(libraryRegionThumbUrl('eu-east', 'countries'));
  });

  it('searches regions without accents across all continents and hides continent strip', async () => {
    const { parent } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();

    const search = findOne(parent, (el) => el.id === 'lib-search-regions')!;
    search.value = 'america';
    search.dispatch('input');
    expect(findOne(parent, (el) => el.className === 'reg-continents')!.hidden).toBe(true);
    const matches = findAll(parent, (el) => el.dataset.regionId !== undefined);
    expect(matches.map((c) => c.dataset.regionId)).toStrictEqual(['am-south']);

    search.value = 'atlantida';
    search.dispatch('input');
    expect(findAll(parent, (el) => el.dataset.regionId !== undefined)).toHaveLength(0);
    expect(findOne(parent, (el) => el.textContent === STRINGS.libEmptyRegionsSearch)!.hidden).toBe(false);
    expect(findOne(parent, (el) => el.id === 'lib-reg-mode-panel')!.hidden).toBe(true);
  });

  it('downloads multi-file continents once with progress, supports retry, cancel, and ignores late answers', async () => {
    // 1) Cache reuse + retry after partial failure.
    let failWest = true;
    const s1 = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu-west') && failWest) {
          failWest = false;
          return Promise.resolve(null);
        }
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s1.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s1.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s1.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(10);
    expect(allText(s1.parent)).toContain('Europa');
    expect(allText(s1.parent)).toContain('No se ha podido descargar «Europa»');

    // Picking a different region hides/clears the sticky error.
    findOne(s1.parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    const errAlert = findOne(s1.parent, (el) => el.getAttribute('role') === 'alert');
    expect(errAlert?.hidden).toBe(true);

    // Retry from a fresh failure on Europa still works and only re-fetches missing part.
    failWest = true;
    findOne(s1.parent, (el) => el.dataset.regionId === 'eu')!.click();
    findOne(s1.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(10);
    expect(allText(s1.parent)).toContain('No se ha podido descargar «Europa»');
    findOne(s1.parent, (el) => el.textContent === STRINGS.createRetry)!.click();
    await flush(10);
    expect(findOne(s1.parent, (el) => el.id === 'lib-map-name')!.value).toBe('Europa');
    expect(findOne(s1.parent, (el) => el.id === 'lib-grp-provinces')).toBeUndefined();

    // Only missing part was re-downloaded; eu and eu-east were fetched once.
    const urls1 = s1.loadBytes.mock.calls.map((c) => c[0]);
    expect(urls1.filter((u) => u === libraryRegionUrl('eu'))).toHaveLength(1);
    expect(urls1.filter((u) => u === libraryRegionUrl('eu-east'))).toHaveLength(1);

    // Returning and opening eu-east again does NOT re-fetch it.
    findOne(s1.parent, (el) => el.textContent === STRINGS.libBackChooseBtn)!.click();
    await flush();
    findOne(s1.parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    findOne(s1.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush();
    expect(findOne(s1.parent, (el) => el.id === 'lib-map-name')!.value).toBe('Europa del Este');
    expect(s1.loadBytes.mock.calls.map((c) => c[0]).filter((u) => u === libraryRegionUrl('eu-east'))).toHaveLength(1);

    // 2) Cancel download and ignore late response.
    let resolveLate!: (v: Uint8Array | null) => void;
    const s2 = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu-east')) return new Promise((r) => (resolveLate = r));
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s2.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s2.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s2.parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    findOne(s2.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush();
    const cancelBtn = findOne(s2.parent, (el) => el.textContent === STRINGS.libCancelBtn)!;
    cancelBtn.click();
    await flush();
    expect(findOne(s2.parent, (el) => el.id === 'lib-reg-continue')).toBeDefined();

    resolveLate(FILES[libraryRegionUrl('eu-east')]!());
    await flush(10);
    // Late answer must NOT jump to step 2.
    expect(findOne(s2.parent, (el) => el.id === 'lib-map-name')).toBeUndefined();
  });

  it('uses default names for countries/provinces modes and keeps custom edited names', async () => {
    const { parent, runCalls } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    findOne(parent, (el) => el.id === 'lib-reg-mode-provinces')!.click();
    findOne(parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(10);

    const nameInput = findOne(parent, (el) => el.id === 'lib-map-name')!;
    expect(nameInput.value).toBe('Europa del Este · Provincias');

    findOne(parent, (el) => el.id === 'lib-grp-countries')!.click();
    expect(nameInput.value).toBe('Europa del Este');

    // Editing name preserves custom name when toggling mode.
    nameInput.value = 'Mi Europa';
    nameInput.dispatch('input');
    findOne(parent, (el) => el.id === 'lib-grp-provinces')!.click();
    expect(nameInput.value).toBe('Mi Europa');

    findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    await flush(10);
    expect(runCalls).toHaveLength(1);
    const req = runCalls[0] as { name: string; curation: string };
    expect(req.name).toBe('Mi Europa');
    expect(JSON.parse(req.curation).factions).toHaveLength(3);
  });

  it('scrolls, focuses and announces mode choice on phone, respecting reduced motion', async () => {
    const smooth = setupRegions({ phone: true, reducedMotion: false });
    await flush();
    findOne(smooth.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(smooth.parent, (el) => el.dataset.regionId === 'am-south')!.click();
    const panel1 = findOne(smooth.parent, (el) => el.id === 'lib-reg-mode-panel')!;
    expect(panel1.scrollCalls).toStrictEqual([{ behavior: 'smooth', block: 'nearest' }]);
    expect(focusedEls.at(-1)).toBe(panel1);
    const announcer1 = findOne(smooth.parent, (el) => el.className === 'lib-sr-only')!;
    expect(announcer1.textContent).toContain('América del Sur');

    const reduced = setupRegions({ phone: true, reducedMotion: true });
    await flush();
    findOne(reduced.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(reduced.parent, (el) => el.dataset.regionId === 'am-south')!.click();
    const panel2 = findOne(reduced.parent, (el) => el.id === 'lib-reg-mode-panel')!;
    expect(panel2.scrollCalls).toStrictEqual([{ behavior: 'auto', block: 'nearest' }]);
  });

  it('shows slow conversion hint only after conversion runs for 4 seconds', async () => {
    vi.useFakeTimers();
    let resolveRun!: (v: unknown) => void;
    const { parent } = setupRegions({
      sessionRun: (() => new Promise((r) => { resolveRun = r as (v: unknown) => void; })) as ImportSession['run'],
    });
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(parent, (el) => el.dataset.regionId === 'eu-east')!.click();
    findOne(parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(10);

    findOne(parent, (el) => el.textContent === STRINGS.libCreateBtn)!.click();
    const note = findOne(parent, (el) => el.className === 'lib-slow-note')!;
    expect(note.hidden).toBe(true);

    vi.advanceTimersByTime(4000);
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(STRINGS.libSlowConversionNote);
    const pct = findOne(parent, (el) => el.className === 'conv-prog-pct hud-num')!;
    const bar = findOne(parent, (el) => el.getAttribute('role') === 'progressbar')!;
    expect(pct.textContent).toBe(STRINGS.libStageInProgress);
    expect(bar.getAttribute('aria-valuenow')).toBeNull();

    resolveRun({ ok: true, package: fakePkg() });
    await flush(10);
  });

  it('keeps continent button instances (preserving focus) when switching continents', async () => {
    const { parent } = setupRegions();
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();

    const euBtnBefore = findOne(parent, (el) => el.dataset.continent === 'Europa')!;
    euBtnBefore.click();
    const euBtnAfter = findOne(parent, (el) => el.dataset.continent === 'Europa')!;
    expect(euBtnAfter).toBe(euBtnBefore);
    expect(euBtnAfter.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows unavailable message with reload when cached index has no regions', async () => {
    let calls = 0;
    const { parent } = setupRegions({
      loadBytes: (url) => {
        if (url === LIBRARY_INDEX_URL) {
          calls++;
          if (calls === 1) return Promise.resolve(encodeJson({ v: 1, countries: SAMPLE_INDEX.countries }));
          return Promise.resolve(encodeJson({ v: 1, ...REGION_INDEX }));
        }
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();

    expect(allText(parent)).toContain(STRINGS.libRegionsUnavailable);
    expect(allText(parent)).not.toContain(STRINGS.libEmptyRegionsSearch);

    findOne(parent, (el) => el.textContent === STRINGS.libRegionsReload)!.click();
    await flush();
    expect(findAll(parent, (el) => el.className === 'reg-cont-btn').length).toBeGreaterThan(0);
  });

  it('advances download counter and handles cancel and tab change while parts are downloading', async () => {
    // 1) Counter advances 1 de 3 -> 2 de 3 -> 3 de 3
    let resolveEast1!: (v: Uint8Array | null) => void;
    let resolveWest1!: (v: Uint8Array | null) => void;
    const s1 = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu-east')) return new Promise((r) => (resolveEast1 = r));
        if (url === libraryRegionUrl('eu-west')) return new Promise((r) => (resolveWest1 = r));
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s1.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s1.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s1.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(6);
    expect(allText(s1.parent)).toContain('1 de 3');
    resolveEast1(FILES[libraryRegionUrl('eu-east')]!());
    await flush(6);
    expect(allText(s1.parent)).toContain('2 de 3');
    resolveWest1(FILES[libraryRegionUrl('eu-west')]!());
    await flush(10);
    expect(findOne(s1.parent, (el) => el.id === 'lib-map-name')!.value).toBe('Europa');

    // 2) Cancel while parts are downloading ignores late part responses
    let resolveEast2!: (v: Uint8Array | null) => void;
    let resolveWest2!: (v: Uint8Array | null) => void;
    const s2 = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu-east')) return new Promise((r) => (resolveEast2 = r));
        if (url === libraryRegionUrl('eu-west')) return new Promise((r) => (resolveWest2 = r));
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s2.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s2.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s2.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(6);
    expect(allText(s2.parent)).toContain('1 de 3');
    findOne(s2.parent, (el) => el.textContent === STRINGS.libCancelBtn)!.click();
    await flush();
    resolveEast2(FILES[libraryRegionUrl('eu-east')]!());
    resolveWest2(FILES[libraryRegionUrl('eu-west')]!());
    await flush(10);
    expect(findOne(s2.parent, (el) => el.id === 'lib-map-name')).toBeUndefined();
    expect(findOne(s2.parent, (el) => el.id === 'lib-reg-continue')).toBeDefined();

    // 3) Tab change while parts are downloading ignores late responses and clears loading state
    let resolveEast3!: (v: Uint8Array | null) => void;
    let resolveWest3!: (v: Uint8Array | null) => void;
    const s3 = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu-east')) return new Promise((r) => (resolveEast3 = r));
        if (url === libraryRegionUrl('eu-west')) return new Promise((r) => (resolveWest3 = r));
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s3.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s3.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s3.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(6);
    findOne(s3.parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    resolveEast3(FILES[libraryRegionUrl('eu-east')]!());
    resolveWest3(FILES[libraryRegionUrl('eu-west')]!());
    await flush(10);
    expect(findOne(s3.parent, (el) => el.id === 'lib-map-name')).toBeUndefined();
    findOne(s3.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    expect(findOne(s3.parent, (el) => el.id === 'lib-reg-continue')).toBeDefined();
    expect(allText(s3.parent)).not.toContain('Descargando mapa');
  });

  const seaFiles = (context: () => Promise<Uint8Array | null>) => (url: string): Promise<Uint8Array | null> => {
    if (url === LIBRARY_CONTEXT_URL) return context();
    if (url === libraryCountryUrl('ES')) {
      return Promise.resolve(encodedCountryJson({ id: 'ES', name: 'España', withRegions: false, withSea: true }));
    }
    if (url === libraryRegionUrl('eu-east')) {
      return Promise.resolve(
        makeSubregion('eu-east', 'Europa del Este', 'Europa', ['PL', 'Polonia'], ['UA', 'Ucrania'], { seas: SEA }),
      );
    }
    return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
  };

  const create = (parent: FakeEl): void => click(parent, (el) => el.textContent === STRINGS.libCreateBtn);

  async function openSeaMap(parent: FakeEl, which: 'country' | 'region'): Promise<void> {
    await flush();
    if (which === 'region') {
      click(parent, (el) => el.id === 'lib-tab-regions');
      await flush();
      click(parent, (el) => el.dataset.continent === 'Europa');
      click(parent, (el) => el.dataset.regionId === 'eu-east');
      click(parent, (el) => el.id === 'lib-reg-continue');
    } else {
      click(parent, (el) => el.dataset.countryId === 'ES');
    }
    await flush(10);
  }

  const contextFetches = (calls: readonly unknown[][]): number => calls.filter((c) => c[0] === LIBRARY_CONTEXT_URL).length;

  for (const which of ['country', 'region'] as const) {
    it(`sends the shared neighbours file with a ${which} map and fetches it once`, async () => {
      const s = setupRegions({
        loadBytes: seaFiles(() => Promise.resolve(CONTEXT_BYTES)),
        sessionRun: (() => Promise.resolve({ ok: false, problem: 'worker-failed' })) as ImportSession['run'],
      });
      await openSeaMap(s.parent, which);
      expect(contextFetches(s.loadBytes.mock.calls)).toBe(0);
      create(s.parent);
      await flush(20);
      click(s.parent, (el) => el.textContent === STRINGS.createRetry);
      await flush(20);
      expect(s.runCalls).toHaveLength(2);
      for (const call of s.runCalls) expect((call as { context?: unknown }).context).toBeInstanceOf(Blob);
      expect(contextFetches(s.loadBytes.mock.calls)).toBe(1);
    });
  }

  it('does not fetch or send the neighbours file for a map without sea', async () => {
    const s = setupRegions();
    await openSeaMap(s.parent, 'region');
    create(s.parent);
    await flush(20);
    expect((s.runCalls[0] as { context?: unknown }).context).toBeUndefined();
    expect(contextFetches(s.loadBytes.mock.calls)).toBe(0);
  });

  it('never converts without the neighbours file: load error, then retry downloads it again', async () => {
    const answers = [null, CONTEXT_BYTES.slice(0, 20), CONTEXT_BYTES];
    const s = setupRegions({ loadBytes: seaFiles(() => Promise.resolve(answers.shift()!)) });
    await openSeaMap(s.parent, 'region');
    create(s.parent);
    for (let failed = 0; failed < 2; failed++) {
      await flush(20);
      expect(allText(s.parent)).toContain(STRINGS.libLoadError);
      expect(s.runCalls).toHaveLength(0);
      click(s.parent, (el) => el.textContent === STRINGS.createRetry);
    }
    await flush(20);
    expect(s.runCalls).toHaveLength(1);
    expect(contextFetches(s.loadBytes.mock.calls)).toBe(3);
  });

  it('gives up on a neighbours download that never answers', async () => {
    vi.useFakeTimers();
    const s = setupRegions({ loadBytes: seaFiles(() => new Promise(() => {})) });
    await openSeaMap(s.parent, 'region');
    create(s.parent);
    vi.advanceTimersByTime(30_000);
    await flush(20);
    expect(allText(s.parent)).toContain(STRINGS.libLoadError);
    expect(s.runCalls).toHaveLength(0);
  });

  it('starts no stale conversion after cancel, another pick or leaving while the file loads', async () => {
    let resolveContext!: (v: Uint8Array) => void;
    const files = seaFiles(() => new Promise((r) => (resolveContext = r)));
    const s = setupRegions({ loadBytes: files });
    await openSeaMap(s.parent, 'region');
    create(s.parent);
    click(s.parent, (el) => el.textContent === STRINGS.libCancelBtn);
    click(s.parent, (el) => el.textContent === STRINGS.libBackChooseBtn);
    click(s.parent, (el) => el.id === 'lib-tab-countries');
    await openSeaMap(s.parent, 'country');
    create(s.parent);
    resolveContext(CONTEXT_BYTES);
    await flush(20);
    expect(s.runCalls).toHaveLength(1);
    expect((s.runCalls[0] as { name: string }).name).toBe('España');

    const gone = setupRegions({ loadBytes: files });
    await openSeaMap(gone.parent, 'region');
    create(gone.parent);
    gone.dispose();
    resolveContext(CONTEXT_BYTES);
    await flush(20);
    expect(gone.runCalls).toHaveLength(0);
  });

  it('never goes back from "En curso" to a percentage', async () => {
    vi.useFakeTimers();
    let stage!: (s: 'writing') => void;
    let resolveRun!: (v: unknown) => void;
    const s = setupRegions({
      sessionRun: ((_req: unknown, onStage: (x: 'writing') => void) => {
        stage = onStage;
        return new Promise((r) => (resolveRun = r));
      }) as unknown as ImportSession['run'],
    });
    s.uploadOwnMap.mockImplementation(() => new Promise(() => {}));
    await openSeaMap(s.parent, 'region');
    create(s.parent);
    vi.advanceTimersByTime(4000);
    const shown = (): [string, string | null] => [
      findOne(s.parent, (el) => el.className === 'conv-prog-pct hud-num')!.textContent,
      findOne(s.parent, (el) => el.getAttribute('role') === 'progressbar')!.getAttribute('aria-valuenow'),
    ];
    stage('writing');
    expect(shown()).toStrictEqual([STRINGS.libStageInProgress, null]);
    resolveRun({ ok: true, package: fakePkg() });
    await flush(10);
    expect(allText(s.parent)).toContain(STRINGS.libUploadingLabel);
    expect(shown()).toStrictEqual([STRINGS.libStageInProgress, null]);
  });

  it('names a wholly left-out country by its country name, in provinces mode too', async () => {
    const s = setupRegions({
      loadBytes: (url) =>
        url === libraryRegionUrl('eu-east')
          ? Promise.resolve(
              makeSubregion('eu-east', 'Europa del Este', 'Europa', ['PL', 'Polonia'], ['UA', 'Ucrania'], { excludeSecond: true }),
            )
          : Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null),
    });
    await openSeaMap(s.parent, 'region');
    const line = (): string => findOne(s.parent, (el) => el.className === 'lib-excluded-line')!.textContent;
    const expected = fillTemplate(STRINGS.libExcludedLine, { names: 'Ucrania' });
    expect(line()).toBe(expected);
    click(s.parent, (el) => el.id === 'lib-grp-provinces');
    expect(line()).toBe(expected);
  });

  it('clears sticky region error when switching tabs', async () => {
    const s = setupRegions({
      loadBytes: (url) => {
        if (url === libraryRegionUrl('eu')) return Promise.resolve(null);
        return Promise.resolve(FILES[url] !== undefined ? FILES[url]!() : null);
      },
    });
    await flush();
    findOne(s.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    findOne(s.parent, (el) => el.dataset.continent === 'Europa')!.click();
    findOne(s.parent, (el) => el.id === 'lib-reg-continue')!.click();
    await flush(10);
    expect(allText(s.parent)).toContain('No se ha podido descargar «Europa»');
    findOne(s.parent, (el) => el.id === 'lib-tab-countries')!.click();
    await flush();
    findOne(s.parent, (el) => el.id === 'lib-tab-regions')!.click();
    await flush();
    expect(allText(s.parent)).not.toContain('No se ha podido descargar «Europa»');
  });
});
