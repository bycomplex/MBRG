// The Option 3 faction icon of the HUD (spec 050 FR-918..FR-922, FR-926): a 3:2 flag cell framed by a 2 px border in the faction's
// map colour, an aligned colour swatch for an unflagged faction on a flagged map, and the unchanged 12 x 12 swatch on a flagless map.
import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { flagFrameBox, flagIconMode, flagSlotBox, flagSlotMap, hasFlags, type FlagBounds, type FlagIconMode } from '../core/flags';

/** Inner size of the HUD flag cell in CSS px (3:2; the cells are 64 x 42, crisp at 2x with a 24 x 16 box). */
export const FLAG_ICON_WIDTH = 24;
export const FLAG_ICON_HEIGHT = 16;
/** Option 3 frame thickness in CSS px. */
export const FLAG_ICON_BORDER = 2;

/** The presentation data and the verified atlas object URL (undefined while it loads or after a failure). */
export interface FlagRender {
  readonly presentation: PresentationData;
  readonly descriptor: FlagsDescriptor | undefined;
  readonly atlasUrl: string | undefined;
  readonly loaded: boolean;
  /** Faction id -> slot, built once per render so a 301-faction map stays linear (NFR-263). */
  readonly slots: ReadonlyMap<number, number>;
  /** Opaque bounds per slot from the decoded atlas; absent means the whole cell is framed (3:2 fallback). */
  readonly bounds: readonly FlagBounds[] | undefined;
}

const NO_PRESENTATION: PresentationData = { factions: [], territories: [] };

export function flagRender(presentation: PresentationData | undefined, atlasUrl: string | undefined, bounds?: readonly FlagBounds[]): FlagRender {
  const data = presentation ?? NO_PRESENTATION;
  return { presentation: data, descriptor: data.flags, atlasUrl, loaded: atlasUrl !== undefined && hasFlags(data), slots: flagSlotMap(data), bounds };
}

export const rgbCss = (rgb: Rgb | undefined): string | undefined => (rgb === undefined ? undefined : `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`);

export interface BuiltIcon {
  readonly key: string;
  readonly node: HTMLElement;
  readonly mode: FlagIconMode;
}

/**
 * One faction icon: `flag` (the atlas cell of the faction slot), `aligned-swatch` (a colour block as wide as the frame on a mixed map)
 * or `legacy-swatch` (the exact 12 x 12 square of a flagless map or of a failed atlas, FR-917, FR-922). `key` identifies what is
 * drawn, so a shell that keeps one node (the duel callout) replaces it only when the icon changed.
 */
export function flagIcon(flags: FlagRender, factionId: number, rgb: Rgb | undefined): BuiltIcon {
  const mode = flagIconMode(flags.presentation, factionId, flags.loaded, flags.slots);
  const color = rgbCss(rgb);
  const node = document.createElement('span');
  if (mode === 'flag' && flags.descriptor !== undefined && flags.atlasUrl !== undefined) {
    const slot = flags.slots.get(factionId) ?? 0;
    const bounds = flags.bounds?.[slot];
    const cell = document.createElement('span');
    cell.className = 'hud-flag-frame';
    const box =
      bounds === undefined
        ? { width: `${FLAG_ICON_WIDTH}px`, height: `${FLAG_ICON_HEIGHT}px`, ...flagSlotBox(flags.descriptor, slot, FLAG_ICON_WIDTH, FLAG_ICON_HEIGHT) }
        : flagFrameBox(flags.descriptor, slot, bounds, FLAG_ICON_WIDTH, FLAG_ICON_HEIGHT);
    cell.style.width = box.width;
    cell.style.height = box.height;
    if (color !== undefined) cell.style.borderColor = color;
    cell.style.backgroundImage = `url("${flags.atlasUrl}")`;
    cell.style.backgroundSize = box.bgSize;
    cell.style.backgroundPosition = box.bgPos;
    cell.style.backgroundRepeat = 'no-repeat';
    node.className = 'hud-flag';
    node.setAttribute('aria-hidden', 'true');
    node.append(cell);
    const shape = bounds === undefined ? '' : `:${bounds.x},${bounds.y},${bounds.w},${bounds.h}`;
    return { key: `flag:${slot}:${flags.atlasUrl}:${color ?? ''}${shape}`, node, mode };
  }
  if (mode === 'aligned-swatch') {
    node.className = 'hud-swatch hud-swatch-aligned';
    node.setAttribute('aria-hidden', 'true');
    if (color !== undefined) node.style.background = color;
    return { key: `aligned:${color ?? ''}`, node, mode };
  }
  node.className = 'hud-swatch';
  if (color !== undefined) node.style.background = color;
  return { key: `legacy:${color ?? ''}`, node, mode };
}
