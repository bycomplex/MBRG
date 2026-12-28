import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage, SPANISH } from '../src/core/strings';
import { mountLanguageSelector } from '../src/ui/language-selector';
import { LANGUAGE_CSS } from '../src/ui/language-style';
import { setImportWorkDirty } from '../src/ui/import-work';
import selectorSource from '../src/ui/language-selector.ts?raw';
import startSource from '../src/ui/live-start.ts?raw';
import panelSource from '../src/ui/live-panel.ts?raw';
import lobbySource from '../src/ui/play-lobby.ts?raw';
import importMainSource from '../src/ui/import-main.ts?raw';
import importLibrarySource from '../src/ui/import-library.ts?raw';
import myMapsSource from '../src/ui/my-maps.ts?raw';
import profileModalSource from '../src/ui/profile-modal.ts?raw';
import playDomSource from '../src/ui/play-dom.ts?raw';
import livePanelStyleSource from '../src/ui/live-panel-style.ts?raw';
import captureMainSource from '../src/ui/capture-main.ts?raw';
import creditsHtml from '../public/credits.html?raw';
import { codeOnly, languageViolations } from './helpers/scan';

type Listener = (ev: Record<string, unknown>) => void;

class FakeEl {
  tagName: string;
  className = '';
  id = '';
  type = '';
  hidden = false;
  textContent = '';
  isConnected = true;
  parentElement: FakeEl | null = null;
  children: FakeEl[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  private doc: FakeDoc;

  constructor(doc: FakeDoc, tag: string) {
    this.doc = doc;
    this.tagName = tag.toUpperCase();
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'class') this.className = value;
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  append(...nodes: FakeEl[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      node.isConnected = true;
      this.children.push(node);
    }
  }

  remove(): void {
    this.isConnected = false;
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    for (const child of this.children) {
      if (child.contains(target)) return true;
    }
    return false;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(ev: Record<string, unknown>): void {
    let stopped = false;
    const event = {
      ...ev,
      target: ev.target ?? this,
      preventDefault: () => {},
      stopPropagation: () => {
        stopped = true;
      },
    };
    const list = [...(this.listeners.get(String(ev.type)) ?? [])];
    for (const fn of list) fn(event);
    if (!stopped && ev.bubbles && this.parentElement) {
      this.parentElement.dispatchEvent({ ...ev, target: event.target });
    }
  }

  click(): void {
    this.dispatchEvent({ type: 'click', bubbles: true });
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  querySelectorAll(selector: string): FakeEl[] {
    const matches = (el: FakeEl): boolean => {
      if (selector.startsWith('.')) {
        const classes = selector.slice(1).split('.');
        const have = el.className.split(/\s+/);
        return classes.every((c) => have.includes(c));
      }
      return el.tagName === selector.toUpperCase();
    };
    const out: FakeEl[] = [];
    const walk = (node: FakeEl): void => {
      for (const child of node.children) {
        if (matches(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeDoc {
  head = new FakeEl(this, 'head');
  body = new FakeEl(this, 'body');
  activeElement: FakeEl | null = null;
  private listeners = new Map<string, Listener[]>();

  createElement(tag: string): FakeEl {
    return new FakeEl(this, tag);
  }

  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(this, tag);
  }

  getElementById(id: string): FakeEl | null {
    const find = (root: FakeEl): FakeEl | null => {
      if (root.id === id) return root;
      for (const child of root.children) {
        const hit = find(child);
        if (hit) return hit;
      }
      return null;
    };
    return find(this.head) ?? find(this.body);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(type: string, ev: Record<string, unknown>): void {
    const list = [...(this.listeners.get(type) ?? [])];
    for (const fn of list) fn({ type, preventDefault: () => {}, stopPropagation: () => {}, ...ev });
  }
}

function setupDom() {
  const doc = new FakeDoc();
  const host = doc.createElement('div');
  doc.body.append(host);
  const confirmSpy = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  return { doc, host, confirmSpy };
}

function key(target: FakeEl, keyName: string) {
  target.dispatchEvent({ type: 'keydown', key: keyName, bubbles: true });
}

afterEach(() => {
  setLanguage('es');
  setImportWorkDirty(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('language selector component', () => {
  it('renders accessible globe trigger with English and Español options and marks the current language', () => {
    setLanguage('en');
    const { doc, host } = setupDom();
    const wrap = mountLanguageSelector(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      onChange: vi.fn(),
      hasUnsaved: () => false,
    }) as unknown as FakeEl;
    const trigger = wrap.querySelector('.lang-trigger')!;
    const menu = wrap.querySelector('.lang-menu')!;
    const options = wrap.querySelectorAll('.lang-option');

    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-label')).toBe('Language: English');
    expect(trigger.querySelector('.lang-icon')).not.toBeNull();
    expect(trigger.querySelector('.lang-label-full')?.textContent).toBe('English');
    expect(trigger.querySelector('.lang-label-short')?.textContent).toBe('EN');
    expect(menu.hidden).toBe(true);
    expect(options).toHaveLength(2);
    expect(options.map((b) => b.querySelector('span')?.textContent)).toStrictEqual(['English', 'Español']);
    expect(options[0]!.getAttribute('aria-checked')).toBe('true');
    expect(options[1]!.getAttribute('aria-checked')).toBe('false');
  });

  it('supports keyboard open, arrow wrapping, Escape returning focus, and outside click close', () => {
    setLanguage('en');
    const { doc, host } = setupDom();
    const wrap = mountLanguageSelector(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      onChange: vi.fn(),
      hasUnsaved: () => false,
    }) as unknown as FakeEl;
    const trigger = wrap.querySelector('.lang-trigger')!;
    const menu = wrap.querySelector('.lang-menu')!;
    const options = wrap.querySelectorAll('.lang-option');

    trigger.focus();
    key(trigger, 'Enter');
    expect(menu.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(doc.activeElement).toBe(options[0]);

    key(menu, 'ArrowDown');
    expect(doc.activeElement).toBe(options[1]);
    key(menu, 'ArrowDown');
    expect(doc.activeElement).toBe(options[0]);
    key(menu, 'ArrowUp');
    expect(doc.activeElement).toBe(options[1]);

    key(menu, 'Escape');
    expect(menu.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(doc.activeElement).toBe(trigger);

    key(trigger, ' ');
    expect(menu.hidden).toBe(false);
    key(menu, 'Escape');
    expect(menu.hidden).toBe(true);

    key(trigger, 'ArrowDown');
    expect(menu.hidden).toBe(false);
    doc.dispatch('click', { target: doc.body });
    expect(menu.hidden).toBe(true);
  });

  it('does not reload when picking the current language and calls onChange immediately when clean', () => {
    setLanguage('es');
    const onChange = vi.fn();
    const { doc, host } = setupDom();
    const wrap = mountLanguageSelector(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      onChange,
      hasUnsaved: () => false,
    }) as unknown as FakeEl;
    const options = wrap.querySelectorAll('.lang-option');

    options[1]!.click(); // es (current)
    expect(onChange).not.toHaveBeenCalled();

    options[0]!.click(); // en (other)
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('en');
  });

  it('asks confirmation with an app-styled alertdialog instead of window.confirm when importer has unsaved work', () => {
    setLanguage('en');
    const onChange = vi.fn();
    const { doc, host, confirmSpy } = setupDom();
    const wrap = mountLanguageSelector(host as unknown as HTMLElement, {
      doc: doc as unknown as Document,
      dialogHost: host as unknown as HTMLElement,
      onChange,
      hasUnsaved: () => true,
    }) as unknown as FakeEl;
    const trigger = wrap.querySelector('.lang-trigger')!;
    const options = wrap.querySelectorAll('.lang-option');

    trigger.click();
    options[1]!.click(); // es
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    const dialog = host.querySelector('.account-dialog')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    const buttons = dialog.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    // Tab cycles inside the dialog only (focus trap).
    expect(doc.activeElement).toBe(buttons[0]);
    doc.dispatch('keydown', { key: 'Tab' });
    expect(doc.activeElement).toBe(buttons[1]);
    doc.dispatch('keydown', { key: 'Tab' });
    expect(doc.activeElement).toBe(buttons[0]);
    // Escape closes the dialog without changing language and returns focus to trigger.
    doc.dispatch('keydown', { key: 'Escape' });
    expect(host.querySelector('.account-dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(doc.activeElement).toBe(trigger);

    // Re-open and confirm.
    trigger.click();
    options[1]!.click();
    const confirmBtn = host.querySelector('.account-dialog')!.querySelectorAll('button')[1]!;
    confirmBtn.click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('es');
  });
});

describe('language selector wiring, ordering and stylesheet', () => {
  it('uses only --hud-* tokens, data-layout phone sizing, >= 40 px touch targets and no innerHTML', () => {
    expect(LANGUAGE_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    for (const m of LANGUAGE_CSS.matchAll(/rgba?\([^)]*\)/g)) expect(m[0], m[0]).toMatch(/^rgba\(0, 0, 0, /);
    expect(LANGUAGE_CSS).not.toMatch(/@media[^{]*(?:min|max)-width/);
    expect(LANGUAGE_CSS).toContain('[data-layout="phone"]');
    expect(LANGUAGE_CSS).toContain('min-height: 40px');
    expect(codeOnly(selectorSource)).not.toMatch(/\binnerHTML\b|\binsertAdjacentHTML\b/);
    expect(codeOnly(selectorSource)).not.toMatch(/\bconfirm\s*\(/);
    expect(languageViolations(selectorSource)).toStrictEqual([]);
  });

  it('mounts before the account on every screen and never in Discord captures', () => {
    // Landing & Create Match
    const startIdx = startSource.indexOf('mountLanguageSelector(topUtils');
    expect(startIdx).toBeGreaterThan(-1);
    expect(startIdx).toBeLessThan(startSource.indexOf('mountAccount(topUtils'));
    const createIdx = startSource.indexOf('mountLanguageSelector(topRight');
    expect(createIdx).toBeGreaterThan(-1);
    expect(createIdx).toBeLessThan(startSource.indexOf('mountAccount(topRight'));

    // Match viewer
    const viewerIdx = panelSource.indexOf('mountLanguageSelector(topRight');
    expect(viewerIdx).toBeGreaterThan(-1);
    expect(viewerIdx).toBeLessThan(panelSource.indexOf('const chipButton = button(topRight'));

    // Lobby
    const lobbyIdx = lobbySource.indexOf('mountLanguageSelector(chips');
    expect(lobbyIdx).toBeGreaterThan(-1);
    expect(lobbyIdx).toBeLessThan(lobbySource.indexOf("button', 'hud-lobby-profile', chips"));

    // Import / Library & My maps
    expect(importMainSource.indexOf('mountLanguageSelector(topRight')).toBeLessThan(importMainSource.indexOf('mountAccount(topRight'));
    expect(myMapsSource.indexOf('mountLanguageSelector(topRight')).toBeLessThan(myMapsSource.indexOf('mountAccount(topRight'));

    // Profile modal does NOT mount the selector (the screen behind it already has it; keeps FR-860 focus trap intact).
    expect(profileModalSource).not.toContain('mountLanguageSelector');

    // Join, closed and client-only wait cards mount it via openCard; lobby passes showLanguage: false because its topbar has it.
    expect(playDomSource).toContain('mountLanguageSelector(corner');
    expect(lobbySource).toContain('{ showLanguage: false }');

    // Topbars set z-index above side panels so the dropdown is never covered by backdrop-filter stacking contexts.
    expect(livePanelStyleSource).toMatch(/\.hud-top\s*\{[^}]*z-index:\s*6;/);
    expect(livePanelStyleSource).toMatch(/\.hud-lobby-topbar\s*\{[^}]*z-index:\s*6;/);

    // Captures never mount it
    expect(captureMainSource).not.toContain('mountLanguageSelector');
    expect(captureMainSource).not.toContain('language-selector');
  });

  it('preserves dirty state when resuming the guide from the advanced form and keeps mobile viewer stats whole', () => {
    expect(importMainSource).not.toMatch(/backAction = undefined;\s*setImportWorkDirty\(false\);\s*resume\(\);/);
    expect(importLibrarySource).toContain('setImportWorkDirty(showingGuide && guideFile !== undefined);');
    expect(importLibrarySource).toContain('if (guideFile !== undefined) setImportWorkDirty(true);');
    expect(livePanelStyleSource).toMatch(/\.hud\[data-layout="phone"\] \.hud-chip-stats\s*\{\s*flex:\s*0 0 auto;\s*white-space:\s*nowrap;/);
    expect(LANGUAGE_CSS).toContain('[data-narrow="1"]');
  });

  it('marks importer dirty on step 2 edits, includes selector in credits.html and shortens Spanish landing placeholder', () => {
    expect(importLibrarySource).toMatch(/nameInput\.addEventListener\('input'[\s\S]{0,120}setImportWorkDirty\(true\)/);
    expect(importLibrarySource).toMatch(/setRegionMode[\s\S]{0,240}setImportWorkDirty\(true\)/);
    expect(importLibrarySource).toMatch(/const setGrouping =[\s\S]{0,180}setImportWorkDirty\(true\)/);
    expect(importLibrarySource).toMatch(/checkbox\.addEventListener\('change'[\s\S]{0,120}setImportWorkDirty\(true\)/);

    expect(creditsHtml).toContain('data-lang-widget');
    expect(creditsHtml).toContain("KEY='mbrg:lang'");
    expect(creditsHtml).toContain('English');
    expect(creditsHtml).toContain('Espa\u00f1ol');

    expect(SPANISH.landingInputPlaceholder.length).toBeLessThanOrEqual(42);
  });
});
