import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlagCell } from '../src/ui/flag-source';
import type { CommonsFlags, CommonsResolvedFlag } from '../src/ui/commons-flags';
import type { CommonsOutcome, CommonsSearchItem } from '../src/core/commons-search';
import type { CatalogueFlag } from '../src/core/flag-catalogue';
import { emptyImportState } from '../src/core/import-curation';
import type { ConvertedPackage, PreparedMap } from '../src/core/import-messages';
import { prepareState } from '../src/core/import-prepare';
import type { ImportSession } from '../src/core/import-session';
import { STRINGS } from '../src/core/strings';
import { mountImportConvert } from '../src/ui/import-convert';
import { openFlagModal, removeInvalidFlags, type PreparedFlagEntry } from '../src/ui/import-flags';
import { mountImportPrepare } from '../src/ui/import-prepare';
import type { PlayNet } from '../src/ui/live-net';
import { FakeElement, allWithClass, firstWithClass, installFakeDom, type FakeDocument } from './helpers/fake-dom';
import { sha256Hex } from '../src/ui/web-crypto';
import { FLAG_CELL } from '@mbrg/shared';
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

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 10));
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
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (!autoBtn.disabled) break;
    }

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
  });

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
    await flush();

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
    await flush();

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
    searchInput.value = 'fail';
    searchInput.dispatch('input');
    findButton(root, STRINGS.flagWikiSearchBtn)!.dispatch('click');
    await flush();
    expect(root.textContent).toContain('Wikimedia no responde.');
    expect(root.textContent).not.toContain('límite diario');

    // Search success renders item name via textContent and Escape during download cancels & discards.
    const nextSearchInput = root.all().find((el) => el.tagName === 'INPUT' && el.type === 'search')!;
    nextSearchInput.value = 'test';
    nextSearchInput.dispatch('input');
    findButton(root, STRINGS.flagWikiSearchBtn)!.dispatch('click');
    await flush();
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
    await flush();

    expect(jobs).toStrictEqual(['convert']);
    findButton(root, STRINGS.convUploadBtn)!.dispatch('click');
    await flush();

    const names = uploadedFiles.map((f) => f.name);
    expect(names).toStrictEqual(['map.json', 'ids.png', 'presentation.json']);
    const sentPres = JSON.parse(new TextDecoder().decode(uploadedFiles.find((f) => f.name === 'presentation.json')!.bytes));
    expect(sentPres.flags).toBeUndefined();
  });
});
