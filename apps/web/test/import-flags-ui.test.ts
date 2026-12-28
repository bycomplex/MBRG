import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlagCell } from '../src/ui/flag-source';
import { createCommonsFlags, type CommonsFlags, type CommonsResolvedFlag } from '../src/ui/commons-flags';
import type { CommonsOutcome, CommonsSearchItem } from '../src/core/commons-search';
import { regionalFlagCountryName, type CatalogueFlag, type RegionalCatalogueFlag } from '../src/core/flag-catalogue';
import { emptyImportState } from '../src/core/import-curation';
import type { ConvertedPackage, PreparedMap } from '../src/core/import-messages';
import { prepareState } from '../src/core/import-prepare';
import type { ImportSession } from '../src/core/import-session';
import { STRINGS } from '../src/core/strings';
import { mountImportConvert } from '../src/ui/import-convert';
import {
  displayCatalogueName,
  openFlagModal,
  type PreparedFlagEntry,
} from '../src/ui/import-flags';
import { mountImportPrepare } from '../src/ui/import-prepare';
import { packFlagAtlas } from '../src/ui/flag-atlas-pack';
import type { PlayNet } from '../src/ui/live-net';
import { FakeElement, allWithClass, firstWithClass, installFakeDom, type FakeDocument } from './helpers/fake-dom';
import { sha256Hex } from '../src/ui/web-crypto';
import { FLAG_CELL, checkFlagAtlasHeader, checkFlagProvenance, decodeRgbaPng, type FlagProvenance } from '@mbrg/shared';
import { encodeRgbaPng } from '../src/ui/flag-png';

function makeCanvasContext(): Record<string, unknown> {
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    imageSmoothingEnabled: false,
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    clearRect() {},
    drawImage() {},
    putImageData() {},
    getImageData: () => ({ data: new Uint8ClampedArray(FLAG_CELL.width * FLAG_CELL.height * 4) }),
  };
}

function setupDom(): { doc: FakeDocument; root: FakeElement; keyListeners: Map<string, Array<(e: unknown) => void>> } {
  const { doc } = installFakeDom(1280, 800);
  const keyListeners = new Map<string, Array<(e: unknown) => void>>();
  const docAny = doc as unknown as Record<string, unknown>;
  docAny.createTextNode = (text: string) => {
    const el = new FakeElement('#text', doc);
    el.textContent = text;
    return el;
  };
  docAny.addEventListener = (type: string, fn: (e: unknown) => void) => {
    keyListeners.set(type, [...(keyListeners.get(type) ?? []), fn]);
  };
  docAny.removeEventListener = (type: string, fn: (e: unknown) => void) => {
    keyListeners.set(
      type,
      (keyListeners.get(type) ?? []).filter((l) => l !== fn),
    );
  };
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag: string) => {
    const el = origCreate(tag);
    const anyEl = el as unknown as Record<string, unknown>;
    anyEl.getContext = () => makeCanvasContext();
    anyEl.querySelectorAll = (sel: string) =>
      sel.startsWith('.') ? allWithClass(el, sel.slice(1)) : el.descendants().filter((d) => d.tagName === sel.toUpperCase());
    return el;
  };
  const root = doc.createElement('div');
  doc.body.append(root);
  return { doc, root, keyListeners };
}

/** Drains pending microtask chains for synchronous UI updates. Results of real async work wait with `waitFor`. */
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

async function waitFor(check: () => boolean, label: string, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error(`waitFor timed out after ${timeoutMs} ms waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function solidCell(r: number, g: number, b: number): Promise<FlagCell> {
  const bytes = new Uint8Array(FLAG_CELL.width * FLAG_CELL.height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = r;
    bytes[i + 1] = g;
    bytes[i + 2] = b;
    bytes[i + 3] = 255;
  }
  return { bytes, sha256: await sha256Hex(bytes) };
}

async function makeCatalogueEntry(id: string, name: string, r: number, g: number, b: number): Promise<CatalogueFlag> {
  const cell = await solidCell(r, g, b);
  const png = await encodeRgbaPng(FLAG_CELL.width, FLAG_CELL.height, cell.bytes);
  let bin = '';
  for (const byte of png) bin += String.fromCharCode(byte);
  return {
    id,
    group: 'world',
    name,
    licence: 'PD',
    author: 'Test',
    sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}.svg`,
    png: btoa(bin),
  };
}

async function makeRegionalEntry(
  id: string,
  name: string,
  country: string,
  nameLocal: string,
  r: number,
  g: number,
  b: number,
): Promise<CatalogueFlag & RegionalCatalogueFlag> {
  const base = await makeCatalogueEntry(id, name, r, g, b);
  return { ...base, group: 'region' as const, country, nameLocal };
}

function makePrepared(): PreparedMap {
  return {
    territories: [
      {
        key: 't1',
        type: 'land',
        name: 'Madrid',
        units: ['u1'],
        faction: 'esp',
        rings: [new Float32Array([-4, 40, -3, 40, -3, 41, -4, 41, -4, 40])],
      },
      {
        key: 't2',
        type: 'land',
        name: 'Paris',
        units: ['u2'],
        faction: 'fra',
        rings: [new Float32Array([2, 48, 3, 48, 3, 49, 2, 49, 2, 48])],
      },
      {
        key: 't3',
        type: 'land',
        name: 'Lisboa',
        units: ['u3'],
        faction: 'prt',
        rings: [new Float32Array([-9, 38, -8, 38, -8, 39, -9, 39, -9, 38])],
      },
    ],
    factions: [
      { key: 'esp', name: 'España', color: '#c45b4d' },
      { key: 'fra', name: 'Francia', color: '#5c8fc4' },
      { key: 'prt', name: 'Portugal', color: '#6b9e59' },
    ],
    other: [],
    extent: { west: -10, east: 5, south: 36, north: 50 },
    errors: [],
  };
}

function findButton(root: FakeElement, text: string): FakeElement | undefined {
  return root.all().find((el) => el.tagName === 'BUTTON' && el.textContent.trim() === text);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('spec 052 T4.6 flags in prepare step', () => {
  it('auto-assigns catalogue flags, never overwrites existing ones, and undoes cleanly', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const cat = [
      await makeCatalogueEntry('world:esp', 'España', 200, 30, 30),
      await makeCatalogueEntry('world:fra', 'Francia', 30, 60, 200),
      await makeCatalogueEntry('world:prt', 'Portugal', 30, 140, 60),
    ];
    const manualCell = await solidCell(250, 200, 0);
    const existing: PreparedFlagEntry = {
      id: 'stripe:manual',
      label: 'Franjas propias',
      cell: manualCell,
      provenance: { origin: 'own-work', licence: 'CC0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', author: 'Alex' },
      status: 'amber',
      reason: 'Franjas propias',
    };
    const initialFlags = new Map<string, PreparedFlagEntry>([['esp', existing]]);

    let savedFlags: ReadonlyMap<string, PreparedFlagEntry> | undefined;
    mountImportPrepare(root as unknown as HTMLElement, {
      prepared,
      initialState: state,
      initialFlags,
      authorName: 'Alex',
      catalogueLoader: async () => cat,
      onBack: (_s, f) => {
        savedFlags = f;
      },
      onConvert: (_s, f) => {
        savedFlags = f;
      },
    });

    // Switch to Factions tab.
    const facTab = allWithClass(root, 'prep-tab')[1]!;
    facTab.dispatch('click');
    await flush();

    // Run automatic assignment and wait until the button re-enables.
    const autoBtn = firstWithClass(root, 'prep-auto-btn')!;
    autoBtn.dispatch('click');
    await waitFor(() => !autoBtn.disabled, 'auto-assign to finish', 3_000);

    const convBtn = root.all().find((el) => el.tagName === 'BUTTON' && el.textContent === STRINGS.prepConvertBtn)!;
    convBtn.dispatch('click');
    expect(savedFlags?.size).toBe(3);
    // Existing flag on esp is untouched.
    expect(savedFlags?.get('esp')?.id).toBe('stripe:manual');
    // fra and prt were auto-assigned.
    expect(savedFlags?.get('fra')?.id).toBe('world:fra');
    expect(savedFlags?.get('prt')?.id).toBe('world:prt');

    // Undo restores only the manual flag.
    const undoBtn = findButton(root, STRINGS.prepFlagAutoUndo)!;
    undoBtn.dispatch('click');
    await flush();
    convBtn.dispatch('click');
    expect(savedFlags?.size).toBe(1);
    expect(savedFlags?.get('esp')?.id).toBe('stripe:manual');
  }, 30_000);


  it('keeps red and amber banners separate and removes only red flags', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const cell = await solidCell(100, 100, 100);
    const initialFlags = new Map<string, PreparedFlagEntry>([
      [
        'esp',
        {
          id: 'own:1',
          label: 'Archivo propio',
          cell,
          provenance: { origin: 'own-work', licence: 'CC0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', author: 'Alex' },
          status: 'amber',
          reason: 'Obra propia',
        },
      ],
      [
        'fra',
        {
          id: 'bad:1',
          label: 'Bandera mala',
          cell,
          provenance: { origin: 'external-url', licence: 'PD', sourceUrl: 'https://example.org/bad.png' },
          status: 'red',
          reason: STRINGS.prepFlagRedDefaultReason,
        },
      ],
    ]);

    let convertedFlags: ReadonlyMap<string, PreparedFlagEntry> | undefined;
    mountImportPrepare(root as unknown as HTMLElement, {
      prepared,
      initialState: state,
      initialFlags,
      authorName: 'Alex',
      onBack: () => {},
      onConvert: (_s, f) => {
        convertedFlags = f;
      },
    });

    const redBanner = firstWithClass(root, 'prep-flag-err-box')!;
    const amberBanner = firstWithClass(root, 'prep-flag-warn-box')!;
    const convBtn = root.all().find((el) => el.tagName === 'BUTTON' && el.textContent === STRINGS.prepConvertBtn)!;

    expect(redBanner.hidden).toBe(false);
    expect(amberBanner.hidden).toBe(false);
    expect(redBanner.textContent).toContain(STRINGS.prepFlagRedDefaultReason);
    expect(convBtn.disabled).toBe(true);

    // Clicking "Quitar banderas no válidas" removes ONLY the red flag.
    findButton(root, STRINGS.prepFlagDropInvalidBtn)!.dispatch('click');
    await flush();

    expect(redBanner.hidden).toBe(true);
    expect(amberBanner.hidden).toBe(false);
    expect(convBtn.disabled).toBe(false);

    convBtn.dispatch('click');
    expect(convertedFlags?.has('fra')).toBe(false);
    expect(convertedFlags?.has('esp')).toBe(true);
  });

  it('opens all four tabs, shares a stripe flag, and handles Wikimedia errors and close-during-download', async () => {
    const { root, keyListeners } = setupDom();
    const cell = await solidCell(20, 90, 160);
    const factions = [
      { key: 'esp', name: 'España', color: '#c45b4d' },
      { key: 'fra', name: 'Francia', color: '#5c8fc4' },
    ];
    const cat = [await makeCatalogueEntry('world:esp', 'España', 200, 30, 30)];

    let cancelCalls = 0;
    let resolveDownload!: (v: CommonsOutcome<CommonsResolvedFlag>) => void;
    const commons: CommonsFlags = {
      async search(q) {
        if (q === 'fail') return { ok: false, errors: [{ kind: 'commons-no-response' }] };
        return {
          ok: true,
          value: [
            {
              title: 'File:Flag_of_Test.svg',
              name: '<b>Flag</b> of Test',
              url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Test.svg',
              sha1: 'a'.repeat(40),
            } as CommonsSearchItem,
          ],
        };
      },
      choose() {
        return new Promise<CommonsOutcome<CommonsResolvedFlag>>((resolve) => {
          resolveDownload = resolve;
        });
      },
      cancel() {
        cancelCalls++;
      },
    };

    const existingFlags = new Map<string, PreparedFlagEntry>([
      [
        'fra',
        {
          id: 'world:fra',
          label: 'Francia',
          cell,
          provenance: { origin: 'catalogue', licence: 'PD', author: 'Test', sourceUrl: 'https://commons.wikimedia.org/wiki/File:France.svg' },
          status: 'ok',
        },
      ],
    ]);

    const opener = root.ownerDoc!.createElement('button');
    root.append(opener);
    opener.focus();

    let appliedTargets: readonly string[] = [];
    let appliedEntry: PreparedFlagEntry | undefined;
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: factions[0]!,
      factions,
      currentFlags: existingFlags,
      authorName: 'Alex',
      commons,
      catalogueLoader: async () => cat,
      onApply: (entry, targets) => {
        appliedEntry = entry;
        appliedTargets = targets;
      },
      onRemove: () => {},
    });
    await waitFor(() => root.textContent.includes(STRINGS.flagCatReusedLabel), 'used-flags strip to render');

    // Catalogue shows "Ya usadas en este mapa".
    expect(root.textContent).toContain(STRINGS.flagCatReusedLabel);

    // Switch to Stripes tab and share with Francia.
    const tabs = allWithClass(root, 'flag-src-tab');
    expect(tabs.map((t) => t.textContent)).toStrictEqual([
      STRINGS.flagTabCatalogue,
      STRINGS.flagTabWikimedia,
      STRINGS.flagTabUpload,
      STRINGS.flagTabStripes,
    ]);
    tabs[3]!.dispatch('click');
    await waitFor(() => !findButton(root, STRINGS.flagModalApplyBtn)!.disabled, 'stripe draft to be ready');

    findButton(root, STRINGS.flagModalShareBtn)!.dispatch('click');
    const shareCheckbox = firstWithClass(root, 'flag-share-opt')!.children[0]!;
    (shareCheckbox as FakeElement & { checked: boolean }).checked = true;
    shareCheckbox.dispatch('change');

    findButton(root, STRINGS.flagModalApplyBtn)!.dispatch('click');
    expect(appliedEntry?.status).toBe('amber');
    expect(appliedEntry?.provenance.origin).toBe('own-work');
    expect(appliedTargets).toStrictEqual(['esp', 'fra']);
    // Focus returned to opener.
    expect(opener.focused).toBe(true);

    // Re-open on Wikimedia tab: test closed error message without daily quota wording.
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: factions[0]!,
      factions,
      currentFlags: new Map(),
      authorName: 'Alex',
      initialTab: 'wikimedia',
      commons,
      catalogueLoader: async () => cat,
      onApply: () => {},
      onRemove: () => {},
    });
    await flush();

    const searchInput = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    const wikiForm = root.all().find((el) => el.tagName === 'FORM')!;
    searchInput.value = 'fail';
    searchInput.dispatch('input');
    wikiForm.dispatch('submit', { preventDefault() {} });
    await waitFor(() => root.textContent.includes('Wikimedia no responde.'), 'Wikimedia error message');
    expect(root.textContent).toContain('Wikimedia no responde.');
    expect(root.textContent).not.toContain('límite diario');

    // Search success renders item name via textContent and Escape during download cancels & discards.
    const nextSearchInput = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    const nextWikiForm = root.all().find((el) => el.tagName === 'FORM')!;
    nextSearchInput.value = 'test';
    nextSearchInput.dispatch('input');
    nextWikiForm.dispatch('submit', { preventDefault() {} });
    await waitFor(() => firstWithClass(root, 'flag-cat-card') !== undefined, 'Wikimedia search result');
    const card = firstWithClass(root, 'flag-cat-card')!;
    expect(card.textContent).toContain('<b>Flag</b> of Test');
    card.dispatch('click');
    await flush();

    // Press Escape while download is in flight.
    for (const fn of keyListeners.get('keydown') ?? []) fn({ key: 'Escape', preventDefault() {} });
    expect(cancelCalls).toBeGreaterThanOrEqual(1);
    expect(firstWithClass(root, 'flag-modal-backdrop')).toBeUndefined();

    // Late resolution after close does nothing.
    resolveDownload({
      ok: true,
      value: {
        title: 'File:Flag_of_Test.svg',
        name: 'Flag of Test',
        cell,
        provenance: { origin: 'wikimedia-commons', licence: 'PD', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_Test.svg', sourceSha1: 'a'.repeat(40) },
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_Test.svg',
        sourceSha1: 'a'.repeat(40),
        licence: 'PD',
      },
    });
    await flush();
    expect(firstWithClass(root, 'flag-modal-backdrop')).toBeUndefined();
  });

  it('shows Wikimedia thumbnails from the recorded real search reply', async () => {
    const { root } = setupDom();
    const reply = readFileSync(new URL('./fixtures/commons-search-asturias.json', import.meta.url), 'utf8');
    const commons = createCommonsFlags({
      fetch: (async () => new Response(reply, { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
    });
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'ast', name: 'Asturias', color: '#c45b4d' },
      factions: [{ key: 'ast', name: 'Asturias', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      initialTab: 'wikimedia',
      commons,
      catalogueLoader: async () => [],
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => allWithClass(root, 'flag-cat-card').length === 3, 'three Wikimedia thumbnail cards');
    const cards = allWithClass(root, 'flag-cat-card');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      const img = card.children.find((child) => child.tagName === 'IMG');
      expect(img?.getAttribute('src')?.startsWith('https://thumb.wikimedia.org/')).toBe(true);
    }
    expect(root.textContent).not.toContain(STRINGS.flagWikiErrorUnusable);
  });

  it('shows the no-response text, never a licence error, when the real search reply is busy', async () => {
    const { root } = setupDom();
    const reply = readFileSync(new URL('./fixtures/commons-search-busy.json', import.meta.url), 'utf8');
    const commons = createCommonsFlags({
      fetch: (async () => new Response(reply, { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch,
    });
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'ast', name: 'Asturias', color: '#c45b4d' },
      factions: [{ key: 'ast', name: 'Asturias', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      initialTab: 'wikimedia',
      commons,
      catalogueLoader: async () => [],
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => root.textContent.includes(STRINGS.flagWikiNoResponse), 'Wikimedia no-response message');
    expect(root.textContent).toContain(STRINGS.flagWikiNoResponse);
    expect(root.textContent).not.toContain(STRINGS.flagWikiErrorUnusable);
    expect(findButton(root, STRINGS.flagWikiRetryBtn)).toBeDefined();
  });

  it('shows the no-response text for any other failed Wikimedia search', async () => {
    const { root } = setupDom();
    const commons: CommonsFlags = {
      async search() {
        return { ok: false, errors: [{ kind: 'commons-unusable' }] };
      },
      async choose() {
        return { ok: false, errors: [{ kind: 'commons-unusable' }] };
      },
      cancel() {},
    };
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'ast', name: 'Asturias', color: '#c45b4d' },
      factions: [{ key: 'ast', name: 'Asturias', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      initialTab: 'wikimedia',
      commons,
      catalogueLoader: async () => [],
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => root.textContent.includes(STRINGS.flagWikiNoResponse), 'Wikimedia no-response message');
    expect(root.textContent).toContain(STRINGS.flagWikiNoResponse);
    expect(root.textContent).not.toContain(STRINGS.flagWikiErrorUnusable);
  });

  it('FR-984 sends no flags.png and no provenance.json for a flagless map', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const enc = new TextEncoder();
    const pkg: ConvertedPackage = {
      files: {
        'map.json': enc.encode(JSON.stringify({ version: 1, width: 10, height: 10, territories: [{ id: 1, owner: 1, neighbors: [] }] })),
        'presentation.json': enc.encode(JSON.stringify({ name: 'Europa', territories: [], factions: [{ id: 1, name: 'España', color: '#c45b4d' }] })),
        'ids.png': new Uint8Array([1, 2, 3]),
      },
      width: 10,
      height: 10,
      territories: 1,
      factions: 1,
      warnings: [],
    };
    const jobs: string[] = [];
    const session: ImportSession = {
      run: async (req) => {
        jobs.push(req.job);
        return { ok: true, package: pkg } as never;
      },
      cancel: () => {},
      running: () => false,
    };
    let uploadedFiles: readonly { name: string; bytes: Uint8Array }[] = [];
    const net = {
      uploadOwnMap: async (_name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
        uploadedFiles = files;
        return { ok: true, value: { id: 'm1', name: 'Europa', version: 1, createdAt: 0 } };
      },
      uploadOwnMapVersion: async (_id: string, _name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
        uploadedFiles = files;
        return { ok: true, value: { id: 'm1', name: 'Europa', version: 2, createdAt: 0 } };
      },
    } as unknown as PlayNet;

    mountImportConvert(root as unknown as HTMLElement, {
      session,
      net,
      file: new File(['{}'], 'eu.geojson'),
      state,
      flags: new Map(),
      onBackForm: () => {},
      onBackPrepare: () => {},
      onUploaded: () => {},
    });
    await waitFor(() => findButton(root, STRINGS.convUploadBtn) !== undefined, 'convert preview ready', 3_000);

    expect(jobs).toStrictEqual(['convert']);
    findButton(root, STRINGS.convUploadBtn)!.dispatch('click');
    await waitFor(() => uploadedFiles.length > 0, 'upload to start');

    const names = uploadedFiles.map((f) => f.name);
    expect(names).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
    const sentPres = JSON.parse(new TextDecoder().decode(uploadedFiles.find((f) => f.name === 'presentation.json')!.bytes));
    expect(sentPres.flags).toBeUndefined();
  });

  // --- Review regressions 1..9 ---

  it('regression 1: dragging the faction colour picker updates only the flag border without rebuilding the row', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const cell = await solidCell(200, 30, 30);
    const initialFlags = new Map<string, PreparedFlagEntry>([
      [
        'esp',
        {
          id: 'world:esp',
          label: 'España',
          cell,
          provenance: { origin: 'catalogue', licence: 'PD', author: 'Test', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Spain.svg' },
          status: 'ok',
        },
      ],
    ]);

    mountImportPrepare(root as unknown as HTMLElement, {
      prepared,
      initialState: state,
      initialFlags,
      authorName: 'Alex',
      onBack: () => {},
      onConvert: () => {},
    });
    allWithClass(root, 'prep-tab')[1]!.dispatch('click');
    await flush();

    const colorInput = allWithClass(root, 'prep-f-color')[0]!;
    const frame = firstWithClass(root, 'hud-flag-frame')!;
    colorInput.value = '#112233';
    colorInput.dispatch('input');

    // Same exact DOM node stays mounted and only its flag frame border updates.
    expect(allWithClass(root, 'prep-f-color')[0]).toBe(colorInput);
    expect(frame.style.borderColor).toBe('#112233');
  });

  it('regression 2: import-main clears flags when file changes and prunes unknown keys after prepare', async () => {
    const src = (await import('../src/ui/import-main.ts?raw')).default;
    expect(src).toContain('if (!sameFile) flags = new Map()');
    expect(src).toContain('if (validKeys.has(k)) prunedFlags.set(k, v)');
    expect(src).toContain('flags = new Map();');
  });

  it('regression 3: catalogue displays Spanish names (including 1815) and searches case/accent-insensitively', async () => {
    const { root } = setupDom();
    const cat = [
      await makeCatalogueEntry('world:deu', 'Germany', 20, 20, 20),
      await makeCatalogueEntry('world:esp', 'Spain', 200, 30, 30),
      { ...(await makeCatalogueEntry('1815:aut', 'Austrian Empire', 220, 200, 0)), group: '1815' as const },
      { ...(await makeCatalogueEntry('1815:mrt', 'Maratha Confederacy', 200, 100, 0)), group: '1815' as const },
    ];
    expect(displayCatalogueName(cat[0]!)).toBe('Alemania');
    expect(displayCatalogueName(cat[1]!)).toBe('España');
    expect(displayCatalogueName(cat[2]!)).toBe('Austria');
    expect(displayCatalogueName(cat[3]!)).toBe('Maratha Confederacy');

    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'deu', name: 'Alemania', color: '#333333' },
      factions: [{ key: 'deu', name: 'Alemania', color: '#333333' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      catalogueLoader: async () => cat,
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => allWithClass(root, 'flag-cat-name').length === 4, 'catalogue entries to render');

    // Sorted by Spanish display name: Alemania, Austria, España, Maratha Confederacy.
    const names = allWithClass(root, 'flag-cat-name').map((n) => n.textContent);
    expect(names).toStrictEqual(['Alemania', 'Austria', 'España', 'Maratha Confederacy']);

    const search = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    for (const q of ['alemania', 'ALEMANIA', 'germany']) {
      search.value = q;
      search.dispatch('input');
      const found = allWithClass(root, 'flag-cat-name').map((n) => n.textContent);
      expect(found).toStrictEqual(['Alemania']);
    }
  });

  it('regression 4: opening the Stripes tab does not overwrite an already-selected flag', async () => {
    const { root } = setupDom();
    const cell = await solidCell(200, 30, 30);
    const existing: PreparedFlagEntry = {
      id: 'world:esp',
      label: 'España',
      cell,
      provenance: { origin: 'catalogue', licence: 'PD', author: 'Test', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Spain.svg' },
      status: 'ok',
    };
    let applied: PreparedFlagEntry | undefined;
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'esp', name: 'España', color: '#c45b4d' },
      factions: [{ key: 'esp', name: 'España', color: '#c45b4d' }],
      currentFlags: new Map([['esp', existing]]),
      authorName: 'Alex',
      catalogueLoader: async () => [],
      onApply: (entry) => {
        applied = entry;
      },
      onRemove: () => {},
    });
    await flush();

    // Open Stripes tab without clicking any pattern or colour, then go back to Catalogue and apply.
    const tabs = allWithClass(root, 'flag-src-tab');
    tabs[3]!.dispatch('click');
    await flush();
    tabs[0]!.dispatch('click');
    await flush();
    findButton(root, STRINGS.flagModalApplyBtn)!.dispatch('click');

    expect(applied?.id).toBe('world:esp');
  });

  it('regression 5: auto-assign handles catalogue load failure and undo keeps flags replaced manually', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const cat = [
      await makeCatalogueEntry('world:esp', 'Spain', 200, 30, 30),
      await makeCatalogueEntry('world:fra', 'France', 30, 60, 200),
    ];

    // Failure case shows error message cleanly.
    const failRoot = setupDom().root;
    mountImportPrepare(failRoot as unknown as HTMLElement, {
      prepared,
      initialState: state,
      authorName: 'Alex',
      catalogueLoader: async () => {
        throw new Error('offline');
      },
      onBack: () => {},
      onConvert: () => {},
    });
    allWithClass(failRoot, 'prep-tab')[1]!.dispatch('click');
    firstWithClass(failRoot, 'prep-auto-btn')!.dispatch('click');
    await waitFor(() => failRoot.textContent.includes(STRINGS.prepFlagAutoLoadError), 'auto-assign load error');
    expect(failRoot.textContent).toContain(STRINGS.prepFlagAutoLoadError);

    // Undo keeps a flag that was replaced manually after auto-assign.
    let savedFlags: ReadonlyMap<string, PreparedFlagEntry> | undefined;
    mountImportPrepare(root as unknown as HTMLElement, {
      prepared,
      initialState: state,
      authorName: 'Alex',
      catalogueLoader: async () => cat,
      onBack: () => {},
      onConvert: (_s, f) => {
        savedFlags = f;
      },
    });
    allWithClass(root, 'prep-tab')[1]!.dispatch('click');
    const autoBtn = firstWithClass(root, 'prep-auto-btn')!;
    autoBtn.dispatch('click');
    await waitFor(() => !autoBtn.disabled, 'auto-assign to finish', 3_000);

    // Manually replace España's auto flag with a stripe flag.
    allWithClass(root, 'prep-flag-btn')[0]!.dispatch('click');
    await flush();
    allWithClass(root, 'flag-src-tab')[3]!.dispatch('click');
    await flush();
    firstWithClass(root, 'stripe-pat-btn')!.dispatch('click');
    await waitFor(
      () => firstWithClass(root, 'flag-preview-name')?.textContent === STRINGS.flagStripeLabel,
      'stripe flag draft',
    );
    findButton(root, STRINGS.flagModalApplyBtn)!.dispatch('click');
    await flush();

    // Undo removes Francia (still auto) but keeps España (manually replaced).
    findButton(root, STRINGS.prepFlagAutoUndo)!.dispatch('click');
    await flush();
    findButton(root, STRINGS.prepConvertBtn)!.dispatch('click');
    expect(savedFlags?.has('fra')).toBe(false);
    expect(savedFlags?.get('esp')?.provenance.origin).toBe('own-work');
  });

  it('regression 6: modal traps Tab focus and keeps focus on catalogue cards when selected', async () => {
    const { root, keyListeners } = setupDom();
    const cat = [
      await makeCatalogueEntry('world:deu', 'Germany', 20, 20, 20),
      await makeCatalogueEntry('world:esp', 'Spain', 200, 30, 30),
    ];

    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'esp', name: 'España', color: '#c45b4d' },
      factions: [{ key: 'esp', name: 'España', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      catalogueLoader: async () => cat,
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => allWithClass(root, 'flag-cat-card').length === 2, 'catalogue cards');

    const closeBtn = firstWithClass(root, 'flag-modal-close')!;
    closeBtn.focus();
    // Shift+Tab from first focusable element wraps inside modal.
    for (const fn of keyListeners.get('keydown') ?? []) {
      fn({ key: 'Tab', shiftKey: true, preventDefault() {} });
    }
    const activeAfterShiftTab = root.ownerDoc!.activeElement as FakeElement;
    expect(firstWithClass(root, 'flag-modal')!.contains(activeAfterShiftTab)).toBe(true);

    // Selecting a catalogue card updates aria-pressed in place without replacing the node.
    const card = allWithClass(root, 'flag-cat-card')[0]!;
    card.focus();
    card.dispatch('click');
    await waitFor(() => card.getAttribute('aria-pressed') === 'true', 'catalogue card to be selected');
    expect(allWithClass(root, 'flag-cat-card')[0]).toBe(card);
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(card.focused).toBe(true);
  });

  it('regression 7: invalid provenance shows red in Prepare, and flagged convert packs valid shared atlas passing shared checks', async () => {
    const { root } = setupDom();
    const prepared = makePrepared();
    const state = prepareState(emptyImportState('eu.geojson', 'Europa'), prepared);
    const cell = await solidCell(10, 80, 160);
    const badProv = new Map<string, PreparedFlagEntry>([
      [
        'esp',
        {
          id: 'bad:prov',
          label: 'Sin URL',
          // Marked 'amber' erroneously, yet provenance fails shared checkFlagProvenanceFields!
          cell,
          provenance: { origin: 'external-url', licence: 'PD' },
          status: 'amber',
        },
      ],
    ]);

    mountImportPrepare(root as unknown as HTMLElement, {
      prepared,
      initialState: state,
      initialFlags: badProv,
      authorName: 'Alex',
      onBack: () => {},
      onConvert: () => {},
    });
    expect(firstWithClass(root, 'prep-flag-err-box')!.hidden).toBe(false);
    expect(findButton(root, STRINGS.prepConvertBtn)!.disabled).toBe(true);

    // Now test convert WITH valid flags (one shared stripe flag across 2 factions + 1 catalogue flag).
    const convRoot = setupDom().root;
    const catCell = await solidCell(200, 30, 30);
    const sharedCell = await solidCell(20, 60, 180);
    const sharedEntry: PreparedFlagEntry = {
      id: 'stripe:shared',
      label: 'Franjas propias',
      cell: sharedCell,
      provenance: { origin: 'own-work', licence: 'CC0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', author: 'Alex' },
      status: 'amber',
      reason: 'Franjas propias',
    };
    const validFlags = new Map<string, PreparedFlagEntry>([
      [
        'esp',
        {
          id: 'world:esp',
          label: 'España',
          cell: catCell,
          provenance: { origin: 'catalogue', licence: 'PD', author: 'Test', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Spain.svg' },
          status: 'ok',
        },
      ],
      ['fra', sharedEntry],
      ['prt', sharedEntry],
    ]);

    const enc = new TextEncoder();
    const pkg: ConvertedPackage = {
      files: {
        'map.json': enc.encode(JSON.stringify({ version: 1, width: 10, height: 10, territories: [] })),
        'presentation.json': enc.encode(
          JSON.stringify({
            name: 'Europa',
            territories: [],
            factions: [
              { id: 1, name: 'España', color: '#c45b4d' },
              { id: 2, name: 'Francia', color: '#5c8fc4' },
              { id: 3, name: 'Portugal', color: '#6b9e59' },
            ],
          }),
        ),
        'ids.png': new Uint8Array([1, 2, 3]),
      },
      width: 10,
      height: 10,
      territories: 3,
      factions: 3,
      warnings: [],
    };
    const session: ImportSession = {
      run: async (req) => {
        if (req.job === 'flag-atlas') return packFlagAtlas((req as { flags: readonly { key: string; bytes: Uint8Array }[] }).flags) as never;
        return { ok: true, package: pkg } as never;
      },
      cancel: () => {},
      running: () => false,
    };
    let uploadedFiles: readonly { name: string; bytes: Uint8Array }[] = [];
    const net = {
      uploadOwnMap: async (_name: string, files: readonly { name: string; bytes: Uint8Array }[]) => {
        uploadedFiles = files;
        return { ok: true, value: { id: 'm1', name: 'Europa', version: 1, createdAt: 0 } };
      },
    } as unknown as PlayNet;

    mountImportConvert(convRoot as unknown as HTMLElement, {
      session,
      net,
      file: new File(['{}'], 'eu.geojson'),
      state,
      flags: validFlags,
      onBackForm: () => {},
      onBackPrepare: () => {},
      onUploaded: () => {},
    });
    await waitFor(() => findButton(convRoot, STRINGS.convUploadBtn) !== undefined, 'convert preview ready', 3_000);
    findButton(convRoot, STRINGS.convUploadBtn)!.dispatch('click');
    await waitFor(() => uploadedFiles.length > 0, 'upload to start');

    expect(uploadedFiles.map((f) => f.name)).toStrictEqual([
      'map.json',
      'ids.png',
      'presentation.json',
      'flags.png',
      'provenance.json',
    ]);
    const sentPres = JSON.parse(new TextDecoder().decode(uploadedFiles.find((f) => f.name === 'presentation.json')!.bytes));
    const atlasBytes = uploadedFiles.find((f) => f.name === 'flags.png')!.bytes;
    const manifest = JSON.parse(new TextDecoder().decode(uploadedFiles.find((f) => f.name === 'provenance.json')!.bytes)) as FlagProvenance;

    // Shared flag uses a single slot (2 unique flags total for 3 factions).
    expect(sentPres.flags.count).toBe(2);
    expect(sentPres.factions[1].flag).toBe(sentPres.factions[2].flag);

    // Passes the same shared atlas and provenance checks as the server.
    const inflate = async (zlib: Uint8Array, maxOutput: number): Promise<Uint8Array> => {
      const reader = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const part = value as Uint8Array;
        total += part.length;
        if (total > maxOutput) throw new Error('overflow');
        parts.push(part);
      }
      const out = new Uint8Array(total);
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    const atlasCheck = checkFlagAtlasHeader(atlasBytes, sentPres.flags);
    expect(atlasCheck.ok).toBe(true);
    const decoded = await decodeRgbaPng(atlasBytes, inflate, { maxSide: 1024, maxPixels: 64 * 42 * 4 });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const cellHashes: string[] = [];
    for (let slot = 0; slot < sentPres.flags.count; slot++) {
      const buf = new Uint8Array(FLAG_CELL.width * FLAG_CELL.height * 4);
      for (let y = 0; y < FLAG_CELL.height; y++) {
        const from = (y * decoded.value.width + slot * FLAG_CELL.width) * 4;
        buf.set(decoded.value.data.subarray(from, from + FLAG_CELL.width * 4), y * FLAG_CELL.width * 4);
      }
      cellHashes.push(await sha256Hex(buf));
    }
    const provCheck = checkFlagProvenance(manifest, {
      descriptor: sentPres.flags,
      cellSha256: cellHashes,
      isCatalogueFlag: (sha) => sha === catCell.sha256,
    });
    expect(provCheck.ok).toBe(true);

    // Async rejection inside convert shows error card instead of sticking on progress.
    const errRoot = setupDom().root;
    const throwingSession: ImportSession = {
      run: async () => {
        throw new Error('boom');
      },
      cancel: () => {},
      running: () => false,
    };
    mountImportConvert(errRoot as unknown as HTMLElement, {
      session: throwingSession,
      net,
      file: new File(['{}'], 'eu.geojson'),
      state,
      flags: new Map(),
      onBackForm: () => {},
      onBackPrepare: () => {},
      onUploaded: () => {},
    });
    await waitFor(() => firstWithClass(errRoot, 'conv-err-card') !== undefined, 'convert error card');
    expect(firstWithClass(errRoot, 'conv-err-card')).toBeDefined();
  });

  it('regression 8 & 9: Wikimedia searches once automatically on first open, and "Ya usadas" shows all flags', async () => {
    const { root } = setupDom();
    const cell = await solidCell(50, 90, 130);
    const factions = Array.from({ length: 8 }, (_, i) => ({ key: `f${i}`, name: `Fac ${i}`, color: '#c45b4d' }));
    const manyFlags = new Map<string, PreparedFlagEntry>(
      factions.map((f, i) => [
        f.key,
        {
          id: `stripe:${i}`,
          label: `Flag ${i}`,
          cell,
          provenance: { origin: 'own-work', licence: 'CC0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', author: 'Alex' },
          status: 'amber',
        },
      ]),
    );
    let searchCalls = 0;
    const commons: CommonsFlags = {
      async search() {
        searchCalls++;
        return { ok: false, errors: [{ kind: 'commons-empty' }] };
      },
      async choose() {
        return { ok: false, errors: [{ kind: 'commons-unusable' }] };
      },
      cancel() {},
    };

    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: factions[0]!,
      factions,
      currentFlags: manyFlags,
      authorName: 'Alex',
      commons,
      catalogueLoader: async () => [],
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => allWithClass(root, 'flag-reused-chip').length === 8, 'reused flag chips');

    // All 8 reused chips appear (no silent cap at 6).
    expect(allWithClass(root, 'flag-reused-chip').length).toBe(8);

    // Opening Wikimedia tab triggers exactly one automatic search.
    allWithClass(root, 'flag-src-tab')[1]!.dispatch('click');
    await flush();
    expect(searchCalls).toBe(1);
  });

  it('T4.9 Regiones loads one selected country, searches local names and shows country on duplicates in all', async () => {
    const { root } = setupDom();
    const cat = [await makeCatalogueEntry('world:esp', 'Espana', 200, 30, 30)];
    const regional = [
      await makeRegionalEntry('region:arg:cordoba', 'Cordoba', 'ARG', 'Cordoba', 100, 30, 30),
      await makeRegionalEntry('region:esp:cordoba', 'Cordoba', 'ESP', 'Cordoba', 130, 30, 30),
      await makeRegionalEntry('region:esp:pais-vasco', 'Pais Vasco', 'ESP', 'Euskadi', 30, 100, 30),
    ];
    let resolveRegional!: (items: readonly RegionalCatalogueFlag[]) => void;
    const loader = vi.fn(
      (_countries: readonly string[]) =>
        new Promise<readonly RegionalCatalogueFlag[]>((resolve) => {
          resolveRegional = resolve;
        }),
    );
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'esp', name: 'Espana', color: '#c45b4d' },
      factions: [{ key: 'esp', name: 'Espana', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      catalogueLoader: async () => cat,
      regionalCatalogueLoader: loader,
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => root.all().some((el) => el.tagName === 'SELECT'), 'catalogue controls');
    expect(loader).not.toHaveBeenCalled();
    const groupSelect = root.all().find((el) => el.tagName === 'SELECT')!;
    expect(groupSelect.children.map((o) => o.textContent)).toContain(STRINGS.flagCatGroupRegions);
    groupSelect.value = 'region';
    groupSelect.dispatch('change');
    await waitFor(() => root.textContent.includes(STRINGS.flagCatRegionPickCountry), 'regional country prompt');
    // Opening Regiones does not download any country until one is chosen.
    expect(loader).not.toHaveBeenCalled();
    expect(allWithClass(root, 'flag-hint').map((el) => el.textContent)).toContain(STRINGS.flagCatRegionPickCountry);
    const countryOf = () => root.all().find((el) => el.tagName === 'SELECT' && el.className.split(/\s+/).includes('flag-cat-country-select'))!;
    const spain = countryOf();
    expect(spain.children.map((o) => o.textContent)).toContain(regionalFlagCountryName('ESP'));
    spain.value = 'ESP';
    spain.dispatch('change');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader.mock.calls[0]![0]).toStrictEqual(['ESP']);
    await waitFor(() => root.textContent.includes(STRINGS.flagCatRegionsLoading), 'Spain regional loading state');
    expect(allWithClass(root, 'flag-loading-text').map((el) => el.textContent)).toContain(STRINGS.flagCatRegionsLoading);
    resolveRegional(regional);
    await waitFor(() => !root.textContent.includes(STRINGS.flagCatRegionsLoading), 'Spain regional flags rendered');
    expect(allWithClass(root, 'flag-cat-name').map((el) => el.textContent)).toStrictEqual(['Cordoba', 'Pais Vasco']);
    expect(allWithClass(root, 'flag-cat-country')).toStrictEqual([]);
    const search = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    search.value = 'euskadi';
    search.dispatch('input');
    expect(allWithClass(root, 'flag-cat-name').map((el) => el.textContent)).toStrictEqual(['Pais Vasco']);
    // Another country only loads that country, and the "all" filter shows the loaded countries with their labels.
    const argentina = countryOf();
    argentina.value = 'ARG';
    argentina.dispatch('change');
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader.mock.calls[1]![0]).toStrictEqual(['ARG']);
    await waitFor(() => root.textContent.includes(STRINGS.flagCatRegionsLoading), 'Argentina regional loading state');
    resolveRegional(regional);
    await waitFor(() => !root.textContent.includes(STRINGS.flagCatRegionsLoading), 'Argentina regional flags rendered');
    expect(allWithClass(root, 'flag-cat-name').map((el) => el.textContent)).toStrictEqual(['Cordoba']);
    const search2 = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    search2.value = '';
    search2.dispatch('input');
    const group2 = root.all().find((el) => el.tagName === 'SELECT' && el.className === 'import-select')!;
    group2.value = 'all';
    group2.dispatch('change');
    await flush();
    expect(allWithClass(root, 'flag-cat-name').map((el) => el.textContent)).toStrictEqual(['Cordoba', 'Cordoba', displayCatalogueName(cat[0]!), 'Pais Vasco']);
    expect(allWithClass(root, 'flag-cat-country').map((el) => el.textContent).sort()).toStrictEqual([regionalFlagCountryName('ARG'), regionalFlagCountryName('ESP')]);
  });

  it('T4.9 a country failure shows an error and Retry asks the loader for that country again', async () => {
    const { root } = setupDom();
    const regional = [await makeRegionalEntry('region:esp:madrid', 'Madrid', 'ESP', 'Madrid', 130, 30, 30)];
    let calls = 0;
    const loader = vi.fn(async (_countries: readonly string[]) => {
      calls++;
      if (calls === 1) throw new Error('offline');
      return regional;
    });
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'esp', name: 'Espana', color: '#c45b4d' },
      factions: [{ key: 'esp', name: 'Espana', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      catalogueLoader: async () => [],
      regionalCatalogueLoader: loader,
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => root.all().some((el) => el.tagName === 'SELECT'), 'catalogue controls');
    const group = root.all().find((el) => el.tagName === 'SELECT')!;
    group.value = 'region';
    group.dispatch('change');
    const country = root.all().find((el) => el.tagName === 'SELECT' && el.className.split(/\s+/).includes('flag-cat-country-select'))!;
    country.value = 'ESP';
    country.dispatch('change');
    await waitFor(() => root.textContent.includes(STRINGS.flagCatRegionsError), 'regional error message');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain(STRINGS.flagCatRegionsError);
    findButton(root, STRINGS.flagWikiRetryBtn)!.dispatch('click');
    await waitFor(() => allWithClass(root, 'flag-cat-name').length === 1, 'regional flags after retry');
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader.mock.calls[1]![0]).toStrictEqual(['ESP']);
    expect(allWithClass(root, 'flag-cat-name').map((el) => el.textContent)).toStrictEqual(['Madrid']);
  });

  it('uses the short search placeholder when the Regiones filter is active and restores the default otherwise', async () => {
    const { root } = setupDom();
    openFlagModal({
      parent: root as unknown as HTMLElement,
      faction: { key: 'esp', name: 'España', color: '#c45b4d' },
      factions: [{ key: 'esp', name: 'España', color: '#c45b4d' }],
      currentFlags: new Map(),
      authorName: 'Alex',
      catalogueLoader: async () => [],
      regionalCatalogueLoader: async () => [],
      onApply: () => {},
      onRemove: () => {},
    });
    await waitFor(() => root.all().some((el) => el.tagName === 'SELECT'), 'catalogue controls');
    const searchOf = () => root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    const groupOf = () => root.all().find((el) => el.tagName === 'SELECT' && el.className === 'import-select')!;
    expect(searchOf().placeholder).toBe(STRINGS.flagCatSearchPlaceholder);
    groupOf().value = 'region';
    groupOf().dispatch('change');
    expect(searchOf().placeholder).toBe(STRINGS.flagCatRegionSearchPlaceholder);
    groupOf().value = 'all';
    groupOf().dispatch('change');
    expect(searchOf().placeholder).toBe(STRINGS.flagCatSearchPlaceholder);
  });
});
