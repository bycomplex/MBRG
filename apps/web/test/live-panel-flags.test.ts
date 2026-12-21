import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FactionRow } from '../src/core/live-stats';
import { roundTrack } from '../src/core/live-track';
import type { LivePanelView } from '../src/core/live-view';
import type { PlayHud } from '../src/core/play-view';
import type { BannerView } from '../src/core/round-banner';
import { createLivePanel } from '../src/ui/live-panel';
import type { HudView, LivePanel, LivePanelHandlers } from '../src/ui/live-panel';
import { PANEL_CSS } from '../src/ui/live-panel-style';
import flagIconSource from '../src/ui/flag-icon.ts?raw';
import liveMainSource from '../src/ui/live-main.ts?raw';
import livePanelSource from '../src/ui/live-panel.ts?raw';
import { allWithClass, firstWithClass, installFakeDom, type FakeDocument, type FakeElement } from './helpers/fake-dom';
import { languageViolations } from './helpers/scan';

// Spec 050 T7: Option 3 flags in the faction legend, the prediction chips and the reveal duel callout, with the aligned swatch on
// mixed maps and the unchanged legacy swatch on flagless maps (FR-918..FR-922, FR-923, FR-926).

const DESC: FlagsDescriptor = { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'a'.repeat(64) };
const FLAGGED: PresentationData = {
  factions: [
    { id: 1, name: 'Uno', flag: 0 },
    { id: 2, name: 'Dos', flag: 5 },
    { id: 3, name: 'Tres', flag: 2 },
    { id: 4, name: 'Cuatro' },
  ],
  territories: [],
  flags: DESC,
};
const FLAGLESS: PresentationData = {
  factions: [
    { id: 1, name: 'Uno' },
    { id: 2, name: 'Dos' },
    { id: 3, name: 'Tres' },
    { id: 4, name: 'Cuatro' },
  ],
  territories: [],
};
const COLORS: ReadonlyMap<number, Rgb> = new Map([
  [1, [255, 0, 0]],
  [2, [0, 255, 0]],
  [3, [0, 0, 255]],
  [4, [255, 255, 0]],
]);
const ATLAS = 'blob:flags-atlas';

const ROWS: readonly FactionRow[] = [
  { id: 1, name: 'Uno', territories: 10, alive: true, bajas: 0, conq: 0, fell: undefined },
  { id: 3, name: 'Tres', territories: 4, alive: true, bajas: 0, conq: 0, fell: undefined },
  { id: 4, name: 'Cuatro', territories: 2, alive: true, bajas: 0, conq: 0, fell: undefined },
  { id: 2, name: 'Dos', territories: 0, alive: false, bajas: 0, conq: 0, fell: 1 },
];

const VIEW: LivePanelView = {
  round: 'Ronda 1',
  stage: 'Fase 1',
  countdown: undefined,
  victim: undefined,
  winner: undefined,
  halt: undefined,
  notice: undefined,
  mismatch: undefined,
  legend: [],
  controls: undefined,
};

const PLAY: PlayHud = {
  chip: undefined,
  chipParts: undefined,
  chipAvatar: undefined,
  predict: {
    title: 'Prediccion',
    line: 'Elige una faccion',
    choices: [
      { faction: 1, name: 'Uno', selected: true },
      { faction: 2, name: 'Dos', selected: false },
      { faction: 3, name: 'Tres', selected: false },
      { faction: 4, name: 'Cuatro', selected: false },
    ],
    seal: undefined,
    notice: undefined,
    sending: false,
    countdown: undefined,
  },
  result: undefined,
  board: undefined,
  champion: undefined,
  winners: new Map(),
};

const HUD: HudView = {
  bar: { round: 'Ronda 1', phase: 'Fase 1', alive: 3, countdown: undefined, chip: undefined },
  state: 'live',
  card: undefined,
  live: undefined,
  band: undefined,
  track: roundTrack(3, 1, 1, true),
  rows: ROWS,
  chronicle: [],
  play: PLAY,
};

function duelOf(victimId: number, absorberId: number): BannerView {
  return {
    title: 'Ronda 1',
    line: 'line',
    fade: false,
    duel: {
      eyebrow: 'Ronda 1',
      victimId,
      victimName: String(victimId),
      absorberId,
      absorberName: String(absorberId),
      taken: 1,
      controlPct: undefined,
      detail: 'detail',
    },
  };
}

let doc: FakeDocument;
let revoke: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  doc = installFakeDom(1280, 800).doc;
  revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(presentation?: PresentationData): { panel: LivePanel; container: FakeElement } {
  const container = doc.createElement('div');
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
  const panel = createLivePanel(container as unknown as HTMLElement, COLORS, handlers, presentation);
  return { panel, container };
}

function legendRows(container: FakeElement): FakeElement[] {
  const legend = firstWithClass(container, 'hud-legend');
  return legend === undefined ? [] : legend.children;
}

function pickButtons(container: FakeElement): FakeElement[] {
  return allWithClass(container, 'hud-pick');
}

describe('FR-918 FR-921 FR-922 legend rows', () => {
  it('FR-918 a flagged faction shows the Option 3 flag cell framed in its faction colour, with the atlas slot box', () => {
    const { panel, container } = mount(FLAGGED);
    panel.update(VIEW, HUD);
    // While the atlas is not loaded the map shows the legacy swatch: no flag, no flag grid layout.
    expect(allWithClass(container, 'hud-flag')).toHaveLength(0);
    expect(container.children[0]!.dataset.flags).toBeUndefined();
    panel.setFlagAtlas(ATLAS);
    const rows = legendRows(container);
    // Sorted by territories: Uno (slot 0), Tres (slot 2), Cuatro (unflagged), Dos (slot 5, out).
    const uno = rows.find((row) => firstWithClass(row, 'hud-n')?.textContent === 'Uno')!;
    const flagUno = firstWithClass(uno, 'hud-flag')!;
    expect(flagUno).toBeDefined();
    expect(flagUno.getAttribute('aria-hidden')).toBe('true');
    const frameUno = firstWithClass(flagUno, 'hud-flag-frame')!;
    expect(frameUno.style.backgroundImage).toBe(`url("${ATLAS}")`);
    // No bounds: the frame falls back to the 3:2 cell: 4 columns of 24 x 16 -> 96 x 32; slot 0 at 0px 0px.
    expect(frameUno.style.width).toBe('24px');
    expect(frameUno.style.height).toBe('16px');
    expect(frameUno.style.backgroundSize).toBe('96px 32px');
    expect(frameUno.style.backgroundPosition).toBe('0px 0px');
    expect(frameUno.style.borderColor).toBe('rgb(255,0,0)');
    const tres = rows.find((row) => firstWithClass(row, 'hud-n')?.textContent === 'Tres')!;
    const flagTres = firstWithClass(tres, 'hud-flag')!;
    const frameTres = firstWithClass(flagTres, 'hud-flag-frame')!;
    expect(frameTres.style.backgroundPosition).toBe('-48px 0px');
    expect(frameTres.style.borderColor).toBe('rgb(0,0,255)');
    const dos = rows.find((row) => row.hasClass('out'))!;
    const flagDos = firstWithClass(dos, 'hud-flag')!;
    const frameDos = firstWithClass(flagDos, 'hud-flag-frame')!;
    expect(frameDos.style.backgroundPosition).toBe('-24px -16px');
    expect(frameDos.style.borderColor).toBe('rgb(0,255,0)');
    expect(container.children[0]!.dataset.flags).toBe('on');
  });

  it('FR-918 amendment (user, 2026-12-16): when the atlas bounds arrive the border hugs each flag proportions inside the 28 x 20 slot', () => {
    const { panel, container } = mount(FLAGGED);
    const bounds = [
      { x: 11, y: 0, w: 42, h: 42 }, // slot 0 (Uno): square 1:1
      { x: 0, y: 0, w: 64, h: 42 },
      { x: 0, y: 0, w: 63, h: 42 }, // slot 2 (Tres): 3:2 real cell (63 px wide)
      { x: 0, y: 0, w: 64, h: 42 },
      { x: 0, y: 0, w: 64, h: 42 },
      { x: 0, y: 5, w: 64, h: 32 }, // slot 5 (Dos): 2:1
    ];
    panel.setFlagAtlas(ATLAS, bounds);
    panel.update(VIEW, HUD);
    const rows = legendRows(container);
    const uno = rows.find((row) => firstWithClass(row, 'hud-n')?.textContent === 'Uno')!;
    const square = firstWithClass(firstWithClass(uno, 'hud-flag')!, 'hud-flag-frame')!;
    expect([square.style.width, square.style.height]).toStrictEqual(['16px', '16px']);
    expect(square.style.backgroundPosition).toBe('-4.19px 0px');
    const tres = rows.find((row) => firstWithClass(row, 'hud-n')?.textContent === 'Tres')!;
    const wide = firstWithClass(firstWithClass(tres, 'hud-flag')!, 'hud-flag-frame')!;
    expect([wide.style.width, wide.style.height]).toStrictEqual(['24px', '16px']);
    expect(wide.style.backgroundSize).toBe('97.524px 32px');
    expect(wide.style.backgroundPosition).toBe('-48.762px 0px');
    const dos = rows.find((row) => row.hasClass('out'))!;
    const banner = firstWithClass(firstWithClass(dos, 'hud-flag')!, 'hud-flag-frame')!;
    expect([banner.style.width, banner.style.height]).toStrictEqual(['24px', '12px']);
    expect(banner.style.backgroundPosition).toBe('-24px -17.625px');
    expect(PANEL_CSS).toMatch(/\.hud-flag\s*\{[^}]*display:\s*inline-flex;[^}]*width:\s*28px; height:\s*20px/);
  });

  it('FR-919 an eliminated flagged faction keeps its flag; the stylesheet desaturates and dims it', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, HUD);
    const out = legendRows(container).find((row) => row.hasClass('out'))!;
    expect(out).toBeDefined();
    expect(firstWithClass(out, 'hud-flag')).toBeDefined();
    expect(PANEL_CSS).toMatch(/\.hud-row\.out \.hud-flag\s*\{[^}]*filter:\s*grayscale\(1\)[^}]*opacity:/);
  });

  it('FR-921 an unflagged faction on a mixed map gets a colour swatch aligned to the frame width', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, HUD);
    const row = legendRows(container).find((item) => firstWithClass(item, 'hud-n')?.textContent === 'Cuatro')!;
    const swatch = firstWithClass(row, 'hud-swatch-aligned')!;
    expect(swatch).toBeDefined();
    expect(swatch.className).toBe('hud-swatch hud-swatch-aligned');
    expect(swatch.style.background).toBe('rgb(255,255,0)');
    expect(firstWithClass(row, 'hud-flag')).toBeUndefined();
    expect(PANEL_CSS).toMatch(/\.hud\[data-flags="on"\] \.hud-row\s*\{[^}]*grid-template-columns:\s*28px 1fr 34px 34px 34px/);
    expect(PANEL_CSS).toMatch(/\.hud-swatch-aligned\s*\{[^}]*width:\s*28px[^}]*height:\s*20px/);
  });

  it('FR-917 a flagged map whose atlas did not load falls back to the legacy swatch for every faction', () => {
    const { panel, container } = mount(FLAGGED);
    panel.update(VIEW, HUD);
    expect(allWithClass(container, 'hud-flag')).toHaveLength(0);
    expect(allWithClass(container, 'hud-swatch-aligned')).toHaveLength(0);
    for (const row of legendRows(container)) expect(allWithClass(row, 'hud-swatch')).toHaveLength(1);
    expect(container.children[0]!.dataset.flags).toBeUndefined();
  });
});

describe('FR-920 prediction chips (desktop and mobile)', () => {
  it('FR-920 FR-921 each chip starts with the Option 3 flag or the aligned swatch before the name, selected chip included', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, HUD);
    const picks = pickButtons(container);
    expect(picks).toHaveLength(4);
    const first = picks[0]!;
    expect(first.children[0]!.hasClass('hud-flag')).toBe(true);
    expect(first.children[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(firstWithClass(first, 'hud-flag-frame')!.style.backgroundPosition).toBe('0px 0px');
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(firstWithClass(first, 'hud-flag-frame')!.style.borderColor).toBe('rgb(255,0,0)');
    const second = picks[1]!;
    expect(firstWithClass(second, 'hud-flag-frame')!.style.backgroundPosition).toBe('-24px -16px');
    expect(second.getAttribute('aria-pressed')).toBe('false');
    const fourth = picks[3]!;
    expect(fourth.children[0]!.className).toBe('hud-swatch hud-swatch-aligned');
    expect(fourth.children[0]!.style.background).toBe('rgb(255,255,0)');
    expect(PANEL_CSS).toMatch(/\.hud-pick\[aria-pressed="true"\] \.hud-flag-frame\s*\{[^}]*box-shadow:/);
    expect(PANEL_CSS).toMatch(/\.hud-flag\s*\{[^}]*width:\s*28px; height:\s*20px/);
    expect(PANEL_CSS).toMatch(/\.hud-flag-frame\s*\{[^}]*border:\s*2px solid[^}]*border-radius:\s*3px/);
  });

  it('FR-920 on the phone layout the same chip buttons carry the same flag icons', () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    doc = installFakeDom(390, 780).doc;
    revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, HUD);
    expect(container.children[0]!.dataset.layout).toBe('phone');
    const picks = pickButtons(container);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks[0]!.children[0]!.hasClass('hud-flag')).toBe(true);
    expect(picks[3]!.children[0]!.hasClass('hud-swatch-aligned')).toBe(true);
  });

  it('FR-920 the chips update when the atlas arrives after the first paint, without rebuilding on every countdown tick', () => {
    const { panel, container } = mount(FLAGGED);
    panel.update(VIEW, HUD);
    expect(allWithClass(container, 'hud-flag')).toHaveLength(0);
    panel.setFlagAtlas(ATLAS);
    expect(pickButtons(container)[0]!.children[0]!.hasClass('hud-flag')).toBe(true);
    const before = pickButtons(container)[0]!;
    panel.update(VIEW, { ...HUD, play: { ...PLAY, predict: { ...PLAY.predict!, countdown: '0:05' } } });
    expect(pickButtons(container)[0]).toBe(before);
  });
});

describe('FR-926 reveal duel callout', () => {
  it('FR-926 both sides of the duel show their Option 3 flag with their own faction colour', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, { ...HUD, banner: duelOf(2, 1) });
    const fallen = firstWithClass(container, 'hud-duel-fallen')!;
    const taker = firstWithClass(container, 'hud-duel-taker')!;
    const victimFlag = firstWithClass(fallen, 'hud-flag')!;
    const absorberFlag = firstWithClass(taker, 'hud-flag')!;
    expect(victimFlag).toBeDefined();
    expect(absorberFlag).toBeDefined();
    const victimFrame = firstWithClass(victimFlag, 'hud-flag-frame')!;
    const absorberFrame = firstWithClass(absorberFlag, 'hud-flag-frame')!;
    expect(victimFrame.style.backgroundPosition).toBe('-24px -16px');
    expect(victimFrame.style.borderColor).toBe('rgb(0,255,0)');
    expect(absorberFrame.style.backgroundPosition).toBe('0px 0px');
    expect(absorberFrame.style.borderColor).toBe('rgb(255,0,0)');
    expect(victimFlag.getAttribute('aria-hidden')).toBe('true');
  });

  it('FR-916 FR-926 a replaced atlas updates the flag cells already on screen, the duel callout included', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas('blob:one');
    panel.update(VIEW, { ...HUD, banner: duelOf(2, 1) });
    const fallen = firstWithClass(container, 'hud-duel-fallen')!;
    expect(firstWithClass(firstWithClass(fallen, 'hud-flag')!, 'hud-flag-frame')!.style.backgroundImage).toBe('url("blob:one")');
    panel.setFlagAtlas('blob:two');
    expect(firstWithClass(firstWithClass(firstWithClass(container, 'hud-duel-fallen')!, 'hud-flag')!, 'hud-flag-frame')!.style.backgroundImage).toBe('url("blob:two")');
    expect(firstWithClass(firstWithClass(legendRows(container)[0]!, 'hud-flag')!, 'hud-flag-frame')!.style.backgroundImage).toBe('url("blob:two")');
  });

  it('FR-926 FR-921 a duel side without a flag on a mixed map gets the aligned colour swatch instead', () => {
    const { panel, container } = mount(FLAGGED);
    panel.setFlagAtlas(ATLAS);
    panel.update(VIEW, { ...HUD, banner: duelOf(2, 4) });
    const fallen = firstWithClass(container, 'hud-duel-fallen')!;
    const taker = firstWithClass(container, 'hud-duel-taker')!;
    expect(firstWithClass(fallen, 'hud-flag')).toBeDefined();
    const swatch = firstWithClass(taker, 'hud-swatch-aligned')!;
    expect(swatch).toBeDefined();
    expect(swatch.style.background).toBe('rgb(255,255,0)');
    expect(firstWithClass(taker, 'hud-flag')).toBeUndefined();
  });
});

describe('FR-922 flagless map keeps the exact existing DOM', () => {
  it('FR-922 every legend row, chip and duel side keeps the 12 x 12 legacy swatch and no flag attribute is set', () => {
    const { panel, container } = mount(FLAGLESS);
    panel.update(VIEW, { ...HUD, banner: duelOf(2, 1) });
    expect(allWithClass(container, 'hud-flag')).toHaveLength(0);
    expect(allWithClass(container, 'hud-swatch-aligned')).toHaveLength(0);
    expect(container.children[0]!.dataset.flags).toBeUndefined();
    for (const row of legendRows(container)) {
      const swatches = allWithClass(row, 'hud-swatch');
      expect(swatches).toHaveLength(1);
      expect(swatches[0]!.className).toBe('hud-swatch');
      expect(swatches[0]!.getAttribute('aria-hidden')).toBeNull();
    }
    const firstPick = pickButtons(container)[0]!;
    expect(firstPick.children[0]!.className).toBe('hud-swatch');
    expect(firstPick.children[0]!.getAttribute('aria-hidden')).toBeNull();
    const fallen = firstWithClass(container, 'hud-duel-fallen')!;
    const taker = firstWithClass(container, 'hud-duel-taker')!;
    expect(allWithClass(fallen, 'hud-swatch')).toHaveLength(1);
    expect(allWithClass(taker, 'hud-swatch')).toHaveLength(1);
    expect(allWithClass(fallen, 'hud-swatch')[0]!.style.background).toBe('rgb(0,255,0)');
    expect(allWithClass(taker, 'hud-swatch')[0]!.style.background).toBe('rgb(255,0,0)');
    expect(PANEL_CSS).toMatch(/\.hud-row\s*\{[^}]*grid-template-columns:\s*12px 1fr 34px 34px 34px/);
    expect(PANEL_CSS).toMatch(/\.hud-swatch\s*\{[^}]*width:\s*12px; height:\s*12px/);
  });

  it('FR-922 FR-917 a flagless map ignores any atlas URL and a failed atlas is cleared back to the legacy swatches', () => {
    const flagless = mount(FLAGLESS);
    flagless.panel.update(VIEW, HUD);
    flagless.panel.setFlagAtlas('blob:ignored');
    expect(allWithClass(flagless.container, 'hud-flag')).toHaveLength(0);
    expect(flagless.container.children[0]!.dataset.flags).toBeUndefined();
    const flagged = mount(FLAGGED);
    flagged.panel.update(VIEW, HUD);
    flagged.panel.setFlagAtlas(ATLAS);
    expect(flagged.container.children[0]!.dataset.flags).toBe('on');
    flagged.panel.setFlagAtlas(undefined);
    expect(allWithClass(flagged.container, 'hud-flag')).toHaveLength(0);
    expect(flagged.container.children[0]!.dataset.flags).toBeUndefined();
  });
});

describe('atlas URL lifecycle and wiring', () => {
  it('the panel owns the atlas object URL: a replacement and destroy revoke the previous URL', () => {
    const { panel } = mount(FLAGGED);
    panel.setFlagAtlas('blob:one');
    expect(revoke).not.toHaveBeenCalled();
    panel.setFlagAtlas('blob:one');
    expect(revoke).not.toHaveBeenCalled();
    panel.setFlagAtlas('blob:two');
    expect(revoke).toHaveBeenCalledWith('blob:one');
    panel.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:two');
  });

  it('FR-916 the live scene loads the atlas once and hands its Blob URL to the panel; the panel uses the shared icon builder', () => {
    const liveMain = liveMainSource.replace(/\/\/.*$/gm, '');
    expect(liveMain).toMatch(/loadFlagAtlas\(net, mapSourceOf\(match\), presentation\)/);
    expect(liveMain).toContain('prepareFlagAtlas(atlas)');
    expect(liveMain).toMatch(/panel\.setFlagAtlas\(/);
    expect(livePanelSource.replace(/\/\/.*$/gm, '')).toContain("from './flag-icon'");
    expect(flagIconSource).toContain('flagIcon(');
  });

  it('NFR-28 the new and touched viewer sources are ASCII and use the strings module', () => {
    expect(languageViolations(livePanelSource)).toStrictEqual([]);
    expect(languageViolations(flagIconSource)).toStrictEqual([]);
    expect(languageViolations(liveMainSource)).toStrictEqual([]);
  });
});
