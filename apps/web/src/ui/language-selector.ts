// Shared accessible language selector component for every interactive screen.
// Uses changeLanguage, currentLanguage and hasUnsavedImportWork from ui/language.ts; asks via the app's dialog style
// before reloading when the importer has unsaved work. Built with DOM APIs only (no innerHTML).
import { STRINGS, fillTemplate } from '../core/strings';
import { changeLanguage, currentLanguage, hasUnsavedImportWork, type Lang } from './language';
import { LANGUAGE_CSS } from './language-style';

const STYLE_ID = 'language-selector-style';
const SVG_NS = 'http://www.w3.org/2000/svg';
const CONFIRM_TITLE_ID = 'lang-unsaved-title';
const CONFIRM_TEXT_ID = 'lang-unsaved-text';

export interface LangOption {
  readonly code: Lang;
  readonly label: string;
  readonly short: string;
}

export const LANG_OPTIONS: readonly LangOption[] = [
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'es', label: 'Espa\u00f1ol', short: 'ES' },
];

export interface LanguageSelectorOptions {
  /** Compact height suited to the 50/52 px viewer, lobby and profile headers. */
  readonly compact?: boolean;
  /** Show EN/ES instead of the full language name when data-layout="phone". */
  readonly mobileShort?: boolean;
  /** Container that receives the unsaved-work confirmation dialog scrim (defaults to document.body). */
  readonly dialogHost?: HTMLElement;
  /** Optional document override for unit tests. */
  readonly doc?: Document;
  /** Optional override for unit tests; defaults to changeLanguage from ui/language.ts. */
  readonly onChange?: (lang: Lang) => void;
  /** Optional override for unit tests; defaults to hasUnsavedImportWork from ui/language.ts. */
  readonly hasUnsaved?: () => boolean;
}

const openClosers = new Set<(returnFocus?: boolean) => void>();

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID) !== null) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = LANGUAGE_CSS;
  doc.head.append(style);
}

function svgEl(doc: Document, tag: string, attrs: Readonly<Record<string, string>>): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function createGlobeIcon(doc: Document): SVGElement {
  const svg = svgEl(doc, 'svg', {
    class: 'lang-icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl(doc, 'circle', { cx: '12', cy: '12', r: '9.5' }),
    svgEl(doc, 'ellipse', { cx: '12', cy: '12', rx: '4.2', ry: '9.5' }),
    svgEl(doc, 'line', { x1: '2.8', y1: '9', x2: '21.2', y2: '9' }),
    svgEl(doc, 'line', { x1: '2.8', y1: '15', x2: '21.2', y2: '15' }),
  );
  return svg;
}

function createCaretIcon(doc: Document): SVGElement {
  const svg = svgEl(doc, 'svg', {
    class: 'lang-caret',
    viewBox: '0 0 12 12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'aria-hidden': 'true',
  });
  const shape = svgEl(doc, 'polyline', { points: '2.5,4.2 6,7.8 9.5,4.2' });
  svg.append(shape);
  return svg;
}

function createCheckIcon(doc: Document): SVGElement {
  const svg = svgEl(doc, 'svg', {
    class: 'lang-check',
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'aria-hidden': 'true',
  });
  const shape = svgEl(doc, 'polyline', { points: '3.2,8.4 6.5,11.6 12.8,4.6' });
  svg.append(shape);
  return svg;
}

function optionFor(lang: Lang): LangOption {
  return LANG_OPTIONS.find((item) => item.code === lang) ?? LANG_OPTIONS[0]!;
}

/** Shows the app-styled confirmation dialog before reloading with unsaved importer work. */
function confirmUnsavedReload(
  doc: Document,
  host: HTMLElement,
  returnFocusTo: HTMLElement,
  onConfirm: () => void,
): void {
  const scrim = doc.createElement('div');
  scrim.className = 'account-scrim';
  const dialog = doc.createElement('div');
  dialog.className = 'account-dialog';
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', CONFIRM_TITLE_ID);
  dialog.setAttribute('aria-describedby', CONFIRM_TEXT_ID);

  const heading = doc.createElement('h2');
  heading.className = 'account-dialog-title';
  heading.id = CONFIRM_TITLE_ID;
  heading.textContent = STRINGS.langUnsavedTitle;

  const text = doc.createElement('p');
  text.className = 'account-dialog-text';
  text.id = CONFIRM_TEXT_ID;
  text.textContent = STRINGS.langUnsavedText;

  const actions = doc.createElement('div');
  actions.className = 'account-dialog-actions';

  const close = (): void => {
    doc.removeEventListener('keydown', onKey);
    scrim.remove();
    if (returnFocusTo.isConnected !== false) returnFocusTo.focus();
  };

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'hud-btn';
  cancelBtn.textContent = STRINGS.langUnsavedCancel;
  cancelBtn.addEventListener('click', close);

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'hud-btn primary';
  confirmBtn.textContent = STRINGS.langUnsavedConfirm;
  confirmBtn.addEventListener('click', () => {
    doc.removeEventListener('keydown', onKey);
    scrim.remove();
    onConfirm();
  });

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const next = doc.activeElement === confirmBtn ? cancelBtn : confirmBtn;
      next.focus();
    }
  };

  scrim.addEventListener('click', (event) => {
    if (event.target === scrim) close();
  });

  actions.append(cancelBtn, confirmBtn);
  dialog.append(heading, text, actions);
  scrim.append(dialog);
  host.append(scrim);
  doc.addEventListener('keydown', onKey);
  cancelBtn.focus();
}

/** Mounts the accessible language selector inside `parent`. */
export function mountLanguageSelector(parent: HTMLElement, options: LanguageSelectorOptions = {}): HTMLElement {
  const doc = options.doc ?? document;
  const apply = options.onChange ?? changeLanguage;
  const isDirty = options.hasUnsaved ?? hasUnsavedImportWork;
  ensureStyle(doc);

  const active = currentLanguage();
  const activeOption = optionFor(active);

  const wrap = doc.createElement('div');
  const classes = ['lang-wrap'];
  if (options.compact === true) classes.push('is-compact');
  if (options.mobileShort === true) classes.push('is-mobile-short');
  wrap.className = classes.join(' ');
  wrap.setAttribute('data-lang-widget', '');

  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'lang-trigger';
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', fillTemplate(STRINGS.langMenuLabel, { name: activeOption.label }));

  const fullLabel = doc.createElement('span');
  fullLabel.className = 'lang-label-full';
  fullLabel.textContent = activeOption.label;

  const shortLabel = doc.createElement('span');
  shortLabel.className = 'lang-label-short';
  shortLabel.textContent = activeOption.short;

  trigger.append(createGlobeIcon(doc), fullLabel, shortLabel, createCaretIcon(doc));

  const menu = doc.createElement('div');
  menu.className = 'lang-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  const optionButtons: HTMLButtonElement[] = [];

  const onOutsideClick = (event: Event): void => {
    if (!wrap.contains(event.target as Node)) close(false);
  };

  const close = (returnFocus = false): void => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    openClosers.delete(close);
    doc.removeEventListener('click', onOutsideClick);
    if (returnFocus) trigger.focus();
  };

  const open = (focusActive = false): void => {
    for (const closer of [...openClosers]) closer(false);
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    openClosers.add(close);
    doc.addEventListener('click', onOutsideClick);
    if (focusActive) {
      const target =
        optionButtons.find((btn) => btn.getAttribute('data-set-lang') === currentLanguage()) ?? optionButtons[0];
      target?.focus();
    }
  };

  const choose = (next: Lang): void => {
    close(true);
    if (next === currentLanguage()) return;
    if (isDirty()) {
      const host = options.dialogHost ?? doc.body;
      confirmUnsavedReload(doc, host, trigger, () => apply(next));
      return;
    }
    apply(next);
  };

  for (const item of LANG_OPTIONS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-option';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('data-set-lang', item.code);
    btn.setAttribute('aria-checked', String(item.code === active));
    const nameSpan = doc.createElement('span');
    nameSpan.textContent = item.label;
    btn.append(nameSpan, createCheckIcon(doc));
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      choose(item.code);
    });
    optionButtons.push(btn);
    menu.append(btn);
  }

  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (menu.hidden) open(false);
    else close(false);
  });

  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(true);
    } else if (event.key === 'Escape') {
      if (!menu.hidden) {
        event.preventDefault();
        close(true);
      }
    }
  });

  menu.addEventListener('keydown', (event) => {
    const idx = optionButtons.indexOf(doc.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIdx = idx < 0 ? 0 : (idx + 1) % optionButtons.length;
      optionButtons[nextIdx]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const nextIdx = idx < 0 ? optionButtons.length - 1 : (idx - 1 + optionButtons.length) % optionButtons.length;
      optionButtons[nextIdx]?.focus();
    } else if (event.key === 'Tab') {
      close(false);
    }
  });

  wrap.append(trigger, menu);
  parent.append(wrap);
  return wrap;
}
