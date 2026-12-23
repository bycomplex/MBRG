// The caption bar of a round capture (spec 042 FR-765; spec 050 FR-927): `[icon] <absorber> anexa [icon] <annexed>` on a map that
// declares flags (Option 3 flag cells, or an aligned colour swatch per side when a faction has no flag or the atlas failed); the
// exact legacy single-swatch bar on a flagless map.
import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { CAPTURE_CAPTION_HEIGHT } from '../core/capture';
import { flagFrameBox, flagSlotBox, flagSlotOf, type FlagBounds } from '../core/flags';
import { rgbCss } from './flag-icon';

/** Inner size of the capture caption flag cell in CSS px (3:2, larger than the HUD icon because the caption text is 30 px). */
export const CAPTION_FLAG_WIDTH = 42;
export const CAPTION_FLAG_HEIGHT = 28;
/** Option 3 frame thickness in CSS px. */
export const CAPTION_BORDER_PX = 2;
/** Outer size of the slot: the flag cell plus its 2 px border on each side, and the fallback colour swatch. */
export const CAPTION_SLOT_WIDTH = CAPTION_FLAG_WIDTH + 2 * CAPTION_BORDER_PX;
export const CAPTION_SLOT_HEIGHT = CAPTION_FLAG_HEIGHT + 2 * CAPTION_BORDER_PX;

const BAR_CSS = `position:absolute;left:0;right:0;bottom:0;height:${CAPTURE_CAPTION_HEIGHT}px;display:flex;align-items:center;justify-content:center;gap:16px;padding:0 32px;background:rgba(12,9,6,0.86);color:#fff;font:600 30px "Noto Sans",sans-serif;white-space:nowrap;overflow:hidden;`;

export interface CaptionParts {
  readonly absorber: string;
  readonly verb: string;
  readonly annexed: string;
}

export interface CaptionFlags {
  readonly presentation: PresentationData;
  readonly descriptor: FlagsDescriptor;
  /** Object URL of the verified atlas, or undefined when the atlas failed to load. */
  readonly atlasUrl: string | undefined;
  /** Opaque bounds per slot from the decoded atlas; absent means the frame keeps the 3:2 cell. */
  readonly bounds?: readonly FlagBounds[] | undefined;
}

export interface CaptionInput {
  readonly parts: CaptionParts;
  readonly absorberId: number;
  readonly annexedId: number;
  readonly absorberRgb: Rgb;
  readonly annexedRgb: Rgb;
  /** Undefined on a flagless map: the caption keeps the exact legacy DOM. */
  readonly flags: CaptionFlags | undefined;
}

export interface WinnerCaptionParts {
  readonly winner: string;
  readonly verb: string;
}

export interface WinnerCaptionInput {
  readonly parts: WinnerCaptionParts;
  readonly winnerId: number;
  readonly winnerRgb: Rgb;
  /** Undefined on a flagless map: the caption shows a colour swatch. */
  readonly flags: CaptionFlags | undefined;
}

function nameSpan(text: string): HTMLElement {
  const node = document.createElement('span');
  node.textContent = text;
  node.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;';
  return node;
}

function verbSpan(text: string): HTMLElement {
  const node = document.createElement('span');
  node.textContent = text;
  node.style.cssText = 'flex:none;font-weight:400;opacity:0.75;';
  return node;
}

/** One side of a flagged-map caption: the Option 3 flag cell when the faction has a flag and the atlas loaded, else a swatch. */
function sideIcon(
  presentation: PresentationData,
  descriptor: FlagsDescriptor,
  atlasUrl: string | undefined,
  bounds: readonly FlagBounds[] | undefined,
  factionId: number,
  rgb: Rgb,
): HTMLElement {
  const color = rgbCss(rgb) ?? 'rgb(255,255,255)';
  if (atlasUrl !== undefined) {
    const slot = flagSlotOf(presentation, factionId);
    if (slot !== undefined) {
      const visible = bounds?.[slot];
      const box =
        visible === undefined
          ? { width: `${CAPTION_FLAG_WIDTH}px`, height: `${CAPTION_FLAG_HEIGHT}px`, ...flagSlotBox(descriptor, slot, CAPTION_FLAG_WIDTH, CAPTION_FLAG_HEIGHT) }
          : flagFrameBox(descriptor, slot, visible, CAPTION_FLAG_WIDTH, CAPTION_FLAG_HEIGHT);
      const slotNode = document.createElement('span');
      slotNode.className = 'caption-flag';
      slotNode.setAttribute('aria-hidden', 'true');
      slotNode.style.display = 'inline-flex';
      slotNode.style.alignItems = 'center';
      slotNode.style.justifyContent = 'center';
      slotNode.style.flex = 'none';
      slotNode.style.width = `${CAPTION_SLOT_WIDTH}px`;
      slotNode.style.height = `${CAPTION_SLOT_HEIGHT}px`;
      slotNode.style.boxSizing = 'border-box';
      const frame = document.createElement('span');
      frame.className = 'caption-flag-frame';
      frame.style.display = 'block';
      frame.style.flex = 'none';
      frame.style.width = box.width;
      frame.style.height = box.height;
      frame.style.border = `${CAPTION_BORDER_PX}px solid ${color}`;
      frame.style.borderRadius = '3px';
      frame.style.boxSizing = 'content-box';
      frame.style.backgroundImage = `url("${atlasUrl}")`;
      frame.style.backgroundSize = box.bgSize;
      frame.style.backgroundPosition = box.bgPos;
      frame.style.backgroundRepeat = 'no-repeat';
      slotNode.append(frame);
      return slotNode;
    }
  }
  const swatch = document.createElement('span');
  swatch.className = 'caption-swatch-aligned';
  swatch.setAttribute('aria-hidden', 'true');
  swatch.style.display = 'inline-block';
  swatch.style.flex = 'none';
  swatch.style.width = `${CAPTION_SLOT_WIDTH}px`;
  swatch.style.height = `${CAPTION_SLOT_HEIGHT}px`;
  swatch.style.borderRadius = '3px';
  swatch.style.boxSizing = 'border-box';
  swatch.style.background = color;
  return swatch;
}

/** Builds the caption bar over the foot of the capture image. */
export function buildCaption(input: CaptionInput): HTMLElement {
  const bar = document.createElement('div');
  bar.style.cssText = BAR_CSS;
  const parts = input.parts;
  if (input.flags === undefined) {
    const swatch = document.createElement('span');
    swatch.style.cssText = `flex:none;width:26px;height:26px;border-radius:5px;border:3px solid #fff;background:${rgbCss(input.absorberRgb) ?? 'rgb(255,255,255)'};`;
    bar.append(swatch, nameSpan(parts.absorber), verbSpan(parts.verb), nameSpan(parts.annexed));
    return bar;
  }
  const { presentation, descriptor, atlasUrl, bounds } = input.flags;
  const absorberIcon = sideIcon(presentation, descriptor, atlasUrl, bounds, input.absorberId, input.absorberRgb);
  const annexedIcon = sideIcon(presentation, descriptor, atlasUrl, bounds, input.annexedId, input.annexedRgb);
  bar.append(absorberIcon, nameSpan(parts.absorber), verbSpan(parts.verb), annexedIcon, nameSpan(parts.annexed));
  return bar;
}

/** Builds the caption bar of the finished match: the winner's flag or colour swatch, their name and that they win the match. */
export function buildWinnerCaption(input: WinnerCaptionInput): HTMLElement {
  const bar = document.createElement('div');
  bar.style.cssText = BAR_CSS;
  const parts = input.parts;
  if (input.flags === undefined) {
    const swatch = document.createElement('span');
    swatch.style.cssText = `flex:none;width:26px;height:26px;border-radius:5px;border:3px solid #fff;background:${rgbCss(input.winnerRgb) ?? 'rgb(255,255,255)'};`;
    bar.append(swatch, nameSpan(parts.winner), verbSpan(parts.verb));
    return bar;
  }
  const { presentation, descriptor, atlasUrl, bounds } = input.flags;
  const icon = sideIcon(presentation, descriptor, atlasUrl, bounds, input.winnerId, input.winnerRgb);
  bar.append(icon, nameSpan(parts.winner), verbSpan(parts.verb));
  return bar;
}
