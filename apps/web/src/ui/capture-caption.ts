// The caption bar of a round capture (spec 042 FR-765; spec 050 FR-927): `[icon] <absorber> anexa [icon] <annexed>` on a map that
// declares flags (Option 3 flag cells, or an aligned colour swatch per side when a faction has no flag or the atlas failed); the
// exact legacy single-swatch bar on a flagless map.
import type { FlagsDescriptor, PresentationData, Rgb } from '@mbrg/shared';
import { flagSlotBox, flagSlotOf } from '../core/flags';
import { rgbCss } from './flag-icon';

/** Inner size of the capture caption flag cell in CSS px (3:2, larger than the HUD icon because the caption text is 30 px). */
export const CAPTION_FLAG_WIDTH = 42;
export const CAPTION_FLAG_HEIGHT = 28;
/** Option 3 frame thickness in CSS px. */
export const CAPTION_BORDER_PX = 2;
/** Outer size of the slot: the flag cell plus its 2 px border on each side, and the fallback colour swatch. */
export const CAPTION_SLOT_WIDTH = CAPTION_FLAG_WIDTH + 2 * CAPTION_BORDER_PX;
export const CAPTION_SLOT_HEIGHT = CAPTION_FLAG_HEIGHT + 2 * CAPTION_BORDER_PX;

const BAR_CSS =
  'position:absolute;left:0;right:0;bottom:0;height:68px;display:flex;align-items:center;justify-content:center;gap:16px;padding:0 32px;background:rgba(12,9,6,0.86);color:#fff;font:600 30px "Noto Sans",sans-serif;white-space:nowrap;overflow:hidden;';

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
function sideIcon(presentation: PresentationData, descriptor: FlagsDescriptor, atlasUrl: string | undefined, factionId: number, rgb: Rgb): HTMLElement {
  const color = rgbCss(rgb) ?? 'rgb(255,255,255)';
  if (atlasUrl !== undefined) {
    const slot = flagSlotOf(presentation, factionId);
    if (slot !== undefined) {
      const box = flagSlotBox(descriptor, slot, CAPTION_FLAG_WIDTH, CAPTION_FLAG_HEIGHT);
      const flag = document.createElement('span');
      flag.className = 'caption-flag';
      flag.setAttribute('aria-hidden', 'true');
      flag.style.display = 'inline-block';
      flag.style.flex = 'none';
      flag.style.width = `${CAPTION_FLAG_WIDTH}px`;
      flag.style.height = `${CAPTION_FLAG_HEIGHT}px`;
      flag.style.border = `${CAPTION_BORDER_PX}px solid ${color}`;
      flag.style.borderRadius = '3px';
      flag.style.boxSizing = 'content-box';
      flag.style.backgroundImage = `url("${atlasUrl}")`;
      flag.style.backgroundSize = box.bgSize;
      flag.style.backgroundPosition = box.bgPos;
      flag.style.backgroundRepeat = 'no-repeat';
      return flag;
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
  const { presentation, descriptor, atlasUrl } = input.flags;
  const absorberIcon = sideIcon(presentation, descriptor, atlasUrl, input.absorberId, input.absorberRgb);
  const annexedIcon = sideIcon(presentation, descriptor, atlasUrl, input.annexedId, input.annexedRgb);
  bar.append(absorberIcon, nameSpan(parts.absorber), verbSpan(parts.verb), annexedIcon, nameSpan(parts.annexed));
  return bar;
}
