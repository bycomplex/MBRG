import { describe, expect, it } from 'vitest';
import { avatarSpecOf, avatarUrl, discordIdOf, initialOf, playerAvatarUrl } from '../src/core/account';
import { createAvatarNode, patchAvatarNode } from '../src/ui/avatar';
import avatarSource from '../src/ui/avatar.ts?raw';
import { FakeDocument, asDocument, asElement, asFake } from './helpers/fake-dom';
import { stripComments } from './helpers/scan';

// Spec 049 T5 (FR-847..FR-851, NFR-240, NFR-244): the address of an avatar, the initial, and the slot that shows them.

const ID = '123456789012345678';
const HASH = 'ab'.repeat(16);
const ANIMATED = `a_${'cd'.repeat(16)}`;

describe('FR-848 the address of an avatar', () => {
  it('FR-848 comes only from the Discord CDN with a bounded size (64 by default, 128 for the profile)', () => {
    expect(playerAvatarUrl(`discord:${ID}`, HASH)).toBe(`https://cdn.discordapp.com/avatars/${ID}/${HASH}.png?size=64`);
    expect(playerAvatarUrl(`discord:${ID}`, ANIMATED, 128)).toBe(`https://cdn.discordapp.com/avatars/${ID}/${ANIMATED}.png?size=128`);
    expect(avatarUrl(ID, HASH, 128)).toBe(`https://cdn.discordapp.com/avatars/${ID}/${HASH}.png?size=128`);
  });

  it('FR-848 FR-851 no address for an anonymous player, a bot id that is no snowflake, or a missing, null or invalid reference', () => {
    expect(playerAvatarUrl('player:Ab1', HASH)).toBeUndefined();
    expect(playerAvatarUrl('discord:12', HASH)).toBeUndefined();
    expect(playerAvatarUrl(`discord:${ID}`, undefined)).toBeUndefined();
    expect(playerAvatarUrl(`discord:${ID}`, null)).toBeUndefined();
    for (const bad of ['', 'AB'.repeat(16), 'ab'.repeat(15), `${HASH}/../x`, `${HASH}?size=4096`, 'a_' + 'ab'.repeat(15), 'https://evil.example/x.png', `${HASH}\n`]) {
      expect(playerAvatarUrl(`discord:${ID}`, bad), bad).toBeUndefined();
    }
  });

  it('FR-848 the Discord id has 17 to 20 digits and nothing else', () => {
    expect(discordIdOf(`discord:${ID}`)).toBe(ID);
    expect(discordIdOf(`discord:${'1'.repeat(16)}`)).toBeUndefined();
    expect(discordIdOf(`discord:${'1'.repeat(21)}`)).toBeUndefined();
    expect(discordIdOf(`discord:${ID}x`)).toBeUndefined();
    expect(discordIdOf('player:abc')).toBeUndefined();
    expect(discordIdOf(ID)).toBeUndefined();
  });

  it('FR-847 the slot of a player is the image address and the initial of the name', () => {
    expect(avatarSpecOf(`discord:${ID}`, HASH, ' ana')).toStrictEqual({ url: avatarUrl(ID, HASH), initial: 'A' });
    expect(avatarSpecOf(`discord:${ID}`, undefined, 'ana')).toStrictEqual({ url: undefined, initial: 'A' });
    expect(avatarSpecOf('player:x', HASH, 'ñandú')).toStrictEqual({ url: undefined, initial: 'Ñ' });
    expect(initialOf('')).toBe('?');
    expect(initialOf('   ')).toBe('?');
  });
});

const make = (url: string | undefined, initial = 'A', px = 28) => {
  const doc = new FakeDocument();
  const node = createAvatarNode(asDocument(doc), { url, initial }, { px, className: 'slot' });
  return { doc, node, fake: asFake(node), img: () => asFake(node).children.find((c) => c.tagName === 'IMG') };
};

describe('FR-847 FR-848 FR-850 NFR-244 the avatar slot', () => {
  it('FR-847 with no address it is the initial only, and a box of fixed size', () => {
    const { fake, img, doc } = make(undefined);
    expect(img()).toBeUndefined();
    expect(fake.textContent).toBe('A');
    expect(fake.className).toBe('hud-avatar slot');
    expect([fake.style.width, fake.style.height]).toStrictEqual(['28px', '28px']);
    expect(doc.made_('img')).toHaveLength(0);
    expect(fake.getAttribute('aria-hidden')).toBe('true');
  });

  it('FR-848 FR-850 NFR-244 with an address it holds an image with no referrer, lazy, async, decorative and of fixed size', () => {
    const url = avatarUrl(ID, HASH) as string;
    const { img } = make(url);
    const image = img() as NonNullable<ReturnType<typeof img>>;
    expect(image.getAttribute('src')).toBe(url);
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(image.getAttribute('alt')).toBe('');
    expect([image.getAttribute('width'), image.getAttribute('height')]).toStrictEqual(['28', '28']);
  });

  it('FR-849 an image that fails to load is removed and the initial stays: no broken image', () => {
    const url = avatarUrl(ID, HASH) as string;
    const { img, fake } = make(url, 'Z');
    img()!.dispatch('error');
    expect(img()).toBeUndefined();
    expect(fake.textContent).toBe('Z');
  });

  it('FR-849 FR-850 a failed address is not asked for again, and a new address is', () => {
    const url = avatarUrl(ID, HASH) as string;
    const other = avatarUrl(ID, ANIMATED) as string;
    const { img, node, doc } = make(url);
    img()!.dispatch('error');
    patchAvatarNode(node, { url, initial: 'A' });
    expect(img()).toBeUndefined();
    patchAvatarNode(node, { url: other, initial: 'A' });
    expect(img()?.getAttribute('src')).toBe(other);
    expect(doc.made_('img')).toHaveLength(2);
  });

  it('FR-850 NFR-240 patching with the same address and initial changes nothing: the same image, no write, no new element', () => {
    const url = avatarUrl(ID, HASH) as string;
    const { img, node, doc, fake } = make(url);
    const image = img();
    const made = doc.made.length;
    const writes: string[] = [];
    image!.setAttribute = (name: string, value: string) => void writes.push(`${name}=${value}`);
    for (let i = 0; i < 50; i++) patchAvatarNode(node, { url, initial: 'A' });
    expect(img()).toBe(image);
    expect(doc.made).toHaveLength(made);
    expect(writes).toStrictEqual([]);
    expect(fake.children).toHaveLength(2);
  });

  it('FR-850 a new address reuses the same image element and writes only its src; a new initial writes only the text', () => {
    const url = avatarUrl(ID, HASH) as string;
    const other = avatarUrl(ID, ANIMATED) as string;
    const { img, node, doc, fake } = make(url);
    const image = img();
    patchAvatarNode(node, { url: other, initial: 'B' });
    expect(img()).toBe(image);
    expect(image!.getAttribute('src')).toBe(other);
    expect(fake.textContent).toBe('B');
    expect(doc.made_('img')).toHaveLength(1);
  });

  it('FR-847 an address that goes away (the account was deleted) leaves the initial only', () => {
    const { img, node, fake } = make(avatarUrl(ID, HASH));
    patchAvatarNode(node, { url: undefined, initial: 'A' });
    expect(img()).toBeUndefined();
    expect(fake.textContent).toBe('A');
    patchAvatarNode(node, { url: avatarUrl(ID, HASH), initial: 'A' });
    expect(img()).toBeDefined();
  });

  it('FR-847 a node that is not an avatar slot is refused', () => {
    const doc = new FakeDocument();
    expect(() => patchAvatarNode(asElement(doc.createElement('span')), { url: undefined, initial: 'A' })).toThrow(RangeError);
  });
});

describe('FR-848 the module', () => {
  it('FR-848 holds no address of its own, no fetch and no referrer other than none', () => {
    const code = stripComments(avatarSource);
    expect(code).not.toContain('discordapp');
    expect(code).not.toContain('fetch(');
    expect(code).toContain("'no-referrer'");
  });
});
