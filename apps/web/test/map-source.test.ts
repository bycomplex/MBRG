import { readFileSync } from 'node:fs';
import { encodeError, encodeOwnMap, encodeUpload, errorReply } from '@mbrg/protocol';
import type { OwnMap, UploadFile } from '@mbrg/protocol';
import { MAP_SOURCES, type PresentationData, type Rgb } from '@mbrg/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runJob } from '../src/core/import-engine';
import type { JobRequest, JobResults } from '../src/core/import-messages';
import { libraryCreditLine, mapCreditOf } from '../src/core/map-credit';
import { libraryRegionRequest, libraryRequest, parseLibraryRegion, readLibraryCountry } from '../src/core/map-library';
import { STRINGS } from '../src/core/strings';
import { createPlayNet, type FetchLike } from '../src/ui/live-net';
import { createLivePanel, type LivePanelHandlers } from '../src/ui/live-panel';
import { firstWithClass, installFakeDom, type FakeElement } from './helpers/fake-dom';

// Spec 052 FR-987 and FR-988 (web): the library passes a code of the closed list, the package keeps everything else byte for
// byte, the match screen says where the data comes from, and an upload to an older server still works.

const readLibrary = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../public/library/${name}`, import.meta.url)));
type ConvertRequest = Extract<JobRequest, { job: 'convert' }>;

async function convert(request: ConvertRequest): Promise<Readonly<Record<string, Uint8Array>>> {
  let done: JobResults['convert'] | undefined;
  await runJob(request, (message) => {
    if (message.type === 'done') done = message.result as JobResults['convert'];
  });
  if (done === undefined || !done.ok) throw new Error(JSON.stringify(done));
  return done.package.files as Readonly<Record<string, Uint8Array>>;
}

function country(): Parameters<typeof libraryRequest>[0] {
  const parsed = readLibraryCountry(readLibrary('countries/ES.json'));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('spec 052 FR-987 the library names its source', () => {
  it('FR-987 a country and a region request carry the code they are given, and none without one', () => {
    const named = libraryRequest(country(), { name: 'España', grouping: 'zones', source: 'natural-earth' });
    expect(named.source).toBe('natural-earth');
    expect(Object.hasOwn(libraryRequest(country(), { name: 'España', grouping: 'zones' }), 'source')).toBe(false);
    const region = parseLibraryRegion(JSON.parse(text(readLibrary('regions/europe-west.json'))));
    if (!region.ok) throw new Error(region.error);
    const options = { name: 'Europa Occidental', mode: 'countries' as const };
    expect(libraryRegionRequest([region.value], 'europe-west', { ...options, source: 'cliopatria' }).source).toBe('cliopatria');
    expect(Object.hasOwn(libraryRegionRequest([region.value], 'europe-west', options), 'source')).toBe(false);
  });

  // Two conversions of a whole country: slow on a busy runner.
  it('FR-987 the code is the only difference: map.json, ids.png and the rest of the presentation are byte for byte', async () => {
    const plain = await convert(libraryRequest(country(), { name: 'España', grouping: 'zones' }));
    const named = await convert(libraryRequest(country(), { name: 'España', grouping: 'zones', source: 'natural-earth' }));
    expect(Object.keys(named).sort()).toStrictEqual(Object.keys(plain).sort());
    for (const file of ['map.json', 'ids.png']) expect(Buffer.from(named[file]!).equals(Buffer.from(plain[file]!)), file).toBe(true);
    const before = JSON.parse(text(plain['presentation.json']!)) as Record<string, unknown>;
    expect(Object.hasOwn(before, 'source')).toBe(false);
    expect(text(plain['presentation.json']!)).toBe(`${JSON.stringify(before, null, 2)}\n`);
    expect(text(named['presentation.json']!)).toBe(`${JSON.stringify({ ...before, source: 'natural-earth' }, null, 2)}\n`);
  }, 60_000);
});

describe('spec 052 FR-988 the words of a source', () => {
  it('FR-988 public data: a short line, and the data, the licence and the changes', () => {
    expect(mapCreditOf({ source: 'natural-earth' })).toStrictEqual({
      line: 'Mapa: Natural Earth',
      rows: [
        { label: 'Datos', text: 'Natural Earth', href: MAP_SOURCES['natural-earth'].url },
        { label: 'Licencia', text: 'Dominio público' },
        { label: 'Cambios', text: 'Formas simplificadas' },
      ],
    });
  });

  it('FR-988 a licence that asks for attribution is on the line, with who publishes it, the DOI and a link to the licence', () => {
    expect(mapCreditOf({ source: 'cliopatria' })).toStrictEqual({
      line: 'Mapa: Cliopatria (CC BY 4.0)',
      rows: [
        { label: 'Datos', text: 'Cliopatria, Seshat Global History Databank', href: 'https://doi.org/10.1038/s41597-025-04516-9' },
        { label: 'DOI', text: '10.1038/s41597-025-04516-9', href: 'https://doi.org/10.1038/s41597-025-04516-9' },
        { label: 'Licencia', text: 'CC BY 4.0', href: 'https://creativecommons.org/licenses/by/4.0/deed.es' },
        { label: 'Cambios', text: 'Filtrado y simplificado' },
      ],
    });
  });

  it('adds a relative flag credits link when the presentation declares a flag atlas', () => {
    const flags = { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: 'a'.repeat(64) };
    expect(mapCreditOf({ source: 'natural-earth', flags })?.rows.at(-1)).toStrictEqual({
      label: 'Banderas',
      text: 'Créditos de las banderas',
      href: 'credits.html',
    });
    expect(mapCreditOf({ source: 'natural-earth' })?.rows.some((row) => row.label === 'Banderas')).toBe(false);
  });

  it('shows only the flag credits line and row for a flagged map with no known source', () => {
    const flags = { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: 'a'.repeat(64) };
    const expected = {
      line: 'Banderas: créditos',
      rows: [{ label: 'Banderas', text: 'Créditos de las banderas', href: 'credits.html' }],
    };
    expect(mapCreditOf({ flags })).toStrictEqual(expected);
    expect(mapCreditOf({ source: 'mi-fuente', flags })).toStrictEqual(expected);
    for (const flagsValue of [null, undefined, [], 'flags']) expect(mapCreditOf({ flags: flagsValue })).toBeUndefined();
  });

  it('FR-988 nothing for data without a known code; the review screen line comes from the same table', () => {
    for (const data of [undefined, {}, { source: 'mi-fuente' }, { source: 3 }]) expect(mapCreditOf(data)).toBeUndefined();
    expect(libraryCreditLine('natural-earth')).toBe('Datos: Natural Earth (dominio público).');
    expect(libraryCreditLine('cliopatria')).toBe('Datos: Cliopatria (CC BY 4.0).');
  });
});

describe('spec 052 FR-988 the line on the match screen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const BASE_DATA: PresentationData = { factions: [{ id: 1, name: 'Uno' }], territories: [] };
  const COLORS: ReadonlyMap<number, Rgb> = new Map([[1, [255, 0, 0]]]);
  const handlers: LivePanelHandlers = {
    onNavigate: () => undefined,
    onReset: () => undefined,
    onSkip: () => undefined,
    onArchive: () => undefined,
    onMinimap: () => undefined,
    onMinimapZoom: () => undefined,
    onMinimapPinch: () => undefined,
    onBannerDismiss: () => undefined,
  };

  function mount(presentation: unknown, width = 1280) {
    const dom = installFakeDom(width, 800);
    const keys = new Set<(event: unknown) => void>();
    const add = dom.win.addEventListener.bind(dom.win);
    const remove = dom.win.removeEventListener.bind(dom.win);
    dom.win.addEventListener = (type, fn) => (type === 'keydown' ? void keys.add(fn) : add(type, fn));
    dom.win.removeEventListener = (type, fn) => (type === 'keydown' ? void keys.delete(fn) : remove(type, fn));
    const container = dom.doc.createElement('div');
    const panel = createLivePanel(container as unknown as HTMLElement, COLORS, handlers, presentation as PresentationData);
    const stopped: string[] = [];
    const press = (key: string): void => keys.forEach((fn) => fn({ key, preventDefault: () => undefined, stopPropagation: () => void stopped.push(key) }));
    return { panel, container, keys, press, doc: dom.doc, stopped };
  }
  const press = (element: FakeElement): void => element.dispatch('click', { preventDefault: () => undefined, stopPropagation: () => undefined });

  it('FR-988 one closed line; a press opens the detail, another or Escape closes it', () => {
    for (const width of [1280, 390]) {
      const { container, press: key } = mount({ ...BASE_DATA, source: 'natural-earth' }, width);
      const line = firstWithClass(container, 'hud-credit-line')!;
      const pop = firstWithClass(container, 'hud-credit-pop')!;
      expect(line.textContent).toBe('Mapa: Natural Earth');
      expect([pop.hidden, line.getAttribute('aria-expanded'), line.getAttribute('aria-controls')]).toStrictEqual([true, 'false', pop.id]);
      press(line);
      expect([pop.hidden, line.getAttribute('aria-expanded')]).toStrictEqual([false, 'true']);
      expect(pop.textContent).toContain('Formas simplificadas');
      const link = pop.find((e) => e.tagName === 'A')!;
      expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toStrictEqual(['https://www.naturalearthdata.com/', '_blank', 'noopener noreferrer']);
      press(line);
      expect(pop.hidden).toBe(true);
      press(line);
      key('Enter');
      expect(pop.hidden).toBe(false);
      key('Escape');
      expect([pop.hidden, line.getAttribute('aria-expanded')]).toStrictEqual([true, 'false']);
      vi.unstubAllGlobals();
    }
  });

  it('FR-988 Escape closes only the open detail, and the focus that was inside goes back to the line', () => {
    const { container, press: key, doc, stopped } = mount({ ...BASE_DATA, source: 'natural-earth' });
    const line = firstWithClass(container, 'hud-credit-line')!;
    const link = firstWithClass(container, 'hud-credit-pop')!.find((e) => e.tagName === 'A')!;
    // Closed: Escape is left to whoever else listens (it skips a tour).
    key('Escape');
    expect(stopped).toStrictEqual([]);
    press(line);
    link.focus();
    key('Escape');
    expect(doc.activeElement).toBe(line);
    expect(stopped).toStrictEqual(['Escape']);
    // Focus somewhere else stays where it is.
    press(line);
    const elsewhere = doc.createElement('button');
    elsewhere.focus();
    key('Escape');
    expect(doc.activeElement).toBe(elsewhere);
  });

  it('FR-988 a press outside closes the detail and is not taken from the map; one inside does not', () => {
    const { panel, container, doc } = mount({ ...BASE_DATA, source: 'natural-earth' });
    const line = firstWithClass(container, 'hud-credit-line')!;
    const pop = firstWithClass(container, 'hud-credit-pop')!;
    let taken = 0;
    const pointer = (target: unknown): void => doc.dispatch('pointerdown', { target, preventDefault: () => void (taken += 1), stopPropagation: () => void (taken += 1) });
    press(line);
    pointer(pop.find((e) => e.tagName === 'A'));
    pointer(line);
    expect(pop.hidden).toBe(false);
    pointer(doc.createElement('canvas'));
    expect([pop.hidden, line.getAttribute('aria-expanded'), taken]).toStrictEqual([true, 'false', 0]);
    const listening = doc.listenerCount('pointerdown');
    panel.destroy();
    expect(doc.listenerCount('pointerdown')).toBe(listening - 1);
  });

  it('FR-988 a flagged map without a known source shows the credits line with only the flag row', () => {
    const flags = { file: 'flags.png', width: 64, height: 42, columns: 1, count: 1, sha256: 'a'.repeat(64) };
    const { container } = mount({ ...BASE_DATA, flags });
    const line = firstWithClass(container, 'hud-credit-line')!;
    const pop = firstWithClass(container, 'hud-credit-pop')!;
    expect(line.textContent).toBe('Banderas: créditos');
    press(line);
    expect(pop.hidden).toBe(false);
    expect(pop.textContent).not.toContain('Datos');
    expect(pop.textContent).toContain('Créditos de las banderas');
    const link = pop.find((e) => e.tagName === 'A')!;
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toStrictEqual(['credits.html', '_blank', 'noopener noreferrer']);
    // Without a flag atlas and without a source there is still nothing.
    expect(firstWithClass(mount(BASE_DATA).container, 'hud-credit')).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('FR-988 a saved match without the field, or with a value this version does not know, shows no line at all', () => {
    for (const data of [undefined, BASE_DATA, { ...BASE_DATA, source: 'mi-fuente' }, { ...BASE_DATA, source: { name: 'x' } }]) {
      const { container, keys } = mount(data);
      expect(firstWithClass(container, 'hud-credit')).toBeUndefined();
      expect(container.textContent).not.toContain(STRINGS.mapCreditData + ':');
      expect(keys.size).toBe(0);
      vi.unstubAllGlobals();
    }
  });

  it('FR-988 destroying the panel drops its key listener', () => {
    const { panel, keys } = mount({ ...BASE_DATA, source: 'cliopatria' });
    expect(keys.size).toBe(1);
    panel.destroy();
    expect(keys.size).toBe(0);
  });
});

describe('spec 052 FR-987 an upload to a server that predates the field', () => {
  const BASE = 'https://mbrg.test/api';
  const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);
  const data = { factions: [{ id: 1, name: 'Uno' }], territories: [] };
  const filesWith = (source?: string): UploadFile[] => [
    { name: 'map.json', bytes: bytes('{}') },
    { name: 'ids.png', bytes: Uint8Array.from([1, 2, 3]) },
    { name: 'presentation.json', bytes: bytes(`${JSON.stringify(source === undefined ? data : { ...data, source }, null, 2)}\n`) },
  ];
  const MAP: OwnMap = { id: `u-${'a'.repeat(26)}`, name: 'Mi mapa', version: 1, digest: 'a'.repeat(64), territories: 2, factions: 2, bytes: 10, flags: false, updatedAt: 1 };
  const reply = (body: string, status: number): Response => new Response(body, { status, headers: { 'content-type': 'application/json' } });
  const refusal = (items: string[]): Response => reply(encodeError(errorReply('invalid-package', items)), 422);

  function net(answers: Response[]) {
    const sent: Uint8Array[] = [];
    const fetch: FetchLike = async (_url, init) => {
      sent.push(new Uint8Array(init?.body as Uint8Array));
      return answers.shift()!;
    };
    return { net: createPlayNet({ base: BASE, fetch }), sent };
  }

  it('FR-987 a public-domain source is dropped and sent again once, with the bytes of a map without it', async () => {
    const { net: play, sent } = net([refusal(['presentation-unknown-field']), reply(encodeOwnMap(MAP), 201)]);
    expect(await play.uploadOwnMap('Mi mapa', filesWith('natural-earth'))).toStrictEqual({ ok: true, value: MAP });
    expect(sent.map((frame) => Buffer.from(frame).toString('base64'))).toStrictEqual([filesWith('natural-earth'), filesWith()].map((files) => Buffer.from(encodeUpload('Mi mapa', files)).toString('base64')));
  });

  it('FR-987 a source whose licence asks to be named is never dropped, and no other refusal is retried', async () => {
    for (const [source, items] of [['cliopatria', ['presentation-unknown-field']], ['natural-earth', ['invalid-source']], ['natural-earth', ['presentation-unknown-field', 'missing-owner']], [undefined, ['presentation-unknown-field']]] as const) {
      const { net: play, sent } = net([refusal([...items])]);
      expect(await play.uploadOwnMap('Mi mapa', filesWith(source))).toMatchObject({ ok: false, outcome: 'invalid-package', items: [...items] });
      expect(sent).toHaveLength(1);
    }
  });
});
