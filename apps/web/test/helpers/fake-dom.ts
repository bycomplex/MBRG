// A small stand-in for the DOM, for tests of the avatar slot, the roster and the board panel (the web workspace has no DOM library
// and spec 049 adds no dependency, NFR-241). It keeps what those modules use: element tree, attributes, class names, style, text,
// listeners, and a few layout numbers the test sets by hand. It is not a browser: the screens themselves are reviewed in screenshots.

export class FakeElement {
  tagName: string;
  className = '';
  hidden = false;
  tabIndex = 0;
  title = '';
  type = '';
  value = '';
  placeholder = '';
  autocomplete = '';
  maxLength = 0;
  id = '';
  disabled = false;
  scrollTop = 0;
  clientWidth = 0;
  clientHeight = 0;
  parentNode: FakeElement | undefined;
  children: FakeElement[] = [];
  style: Record<string, string> & { setProperty(name: string, value: string): void } = Object.assign({} as Record<string, string>, {
    setProperty(this: Record<string, string>, name: string, value: string): void {
      this[name] = value;
    },
  });
  dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  private own = '';
  focused = false;
  ownerDoc: FakeDocument | undefined;

  constructor(tagName: string, ownerDoc?: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDoc = ownerDoc;
  }

  get parentElement(): FakeElement | undefined {
    return this.parentNode;
  }

  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  querySelector(selector: string): FakeElement | null {
    const match = (e: FakeElement): boolean =>
      selector.startsWith('.') ? e.className.split(/\s+/).includes(selector.slice(1)) : e.tagName === selector.toUpperCase();
    return this.children.flatMap((c) => c.all()).find(match) ?? null;
  }

  get textContent(): string {
    return this.children.length === 0 ? this.own : this.children.map((c) => c.textContent).join('');
  }

  set textContent(value: string) {
    for (const c of this.children) c.parentNode = undefined;
    this.children = [];
    this.own = value;
  }

  get classList(): { add(name: string): void; remove(name: string): void; toggle(name: string, force?: boolean): void; contains(name: string): boolean } {
    const names = (): string[] => this.className.split(/\s+/).filter((n) => n !== '');
    const set = (list: string[]): void => void (this.className = list.join(' '));
    return {
      add: (name) => set([...new Set([...names(), name])]),
      remove: (name) => set(names().filter((n) => n !== name)),
      toggle: (name, force) => {
        const has = names().includes(name);
        const want = force ?? !has;
        set(want ? [...new Set([...names(), name])] : names().filter((n) => n !== name));
      },
      contains: (name) => names().includes(name),
    };
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }

  prepend(...nodes: FakeElement[]): void {
    for (const node of nodes) node.remove();
    for (const node of nodes) node.parentNode = this;
    this.children.unshift(...nodes);
  }

  insertBefore(node: FakeElement, ref: FakeElement | null): FakeElement {
    node.remove();
    node.parentNode = this;
    const at = ref === null ? -1 : this.children.indexOf(ref);
    if (at === -1) this.children.push(node);
    else this.children.splice(at, 0, node);
    return node;
  }

  remove(): void {
    const parent = this.parentNode;
    if (parent === undefined) return;
    parent.children = parent.children.filter((c) => c !== this);
    this.parentNode = undefined;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const c of this.children) c.parentNode = undefined;
    this.children = [];
    this.own = '';
    this.append(...nodes);
  }

  contains(node: FakeElement): boolean {
    return node === this || this.children.some((c) => c.contains(node));
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  dispatch(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  focus(): void {
    this.focused = true;
    if (this.ownerDoc !== undefined) this.ownerDoc.activeElement = this;
  }

  /** Every element below this one (and this one), depth first. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }

  find(predicate: (element: FakeElement) => boolean): FakeElement | undefined {
    return this.all().find(predicate);
  }

  byClass(name: string): FakeElement[] {
    return this.all().filter((e) => e.className.split(/\s+/).includes(name));
  }
}

export class FakeDocument {
  /** Every element made, in order: a test counts `img` made to see whether a refresh recreated one. */
  readonly made: FakeElement[] = [];
  readonly head = new FakeElement('head', this);
  activeElement: FakeElement | null = null;
  private readonly listeners = new Map<string, ((event: unknown) => void)[]>();

  createElement(tagName: string): FakeElement {
    const element = new FakeElement(tagName, this);
    this.made.push(element);
    return element;
  }

  createElementNS(_ns: string, tagName: string): FakeElement {
    return this.createElement(tagName);
  }

  getElementById(id: string): FakeElement | null {
    return this.head.all().find((e) => e.id === id) ?? this.made.find((e) => e.id === id) ?? null;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((fn) => fn !== listener));
  }

  dispatch(type: string, event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  listenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }

  made_(tagName: string): FakeElement[] {
    return this.made.filter((e) => e.tagName === tagName.toUpperCase());
  }
}

/** The fake document typed as the DOM one, for the modules under test. */
export const asDocument = (doc: FakeDocument): Document => doc as unknown as Document;
export const asElement = (element: FakeElement): HTMLElement => element as unknown as HTMLElement;
export const asFake = (element: unknown): FakeElement => element as FakeElement;
