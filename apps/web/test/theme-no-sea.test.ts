import { describe, expect, it } from 'vitest';
import { BACKGROUND, BORDER_COLORS, BORDER_WIDTHS, SEA, THEME, hasSeaEntries, mapThemeFor, toMapTheme } from '../src/core/theme';

describe('no-sea map theme', () => {
  it('detects whether a map has sea entries', () => {
    expect(hasSeaEntries(['outside', 'land', 'land'])).toBe(false);
    expect(hasSeaEntries(['outside', 'land', 'sea'])).toBe(true);
  });

  it('uses SEA colour and coast borders for outside when a map has no sea entries', () => {
    const theme = mapThemeFor(THEME, ['outside', 'land']);
    expect(theme.outside).toStrictEqual(SEA);
    expect(theme.sea).toStrictEqual(SEA);
    expect(theme.border.outer).toStrictEqual(BORDER_COLORS.coast);
    expect(theme.width.outer).toBe(BORDER_WIDTHS.coast);
  });

  it('keeps maps with sea entries identical to toMapTheme', () => {
    const theme = mapThemeFor(THEME, ['outside', 'land', 'sea']);
    expect(theme).toStrictEqual(toMapTheme(THEME));
    expect(theme.outside).toStrictEqual(BACKGROUND);
    expect(theme.border.outer).toStrictEqual(BORDER_COLORS.outer);
    expect(theme.width.outer).toBe(BORDER_WIDTHS.outer);
  });
});
