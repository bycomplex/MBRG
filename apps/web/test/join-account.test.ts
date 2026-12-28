// Spec 048 FR-837 (web): the Join screen of a signed-in visitor shows the display name and joins with the account; a signed-out
// visitor sees today's screen. The DOM is not available here: the decision is pure and the wiring is scanned; the screens are
// reviewed in screenshots (.claude/review/048/).
import { afterEach, describe, expect, it } from 'vitest';
import type { Me } from '@mbrg/protocol';
import { joinAccountOf } from '../src/core/account';
import { STRINGS } from '../src/core/strings';
import type { PlayNet } from '../src/ui/live-net';
import { showJoin } from '../src/ui/play-join';
import joinSource from '../src/ui/play-join.ts?raw';
import entrySource from '../src/ui/play-main.ts?raw';
import controlSource from '../src/ui/account-control.ts?raw';
import { codeOnly, languageViolations, stripComments } from './helpers/scan';

const ACCOUNT: Me = { signedIn: true, discordId: '123456789012345678', name: 'Ana', avatar: null, admin: false };

describe('FR-837 who joins with the account', () => {
  it('FR-837 a signed-in visitor joins as their display name; anybody else joins as today', () => {
    expect(joinAccountOf(ACCOUNT)).toBe('Ana');
    expect(joinAccountOf({ signedIn: false })).toBeUndefined();
    expect(joinAccountOf(undefined)).toBeUndefined();
  });
});

describe('FR-837 FR-831 the join screen wiring', () => {
  const join = stripComments(joinSource);

  it('FR-837 the account join shows the name read-only and sends no name', () => {
    expect(join).toContain('deps.account');
    expect(join).toContain('aria-readonly');
    expect(join).toContain('.joinAsAccount(');
  });

  it('FR-831 the anonymous join is the one it was: the name rule, then the join with a name and no credentials', () => {
    expect(join).toContain('checkName(');
    expect(join).toMatch(/\.join\(deps\.matchId, \{ name: checked\.name/);
  });

  it('FR-837 FR-843 the door asks who the visitor is once, through the same account read, and only where it can matter', () => {
    const entry = stripComments(entrySource);
    expect(entry).toContain('readAccount(');
    expect(entry.match(/readAccount\(/g)?.length).toBe(1);
    // FR-843: the door asks before it names the screen, and tells the entry rule whether the visitor is signed in.
    expect(entry).toContain('entryScreen(stage, player !== undefined, clientOnly, me?.signedIn === true)');
    expect(entry).toMatch(/clientOnly \|\| player === undefined\) \? await readAccount\(net\)/);
    expect(stripComments(controlSource)).toContain('export async function readAccount');
    expect(codeOnly(joinSource)).not.toMatch(/\bfetch\s*\(/);
    expect(languageViolations(joinSource)).toStrictEqual([]);
  });
});

interface FakeNode {
  tagName: string;
  id: string;
  className: string;
  textContent: string;
  value: string;
  type: string;
  name: string;
  autocomplete: string;
  maxLength: number;
  placeholder: string;
  readOnly: boolean;
  disabled: boolean;
  style: { display: string };
  dataset: Record<string, string>;
  attrs: Map<string, string>;
  children: FakeNode[];
  listeners: Map<string, ((event: { preventDefault(): void }) => void)[]>;
  get firstElementChild(): FakeNode | null;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  querySelector(selector: string): FakeNode | null;
  addEventListener(type: string, fn: (event: { preventDefault(): void }) => void): void;
}

function makeNode(tag: string): FakeNode {
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    value: '',
    type: '',
    name: '',
    autocomplete: '',
    maxLength: 0,
    placeholder: '',
    readOnly: false,
    disabled: false,
    style: { display: '' },
    dataset: {},
    attrs: new Map(),
    children: [],
    listeners: new Map(),
    get firstElementChild() {
      return this.children[0] ?? null;
    },
    append(...nodes: FakeNode[]) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes: FakeNode[]) {
      this.children = [...nodes];
    },
    setAttribute(name: string, value: string) {
      this.attrs.set(name, value);
    },
    getAttribute(name: string) {
      return this.attrs.get(name) ?? null;
    },
    removeAttribute(name: string) {
      this.attrs.delete(name);
    },
    querySelector(selector: string) {
      const cls = selector.startsWith('.') ? selector.slice(1) : '';
      return walk(this).find((n) => n !== this && cls !== '' && n.className.split(/\s+/).includes(cls)) ?? null;
    },
    addEventListener(type: string, fn: (event: { preventDefault(): void }) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    },
  };
  return node;
}

function walk(root: FakeNode): FakeNode[] {
  const out: FakeNode[] = [root];
  for (const child of root.children) out.push(...walk(child));
  return out;
}

function installFakeDom(): { panel: FakeNode; restore: () => void } {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevWin = (globalThis as { window?: unknown }).window;
  const head = makeNode('head');
  const map = makeNode('canvas');
  map.id = 'map';
  const labels = makeNode('canvas');
  labels.id = 'labels';
  const panel = makeNode('div');
  panel.id = 'panel';
  const byId = new Map<string, FakeNode>([
    ['map', map],
    ['labels', labels],
    ['panel', panel],
  ]);
  (globalThis as { document: unknown }).document = {
    head,
    createElement: (tag: string) => makeNode(tag),
    createElementNS: (_ns: string, tag: string) => makeNode(tag),
    getElementById: (id: string) => head.children.find((n) => n.id === id) ?? byId.get(id) ?? null,
  };
  (globalThis as { window: unknown }).window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => undefined,
  };
  return {
    panel,
    restore: () => {
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { window?: unknown }).window = prevWin;
    },
  };
}

function fakeNet(): { net: PlayNet; joins: unknown[]; accountJoins: unknown[] } {
  const joins: unknown[] = [];
  const accountJoins: unknown[] = [];
  const pending = new Promise<never>(() => undefined);
  const net = {
    join: (matchId: string, body: { name: string; requestId: string }) => {
      joins.push({ matchId, body });
      return pending;
    },
    joinAsAccount: (matchId: string, requestId: string) => {
      accountJoins.push({ matchId, requestId });
      return pending;
    },
  } as unknown as PlayNet;
  return { net, joins, accountJoins };
}

describe('FR-837 signed-in join renders static non-editable name', () => {
  let restore: (() => void) | undefined;
  afterEach(() => {
    restore?.();
    restore = undefined;
  });

  it('renders no input element when signed in, exposes the Discord name as an accessible read-only field, and submits via joinAsAccount', () => {
    const dom = installFakeDom();
    restore = dom.restore;
    const { net, joins, accountJoins } = fakeNet();
    showJoin({
      matchId: 'm1',
      net,
      storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      pageUrl: 'https://example.test/',
      makeId: () => 'req-1',
      account: 'Ana',
      host: false,
      onLobby: () => undefined,
      onMatch: () => undefined,
    });

    const nodes = walk(dom.panel);
    const form = nodes.find((n) => n.tagName === 'FORM');
    expect(form).toBeDefined();
    const formNodes = walk(form!);
    // Must not render an <input> or <textarea> that a browser, mobile keyboard or autofill could edit.
    expect(formNodes.filter((n) => n.tagName === 'INPUT' || n.tagName === 'TEXTAREA')).toStrictEqual([]);
    const nameField = formNodes.find((n) => n.getAttribute('aria-label') === STRINGS.joinName);
    expect(nameField).toBeDefined();
    expect(nameField!.textContent).toBe('Ana');
    expect(nameField!.getAttribute('role')).toBe('textbox');
    expect(nameField!.getAttribute('aria-readonly')).toBe('true');

    for (const fn of form!.listeners.get('submit') ?? []) fn({ preventDefault: () => undefined });
    expect(accountJoins).toStrictEqual([{ matchId: 'm1', requestId: 'req-1' }]);
    expect(joins).toStrictEqual([]);
  });

  it('keeps the anonymous join screen with an editable text input unchanged', () => {
    const dom = installFakeDom();
    restore = dom.restore;
    const { net, joins, accountJoins } = fakeNet();
    showJoin({
      matchId: 'm1',
      net,
      storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      pageUrl: 'https://example.test/',
      makeId: () => 'req-2',
      account: undefined,
      host: false,
      onLobby: () => undefined,
      onMatch: () => undefined,
    });

    const form = walk(dom.panel).find((n) => n.tagName === 'FORM')!;
    const input = walk(form).find((n) => n.tagName === 'INPUT');
    expect(input).toBeDefined();
    expect(input!.type).toBe('text');
    expect(input!.readOnly).toBe(false);
    expect(input!.getAttribute('aria-label')).toBe(STRINGS.joinName);
    expect(input!.placeholder).toBe(STRINGS.joinName);

    input!.value = 'Carlos';
    for (const fn of form.listeners.get('submit') ?? []) fn({ preventDefault: () => undefined });
    expect(joins).toStrictEqual([{ matchId: 'm1', body: { name: 'Carlos', requestId: 'req-2' } }]);
    expect(accountJoins).toStrictEqual([]);
  });
});
