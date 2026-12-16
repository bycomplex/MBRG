// The avatar slot of a player (spec 049 FR-847 to FR-850, NFR-240, NFR-244): a fixed-size box that always holds the initial badge and,
// when the player has a valid Discord avatar, an `<img>` over it. The image is lazy, decoded off the main thread, sends no referrer
// and has its size set, so a long list shifts nothing; one that fails to load is removed, leaving the initial (no broken-image icon).
// `patchAvatarNode` changes only what differs, so a list refreshed every second re-requests nothing and recreates no `<img>`.
import type { AvatarSpec } from '../core/account';

export interface AvatarOptions {
  /** The side of the box in CSS pixels; the `<img>` has the same `width` and `height`. */
  readonly px: number;
  /** Extra class names of the box (the slot's own look: border, background, font). */
  readonly className?: string;
}

interface Slot {
  readonly doc: Document;
  readonly px: number;
  readonly mark: HTMLElement;
  image: HTMLImageElement | undefined;
  /** The address the image was asked for; a patch with this address changes nothing. */
  url: string | undefined;
  /** The address that failed to load: a later patch with the same address does not ask for it again. */
  failed: string | undefined;
}

const slots = new WeakMap<HTMLElement, Slot>();

const imageOf = (slot: Slot): HTMLImageElement => {
  const image = slot.doc.createElement('img');
  image.className = 'hud-avatar-img';
  // FR-848, FR-850, NFR-244: no referrer, lazy, async decode, intrinsic size, decorative (the name is next to it).
  image.setAttribute('referrerpolicy', 'no-referrer');
  image.setAttribute('loading', 'lazy');
  image.setAttribute('decoding', 'async');
  image.setAttribute('alt', '');
  image.setAttribute('width', String(slot.px));
  image.setAttribute('height', String(slot.px));
  // FR-849: a CDN that does not answer leaves the initial, not a broken image.
  image.addEventListener('error', () => {
    if (slot.image !== image) return;
    slot.failed = slot.url;
    slot.image = undefined;
    slot.url = undefined;
    image.remove();
  });
  return image;
};

/** Makes the slot of a player. `spec.url` is the address built by `core/account` (undefined: the initial only). */
export function createAvatarNode(doc: Document, spec: AvatarSpec, options: AvatarOptions): HTMLElement {
  const node = doc.createElement('span');
  node.className = options.className === undefined ? 'hud-avatar' : `hud-avatar ${options.className}`;
  node.setAttribute('aria-hidden', 'true');
  node.style.width = `${options.px}px`;
  node.style.height = `${options.px}px`;
  const mark = doc.createElement('span');
  mark.className = 'hud-avatar-initial';
  node.append(mark);
  slots.set(node, { doc, px: options.px, mark, image: undefined, url: undefined, failed: undefined });
  patchAvatarNode(node, spec);
  return node;
}

/** Brings the slot to `spec` and touches nothing that already matches (the same address keeps its `<img>`, loaded or failed). */
export function patchAvatarNode(node: HTMLElement, spec: AvatarSpec): void {
  const slot = slots.get(node);
  if (slot === undefined) throw new RangeError('not an avatar node of createAvatarNode');
  if (slot.mark.textContent !== spec.initial) slot.mark.textContent = spec.initial;
  if (spec.url === slot.url) return;
  if (spec.url === undefined) {
    slot.image?.remove();
    slot.image = undefined;
    slot.url = undefined;
    slot.failed = undefined;
    return;
  }
  if (spec.url === slot.failed) return;
  slot.failed = undefined;
  slot.url = spec.url;
  if (slot.image === undefined) {
    slot.image = imageOf(slot);
    node.append(slot.image);
  }
  slot.image.setAttribute('src', spec.url);
}
