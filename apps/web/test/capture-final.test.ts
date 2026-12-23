import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { winnerCaptionOf } from '../src/core/capture';
import { STRINGS } from '../src/core/strings';
import { buildWinnerCaption } from '../src/ui/capture-caption';
import captureMainSource from '../src/ui/capture-main.ts?raw';
import captureCaptionSource from '../src/ui/capture-caption.ts?raw';
import { allWithClass, firstWithClass, installFakeDom, type FakeDocument, type FakeElement } from './helpers/fake-dom';
import { languageViolations } from './helpers/scan';

// The final capture: the winner's caption bar (`<winner> gana la partida`) with the same flag or colour swatch fallback as rounds.

const DESC: FlagsDescriptor = { file: 'flags.png', width: 64, height: 42, columns: 4, count: 6, sha256: 'b'.repeat(64) };
const FLAGGED: PresentationData = {
  factions: [
    { id: 1, name: 'Uno', flag: 0 },
    { id: 2, name: 'Dos', flag: 2 },
  ],
  territories: [],
  flags: DESC,
};
const MIXED: PresentationData = {
  factions: [{ id: 1, name: 'Uno', flag: 0 }, { id: 2, name: 'Dos' }],
  territories: [],
  flags: DESC,
};
const WIN: Rgb = [0, 255, 0];
const color = (rgb: Rgb): string => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

let doc: FakeDocument;

beforeEach(() => {
  doc = installFakeDom(1600, 900).doc;
});

describe('the final capture caption', () => {
  it('uses the strings module for the winner verb', () => {
    expect(STRINGS.captureWinnerVerb).toBe('gana la partida');
    expect(winnerCaptionOf('Francia')).toStrictEqual({ winner: 'Francia', verb: 'gana la partida' });
  });

  it('a flagless map shows the colour swatch, the winner name and that they win the match', () => {
    const bar = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: undefined,
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(3);
    const swatch = bar.children[0]!;
    expect(swatch.className).toBe('');
    expect(swatch.style.cssText).toContain('width:26px');
    expect(swatch.style.cssText).toContain('height:26px');
    expect(swatch.style.cssText).toContain('border:3px solid #fff');
    expect(swatch.style.cssText).toContain(`background:${color(WIN)}`);
    expect(bar.children[1]!.textContent).toBe('Dos');
    expect(bar.children[2]!.textContent).toBe('gana la partida');
    expect(allWithClass(bar, 'caption-flag')).toHaveLength(0);
  });

  it('a flagged map shows the winner flag, the winner name and that they win the match', () => {
    const bar = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(bar.children).toHaveLength(3);
    const icon = bar.children[0]!;
    expect(icon.className).toBe('caption-flag');
    const frame = firstWithClass(icon, 'caption-flag-frame')!;
    expect(frame.style.border).toBe(`2px solid ${color(WIN)}`);
    expect(frame.style.backgroundImage).toBe('url("blob:flags")');
    expect(frame.style.backgroundPosition).toBe('-84px 0px');
    expect(bar.children[1]!.textContent).toBe('Dos');
    expect(bar.children[2]!.textContent).toBe('gana la partida');
  });

  it('a winner without a flag (or a failed atlas) falls back to the colour swatch', () => {
    const mixed = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: MIXED, descriptor: DESC, atlasUrl: 'blob:flags' },
    }) as unknown as FakeElement;
    expect(mixed.children[0]!.className).toBe('caption-swatch-aligned');
    expect(mixed.children[0]!.style.background).toBe(color(WIN));
    const failed = buildWinnerCaption({
      parts: winnerCaptionOf('Dos'),
      winnerId: 2,
      winnerRgb: WIN,
      flags: { presentation: FLAGGED, descriptor: DESC, atlasUrl: undefined },
    }) as unknown as FakeElement;
    expect(failed.children[0]!.className).toBe('caption-swatch-aligned');
    expect(failed.children[0]!.style.background).toBe(color(WIN));
    expect(allWithClass(failed, 'caption-flag')).toHaveLength(0);
  });
});

describe('the final capture wiring', () => {
  it('the capture page builds the winner caption through the helper and has no sentence of its own', () => {
    const main = captureMainSource.replace(/\/\/.*$/gm, '');
    expect(main).toContain('winnerCaptionOf(');
    expect(main).toContain('buildWinnerCaption(');
    expect(main).toContain("request.frame === 'final'");
    expect(main).not.toMatch(/gana la partida/);
    expect(languageViolations(captureMainSource)).toStrictEqual([]);
    expect(languageViolations(captureCaptionSource)).toStrictEqual([]);
  });
});
