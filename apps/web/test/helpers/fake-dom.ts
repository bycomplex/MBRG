// A minimal DOM for the viewer shell tests (Vitest runs in Node, with no jsdom dependency: NFR-260). It keeps the element tree,
// classes, attributes, inline style properties, dataset, listeners and textContent that `ui/` modules use.
import { vi } from 'vitest';

type Listener = (event: unknown) => void;

export class FakeStyle {
  [key: string]: unknown;
  cssText = '';
  setProperty(name: string, value: string): void {
    this[name] = value;
  }
}

export class FakeElement {
  readonly tagName: string;
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly listeners = new Map<string, Listener[]>();
  parentNode: FakeElement | null = null;
  className = '';
  hidden = false;
  id = '';
  value = '';
  disabled = false;
  type = '';
  placeholder = '';
  title = '';
  clientWidth = 0;
  clientHeight = 0;
  private text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    return this.children.map((child) => child.textContent).join('') + this.text;
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.text = String(value);
  }

  private detach(node: FakeElement): void {
    const parent = node.parentNode;
    if (parent === null) return;
    const at = parent.children.indexOf(node);
    if (at >= 0) parent.children.splice(at, 1);
    node.parentNode = null;
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.text += node;
        continue;
      }
      this.detach(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }

  prepend(...nodes: (FakeElement | string)[]): void {
    for (const node of [...nodes].reverse()) {
      if (typeof node === 'string') {
        this.text = node + this.text;
        continue;
      }
      this.detach(node);
      node.parentNode = this;
      this.children.unshift(node);
    }
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    for (const child of this.children) child.parentNode = null;
    this.children.length = 0;
    this.text = '';
    this.append(...nodes);
  }

  insertBefore(node: FakeElement, ref: FakeElement | null): void {
    this.detach(node);
    node.parentNode = this;
    const at = ref === null ? -1 : this.children.indexOf(ref);
    if (at < 0) this.children.push(node);
    else this.children.splice(at, 0, node);
  }

  removeChild(node: FakeElement): void {
    const at = this.children.indexOf(node);
    if (at >= 0) this.children.splice(at, 1);
    node.parentNode = null;
  }

  replaceWith(node: FakeElement): void {
    const parent = this.parentNode;
    if (parent === null) return;
    const at = parent.children.indexOf(this);
    if (at < 0) return;
    parent.children[at] = node;
    node.parentNode = parent;
    this.parentNode = null;
  }

  contains(node: FakeElement): boolean {
    let current: FakeElement | null = node;
    while (current !== null) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    if (name === 'id') return this.id === '' ? null : this.id;
    if (name === 'class') return this.className === '' ? null : this.className;
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    if (name === 'id') this.id = '';
    if (name === 'class') this.className = '';
    this.attributes.delete(name);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list !== undefined) this.listeners.set(type, list.filter((f) => f !== fn));
  }

  focus(): void {}
  select(): void {}
  blur(): void {}
  click(): void {}

  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number; x: number; y: number; toJSON(): object } {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
  }

  descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    for (const child of this.children) out.push(child, ...child.descendants());
    return out;
  }

  hasClass(name: string): boolean {
    return this.className.split(/\s+/).includes(name);
  }
}

export class FakeDocument {
  readonly head = new FakeElement('head');
  readonly body = new FakeElement('body');
  readonly documentElement = new FakeElement('html');
  readonly listeners = new Map<string, Listener[]>();

  createElement(tag: string): FakeElement {
    return new FakeElement(tag);
  }

  createElementNS(_namespace: string, tag: string): FakeElement {
    return new FakeElement(tag);
  }

  getElementById(id: string): FakeElement | null {
    return [...this.head.descendants(), ...this.body.descendants()].find((element) => element.id === id) ?? null;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list !== undefined) this.listeners.set(type, list.filter((f) => f !== fn));
  }
}

export interface FakeWindow {
  innerWidth: number;
  innerHeight: number;
  addEventListener(type: string, fn: Listener): void;
  removeEventListener(type: string, fn: Listener): void;
  dispatch(type: string): void;
}

export interface FakeDom {
  readonly doc: FakeDocument;
  readonly win: FakeWindow;
}

/** Installs `document` and `window` as globals (call `vi.unstubAllGlobals()` in afterEach). */
export function installFakeDom(width = 1280, height = 800): FakeDom {
  const doc = new FakeDocument();
  const listeners = new Map<string, Listener[]>();
  const win: FakeWindow = {
    innerWidth: width,
    innerHeight: height,
    addEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (list !== undefined) listeners.set(type, list.filter((f) => f !== fn));
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn({});
    },
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  return { doc, win };
}

/** Every descendant of `root` (not `root`) whose class list contains `name`. */
export function allWithClass(root: FakeElement, name: string): FakeElement[] {
  return root.descendants().filter((element) => element.hasClass(name));
}

/** The first descendant of `root` whose class list contains `name`. */
export function firstWithClass(root: FakeElement, name: string): FakeElement | undefined {
  return root.descendants().find((element) => element.hasClass(name));
}
