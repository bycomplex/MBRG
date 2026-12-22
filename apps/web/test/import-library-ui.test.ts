import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnMap } from '@mbrg/protocol';
import type { ImportSession } from '../src/core/import-session';
import { LIBRARY_INDEX_URL, libraryCountryUrl, type LibraryIndex, type LibraryMap } from '../src/core/map-library';
import { STRINGS } from '../src/core/strings';
import {
  FEATURED_COUNTRY_IDS,
  filterNonFeatured,
  layoutLibraryPreview,
  mountImportLibrary,
} from '../src/ui/import-library';
import importMainSource from '../src/ui/import-main.ts?raw';
import type { PlayNet } from '../src/ui/live-net';
import { randomSeed } from '../src/ui/web-crypto';

// Minimal in-memory DOM shim for testing mountImportLibrary in Node without jsdom.
type Listener = (ev: Record<string, unknown>) => void;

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

  focus(): void {}

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }

  getContext(): Record<string, unknown> {
    return {
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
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

function encodedCountryJson(opts: { id: string; name: string; withRegions: boolean; withExcluded?: boolean }): Uint8Array {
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

describe('map library UI', () => {
  const prevDoc = globalThis.document;

  beforeEach(() => {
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
    mountImportLibrary(parent as unknown as HTMLElement, {
      session,
      net,
      loadBytes,
      randomSeed: () => seeds[seedIdx++ % seeds.length]!,
      ownFileSlot: ownFileSlot as unknown as HTMLElement,
      onOpenAdvanced,
    });
    return { parent, ownFileSlot, onOpenAdvanced, session, runCalls, cancel, uploadOwnMap, loadBytes };
  }

  it('shows only two tabs, featured cards without duplicates, and accent-insensitive search', async () => {
    const { parent } = setup();
    await flush();

    const tabs = findAll(parent, (el) => el.getAttribute('role') === 'tab');
    expect(tabs.map((t) => t.textContent)).toStrictEqual([STRINGS.libTabCountries, STRINGS.libTabInvented]);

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

  it('shows regions grouping and excluded zones warning when present, hides regions otherwise', async () => {
    const { parent } = setup();
    await flush();

    // Open Spain (has regions and excluded zone).
    findOne(parent, (el) => el.dataset.countryId === 'ES')!.click();
    await flush();
    expect(findOne(parent, (el) => el.id === 'lib-grp-regions')).toBeDefined();
    expect(allText(parent)).toContain('Peñón Remoto');
    expect(allText(parent)).toContain('No caben en el mapa:');

    // Back and open France (no regions).
    findOne(parent, (el) => el.textContent === STRINGS.libBackChooseBtn)!.click();
    await flush();
    findOne(parent, (el) => el.dataset.countryId === 'FR')!.click();
    await flush();
    expect(findOne(parent, (el) => el.id === 'lib-grp-regions')).toBeUndefined();
    expect(allText(parent)).not.toContain('No caben en el mapa:');
  });

  it('switches to Inventados without any Semilla text and regenerates on "Generar otro"', async () => {
    const { parent } = setup({ seeds: [11, 22] });
    await flush();

    findOne(parent, (el) => el.id === 'lib-tab-invented')!.click();
    await flush();
    expect(allText(parent).toLowerCase()).not.toContain('semilla');

    const countBtn = findOne(parent, (el) => el.dataset.count === '16')!;
    countBtn.click();
    await flush();
    expect(allText(parent)).toContain('16 territorios');

    const rerollBtn = findOne(parent, (el) => el.textContent === STRINGS.libInvReroll)!;
    rerollBtn.click();
    await flush();
    expect(allText(parent)).toContain('16 territorios');

    findOne(parent, (el) => el.textContent === STRINGS.libInvUseBtn)!.click();
    await flush();
    expect(findOne(parent, (el) => el.id === 'lib-grp-regions')).toBeUndefined();
    expect(findOne(parent, (el) => el.id === 'lib-map-name')!.value).toContain('16');
  });

  it('double-clicking "Crear mapa" converts and uploads only once, then shows saved card', async () => {
    let resolveRun!: (v: unknown) => void;
    const { parent, session, uploadOwnMap } = setup({
      sessionRun: (() =>
        new Promise((resolve) => {
          resolveRun = resolve as (v: unknown) => void;
        })) as ImportSession['run'],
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
    expect(allText(parent)).toContain(STRINGS.libSavedHeading);
    const matchLink = findOne(parent, (el) => el.textContent === STRINGS.libCreateMatchBtn)!;
    expect(matchLink.getAttribute('href')).toBe('?create=1&map=u-abc1234567890def');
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

  it('bypasses the library when reimporting an existing map', () => {
    expect(importMainSource).toContain('if (reimportMapId !== undefined)');
    expect(importMainSource).toContain('showStep1();');
    expect(importMainSource).toContain('showLibrary();');
  });

  it('positions inset zones inside insetRects in layoutLibraryPreview', () => {
    const layout = layoutLibraryPreview(SAMPLE_ES, 800, 520, 'regions', 18);
    expect(layout.polygons.length).toBeGreaterThanOrEqual(3);
    expect(layout.insetRects).toHaveLength(1);
    expect(layout.insetRects[0]!.w).toBeGreaterThan(0);
    expect(layout.insetRects[0]!.h).toBeGreaterThan(0);
  });

  it('derives an unsigned 32-bit seed from crypto.getRandomValues', () => {
    const seed = randomSeed({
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
