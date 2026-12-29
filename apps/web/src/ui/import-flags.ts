// Spec 052 M4 (FR-978..FR-981): flag picker modal and preview helpers for the importer's prepare step.
// Uses the existing pure and UI flag modules without duplicating licence, search, rasterisation or stripe logic.
import { FLAG_CELL, checkFlagProvenance, namesIn } from '@mbrg/shared';
import type { CommonsErrorKind, CommonsSearchItem } from '../core/commons-search';
import { FLAG_CATALOGUE_ALIASES } from '../core/flag-aliases';
import { normalizeFlagName } from '../core/flag-auto';
import { loadFlagCatalogue, loadRegionalFlagCountries, regionalFlagCountries, regionalFlagCountryName, type CatalogueFlag, type CatalogueFlagData, type RegionalCatalogueFlag, type RegionalCatalogueOutcome } from './flag-catalogue';
import { checkFlagProvenanceFields, type FlagProvenanceFields } from '../core/flag-provenance-fields';
import type { StripeFlagSpec } from '../core/flag-stripe';
import { importErrorItem } from '../core/import-errors';
import { ownWorkFlagProvenance, webFlagProvenance } from '../core/own-file-provenance';
import { STRINGS, currentLanguage, fillTemplate } from '../core/strings';
import { createCommonsFlags, type CommonsFlags } from './commons-flags';
import { catalogueFlagCell, catalogueFlagProvenance, readFlagSourceFile, stripeFlag, type FlagCell } from './flag-source';
import { button, h } from './play-dom';

export type FlagStatus = 'ok' | 'amber' | 'red';
export type FlagPickerTab = 'catalogue' | 'wikimedia' | 'upload' | 'stripes';
const isRegionGroup = (group: string): boolean => group === 'region';

export interface PreparedFlagEntry {
  readonly id: string;
  readonly label: string;
  readonly cell: FlagCell;
  readonly provenance: FlagProvenanceFields;
  readonly status: FlagStatus;
  readonly reason?: string;
}

export interface FlagModalFaction {
  readonly key: string;
  readonly name: string;
  readonly color: string;
}

export interface FlagModalOptions {
  readonly parent: HTMLElement;
  readonly faction: FlagModalFaction;
  readonly factions: readonly FlagModalFaction[];
  readonly currentFlags: ReadonlyMap<string, PreparedFlagEntry>;
  readonly authorName: string;
  readonly initialTab?: FlagPickerTab;
  readonly commons?: CommonsFlags;
  readonly catalogueLoader?: () => Promise<readonly CatalogueFlag[]>;
  readonly regionalCatalogueLoader?: (countries: readonly string[]) => Promise<RegionalCatalogueOutcome | readonly RegionalCatalogueFlag[]>;
  readonly onApply: (entry: PreparedFlagEntry, targetKeys: readonly string[]) => void;
  readonly onRemove: () => void;
  readonly onClose?: () => void;
}

export interface FlagModalHandle {
  close(): void;
}

type StripePatternId = 'h2' | 'h3' | 'v2' | 'v3' | 'cross';

const FALLBACK_AUTHOR = 'Author';

function safeAuthor(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' ? FALLBACK_AUTHOR : trimmed.slice(0, 200);
}

/** Draws a 64 x 42 RGBA flag cell directly onto a canvas (no object URL, no DOM img). */
export function paintFlagCell(canvas: HTMLCanvasElement, cell: FlagCell): void {
  canvas.width = FLAG_CELL.width;
  canvas.height = FLAG_CELL.height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  if (typeof ImageData === 'function') {
    const img = new ImageData(new Uint8ClampedArray(cell.bytes), FLAG_CELL.width, FLAG_CELL.height);
    ctx.putImageData(img, 0, 0);
  }
}

/** Option 3 flag frame from spec 050, backed by a canvas so no SVG or blob URL enters the DOM. */
export function createFlagFrame(cell: FlagCell, borderColor: string, large = false): HTMLElement {
  const frame = h('span', large ? 'hud-flag-frame is-lg' : 'hud-flag-frame');
  frame.style.borderColor = borderColor;
  const canvas = h('canvas', '', frame) as HTMLCanvasElement;
  canvas.width = FLAG_CELL.width;
  canvas.height = FLAG_CELL.height;
  paintFlagCell(canvas, cell);
  return frame;
}

/** Removes only red (invalid/blocked) flags; amber (manual-review) and ok flags stay untouched. */
export function removeInvalidFlags(flags: ReadonlyMap<string, PreparedFlagEntry>): Map<string, PreparedFlagEntry> {
  const next = new Map<string, PreparedFlagEntry>();
  for (const [key, entry] of flags) {
    if (isFlagEntryValid(entry)) next.set(key, entry);
  }
  return next;
}

/** Checks a flag entry's provenance against the shared rules (used in Prepare and before upload). */
export function isFlagEntryValid(entry: PreparedFlagEntry): boolean {
  if (entry.status === 'red') return false;
  if (entry.provenance.origin === 'catalogue') {
    const zero = '0'.repeat(64);
    const descriptor = { file: 'flags.png', width: FLAG_CELL.width, height: FLAG_CELL.height, columns: 1, count: 1, sha256: zero } as const;
    return checkFlagProvenance(
      { atlasSha256: zero, flags: [{ slot: 0, cellSha256: entry.cell.sha256, ...entry.provenance }] },
      { descriptor, cellSha256: [entry.cell.sha256], isCatalogueFlag: () => true },
    ).ok;
  }
  return checkFlagProvenanceFields(entry.provenance, entry.cell.sha256);
}

function commonsErrorMessage(error: CommonsErrorKind): string {
  switch (error) {
    case 'commons-rate-limited':
      return STRINGS.flagWikiErrorRate;
    case 'commons-empty':
      return STRINGS.flagWikiEmpty;
    case 'commons-too-large':
      return STRINGS.flagWikiErrorTooLarge;
    case 'commons-unusable':
      return STRINGS.flagWikiErrorUnusable;
    case 'commons-no-response':
      return STRINGS.flagWikiNoResponse;
  }
}

function stripeSpecFor(pattern: StripePatternId, colors: readonly string[]): StripeFlagSpec {
  const c0 = colors[0] ?? '#1f4e79';
  const c1 = colors[1] ?? '#f4ebd6';
  const c2 = colors[2] ?? '#c45147';
  switch (pattern) {
    case 'h2':
      return { pattern: 'bands', direction: 'horizontal', colors: [c0, c1] };
    case 'h3':
      return { pattern: 'bands', direction: 'horizontal', colors: [c0, c1, c2] };
    case 'v2':
      return { pattern: 'bands', direction: 'vertical', colors: [c0, c1] };
    case 'v3':
      return { pattern: 'bands', direction: 'vertical', colors: [c0, c1, c2] };
    case 'cross':
      return { pattern: 'cross', field: c0, cross: c1 };
  }
}

function makeFlagId(prefix: string, sha256: string): string {
  return `${prefix}:${sha256.slice(0, 16)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', currentLanguage() === 'es' ? ',' : '.')} MiB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Display name for a catalogue entry in the active language, reusing FLAG_CATALOGUE_ALIASES in Spanish. */
export function displayCatalogueName(flag: CatalogueFlagData & { readonly aliases?: readonly string[] }): string {
  if (currentLanguage() === 'en') return namesIn(flag, 'en').name;
  const aliases = flag.aliases ?? FLAG_CATALOGUE_ALIASES[flag.id];
  if (aliases === undefined || aliases.length === 0) return flag.name;
  if (flag.group === 'world') return aliases[0]!;
  // For 1815, English manifest names come first and the Spanish name comes last (skip 1815:mrt mis-alias).
  if (flag.id === '1815:mrt') return flag.name;
  const normBase = normalizeFlagName(flag.name);
  const spanishCandidates = aliases.filter((a) => normalizeFlagName(a) !== normBase);
  return spanishCandidates.length > 0 ? spanishCandidates[spanishCandidates.length - 1]! : aliases[0]!;
}

function matchesCatQuery(
  flag: CatalogueFlagData & { readonly aliases?: readonly string[] },
  displayName: string,
  normQuery: string,
): boolean {
  if (normQuery === '') return true;
  if (normalizeFlagName(displayName).includes(normQuery)) return true;
  if (normalizeFlagName(flag.name).includes(normQuery)) return true;
  if (flag.nameEn !== undefined && normalizeFlagName(flag.nameEn).includes(normQuery)) return true;
  if (flag.nameLocal !== undefined && normalizeFlagName(flag.nameLocal).includes(normQuery)) return true;
  if (flag.id.toLowerCase().includes(normQuery)) return true;
  const aliases = flag.aliases ?? FLAG_CATALOGUE_ALIASES[flag.id] ?? [];
  return aliases.some((alias) => normalizeFlagName(alias).includes(normQuery));
}

export function openFlagModal(options: FlagModalOptions): FlagModalHandle {
  const previousFocus =
    document.activeElement !== null && typeof (document.activeElement as HTMLElement).focus === 'function'
      ? (document.activeElement as HTMLElement)
      : null;
  const commons = options.commons ?? createCommonsFlags();
  const loadCatalogue = options.catalogueLoader ?? loadFlagCatalogue;
  const loadRegionalCatalogue = options.regionalCatalogueLoader ?? loadRegionalFlagCountries;
  const regionalCountries = regionalFlagCountries();
  const author = safeAuthor(options.authorName);

  let closed = false;
  let activeTab: FlagPickerTab = options.initialTab ?? 'catalogue';
  let draft: PreparedFlagEntry | undefined = options.currentFlags.get(options.faction.key);
  let selectedCatId: string | undefined;
  let shareOpen = false;
  const shareKeys = new Set<string>();

  // Catalogue tab state.
  let catLoaded = false;
  let catLoading = false;
  let catFailed = false;
  let catItems: readonly CatalogueFlag[] = [];
  const regionalByCountry = new Map<string, readonly RegionalCatalogueFlag[]>();
  const regionalLoading = new Set<string>();
  const regionalFailed = new Set<string>();
  let regionalCountry: string | undefined;
  let catSearch = '';
  let catGroup: 'all' | 'world' | '1815' | 'region' = 'all';
  let catRunId = 0;

  // Wikimedia tab state.
  let wikiQuery = options.faction.name;
  let wikiStatus: 'idle' | 'searching' | 'downloading' | 'done' | 'empty' | 'error' = 'idle';
  let wikiAutoSearched = false;
  let wikiError = '';
  let wikiItems: readonly CommonsSearchItem[] = [];
  let wikiSelectedTitle: string | undefined;
  let wikiRunId = 0;

  // Upload tab state.
  let upFileName = '';
  let upFileSub = '';
  let upCell: FlagCell | undefined;
  let upError = '';
  let upOriginChoice: 'own' | 'web' = 'own';
  let upUrl = '';
  let upFreeUse = false;
  let upCommonsRedirect = false;
  let upCommonsTitle = '';
  let upRunId = 0;

  // Stripe tab state.
  let stripePattern: StripePatternId = 'h3';
  const stripeColors: [string, string, string] = ['#1f4e79', '#f4ebd6', '#c45147'];
  let stripeRunId = 0;

  // --- DOM shell ---
  const backdrop = h('div', 'flag-modal-backdrop', options.parent);
  const modal = h('div', 'flag-modal', backdrop);
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const titleId = `flag-modal-title-${options.faction.key.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  modal.setAttribute('aria-labelledby', titleId);

  const head = h('div', 'flag-modal-head', modal);
  const heading = h('h2', 'flag-modal-title', head);
  heading.id = titleId;
  heading.textContent = fillTemplate(STRINGS.flagModalTitle, { name: options.faction.name });

  const closeBtn = h('button', 'flag-modal-close', head) as HTMLButtonElement;
  closeBtn.type = 'button';
  closeBtn.textContent = STRINGS.flagModalCloseGlyph;
  closeBtn.setAttribute('aria-label', STRINGS.flagModalCloseLabel);

  const previewStrip = h('div', 'flag-preview-strip', modal);
  const previewLeft = h('div', 'flag-preview-left', previewStrip);
  const previewFrame = h('span', '', previewLeft);
  const previewInfo = h('div', 'flag-preview-info', previewLeft);
  const previewName = h('span', 'flag-preview-name', previewInfo);
  const previewSub = h('span', 'flag-preview-sub', previewInfo);

  const previewActions = h('div', 'flag-preview-actions', previewStrip);
  const shareToggleBtn = button(
    previewActions,
    STRINGS.flagModalShareBtn,
    () => {
      shareOpen = !shareOpen;
      renderHeaderAndShare();
    },
    'hud-btn sm',
  );
  const removeBtn = button(
    previewActions,
    STRINGS.flagModalRemoveBtn,
    () => {
      close();
      options.onRemove();
    },
    'hud-btn danger sm',
  );

  const shareBox = h('div', 'flag-share-box', modal);
  const shareHead = h('div', 'flag-share-head', shareBox);
  h('span', '', shareHead).textContent = STRINGS.flagModalShareHint;
  const shareCountLabel = h('span', 'hud-num', shareHead);
  const shareGrid = h('div', 'flag-share-grid', shareBox);

  const tabBar = h('div', 'flag-src-tabs', modal);
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', STRINGS.flagModalTabsLabel);

  const tabDefs: readonly [FlagPickerTab, string][] = [
    ['catalogue', STRINGS.flagTabCatalogue],
    ['wikimedia', STRINGS.flagTabWikimedia],
    ['upload', STRINGS.flagTabUpload],
    ['stripes', STRINGS.flagTabStripes],
  ];
  const tabBtns = new Map<FlagPickerTab, HTMLButtonElement>();
  for (const [id, label] of tabDefs) {
    const btn = h('button', 'flag-src-tab', tabBar) as HTMLButtonElement;
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-src', id);
    btn.textContent = label;
    btn.addEventListener('click', () => selectTab(id));
    btn.addEventListener('keydown', (e) => {
      const idx = tabDefs.findIndex(([t]) => t === id);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectTab(tabDefs[(idx + 1) % tabDefs.length]![0], true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectTab(tabDefs[(idx + tabDefs.length - 1) % tabDefs.length]![0], true);
      }
    });
    tabBtns.set(id, btn);
  }

  const body = h('div', 'flag-modal-body', modal);

  const foot = h('div', 'flag-modal-foot', modal);
  const cancelBtn = button(foot, STRINGS.flagModalCancelBtn, () => close());
  const applyBtn = button(
    foot,
    STRINGS.flagModalApplyBtn,
    () => {
      if (draft === undefined || draft.status === 'red') return;
      if (activeTab === 'upload' && !canApplyUpload()) return;
      const targets = [options.faction.key, ...shareKeys];
      const chosen = draft;
      close();
      options.onApply(chosen, targets);
    },
    'hud-btn primary',
  );

  // --- Lifecycle & Focus Trap ---
  const focusableInModal = (): HTMLElement[] => {
    const out: HTMLElement[] = [];
    const walk = (node: HTMLElement): void => {
      if (node.hidden) return;
      const tag = node.tagName;
      const isControl =
        (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'A') &&
        !(node as HTMLButtonElement).disabled &&
        node.tabIndex !== -1;
      if (isControl) out.push(node);
      for (let i = 0; i < node.children.length; i++) {
        walk(node.children[i] as HTMLElement);
      }
    };
    walk(modal);
    return out;
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const items = focusableInModal();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || active === null || !modal.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || active === null || !modal.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  function close(): void {
    if (closed) return;
    closed = true;
    wikiRunId++;
    catRunId++;
    upRunId++;
    stripeRunId++;
    commons.cancel();
    document.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
    options.onClose?.();
    previousFocus?.focus();
  }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKeyDown);

  // --- Header & Share ---
  function renderHeaderAndShare(): void {
    previewFrame.replaceChildren();
    if (draft !== undefined) {
      previewFrame.append(createFlagFrame(draft.cell, options.faction.color, true));
      previewName.textContent = draft.label;
      previewSub.textContent =
        draft.status === 'red'
          ? (draft.reason ?? STRINGS.prepFlagRedDefaultReason)
          : draft.status === 'amber'
            ? STRINGS.flagModalReviewSub
            : STRINGS.flagModalVerifiedSub;
    } else {
      const sw = h('span', 'hud-swatch-aligned is-lg', previewFrame);
      sw.style.background = options.faction.color;
      previewName.textContent = STRINGS.flagModalNoneTitle;
      previewSub.textContent = STRINGS.flagModalNoneSub;
    }

    const hasCurrent = options.currentFlags.has(options.faction.key);
    removeBtn.hidden = !hasCurrent && draft === undefined;
    shareToggleBtn.hidden = draft === undefined;
    shareToggleBtn.textContent =
      shareKeys.size > 0
        ? fillTemplate(STRINGS.flagModalSharedBtn, { count: shareKeys.size })
        : STRINGS.flagModalShareBtn;

    shareBox.hidden = !shareOpen || draft === undefined;
    if (!shareBox.hidden) {
      shareCountLabel.textContent =
        shareKeys.size === 1
          ? STRINGS.flagModalShareCountOne
          : fillTemplate(STRINGS.flagModalShareCountMany, { count: shareKeys.size });
      shareGrid.replaceChildren();
      for (const other of options.factions) {
        if (other.key === options.faction.key) continue;
        const lbl = h('label', 'flag-share-opt', shareGrid);
        const cb = h('input', '', lbl) as HTMLInputElement;
        cb.type = 'checkbox';
        cb.checked = shareKeys.has(other.key);
        cb.addEventListener('change', () => {
          if (cb.checked) shareKeys.add(other.key);
          else shareKeys.delete(other.key);
          renderHeaderAndShare();
        });
        h('span', '', lbl).textContent = other.name;
      }
    }
  }

  function syncApplyDisabled(): void {
    if (draft === undefined || draft.status === 'red') {
      applyBtn.disabled = true;
      return;
    }
    if (activeTab === 'wikimedia' && (wikiStatus === 'searching' || wikiStatus === 'downloading')) {
      applyBtn.disabled = true;
      return;
    }
    if (activeTab === 'upload') {
      applyBtn.disabled = !canApplyUpload();
      return;
    }
    applyBtn.disabled = false;
  }

  function selectTab(tab: FlagPickerTab, focusBtn = false): void {
    activeTab = tab;
    for (const [id] of tabDefs) {
      const btn = tabBtns.get(id)!;
      const selected = id === tab;
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focusBtn) btn.focus();
    }
    if (tab === 'catalogue') ensureCatalogueLoaded();
    if (tab === 'wikimedia' && !wikiAutoSearched && wikiStatus === 'idle' && wikiQuery.trim() !== '') {
      wikiAutoSearched = true;
      runWikiSearch(wikiQuery);
      return;
    }
    if (tab === 'stripes' && draft === undefined) {
      void computeStripeDraft();
    }
    renderBody();
  }

  // --- Catalogue ---
  function ensureCatalogueLoaded(): void {
    if (catLoaded || catLoading) return;
    catLoading = true;
    catFailed = false;
    const run = ++catRunId;
    void loadCatalogue()
      .then((items) => {
        if (closed || run !== catRunId) return;
        catItems = items;
        catLoaded = true;
        catLoading = false;
        if (activeTab === 'catalogue') renderBody();
      })
      .catch(() => {
        if (closed || run !== catRunId) return;
        catLoading = false;
        catFailed = true;
        if (activeTab === 'catalogue') renderBody();
      });
  }

  function ensureRegionalCountry(country: string): void {
    if (closed || regionalByCountry.has(country) || regionalLoading.has(country)) return;
    regionalFailed.delete(country);
    regionalLoading.add(country);
    void loadRegionalCatalogue([country])
      .then((result) => {
        regionalLoading.delete(country);
        if (closed) return;
        const outcome: RegionalCatalogueOutcome = Array.isArray(result)
          ? { flags: result as readonly RegionalCatalogueFlag[], failed: [] }
          : (result as RegionalCatalogueOutcome);
        if (outcome.failed.includes(country)) {
          regionalFailed.add(country);
        } else {
          regionalFailed.delete(country);
          regionalByCountry.set(country, outcome.flags.filter((flag) => flag.country === country));
        }
        if (activeTab === 'catalogue' && ((catGroup === 'region' && regionalCountry === country) || catGroup === 'all')) renderBody();
      })
      .catch(() => {
        regionalLoading.delete(country);
        if (closed) return;
        regionalFailed.add(country);
        if (activeTab === 'catalogue' && ((catGroup === 'region' && regionalCountry === country) || catGroup === 'all')) renderBody();
      });
  }

  function renderCatGrid(grid: HTMLElement): void {
    grid.replaceChildren();
    if (catGroup === 'region') {
      if (regionalCountry === undefined) {
        h('p', 'flag-hint', grid).textContent = STRINGS.flagCatRegionPickCountry;
        return;
      }
      if (regionalFailed.has(regionalCountry)) {
        const er = h('div', 'flag-inline-err', grid);
        h('span', '', er).textContent = STRINGS.flagCatRegionsError;
        button(
          er,
          STRINGS.flagWikiRetryBtn,
          () => {
            const retry = regionalCountry;
            if (retry === undefined) return;
            regionalFailed.delete(retry);
            ensureRegionalCountry(retry);
            renderBody();
          },
          'hud-btn sm',
        );
        return;
      }
      if (regionalLoading.has(regionalCountry) || !regionalByCountry.has(regionalCountry)) {
        const box = h('div', 'flag-loading-box', grid);
        h('p', 'flag-loading-text', box).textContent = STRINGS.flagCatRegionsLoading;
        const skel = h('div', 'flag-skel-grid', box);
        for (let i = 0; i < 8; i++) h('div', 'flag-skel-cell', skel);
        return;
      }
    }
    const normQ = normalizeFlagName(catSearch);
    const items =
      catGroup === 'region'
        ? regionalByCountry.get(regionalCountry!) ?? []
        : catGroup === 'all'
          ? [...catItems, ...Array.from(regionalByCountry.values()).flat()]
          : catItems;
    const entries = items
      .filter((item) => catGroup === 'all' || catGroup === 'region' || item.group === catGroup)
      .map((item) => ({ item, displayName: displayCatalogueName(item) }))
      .filter(({ item, displayName }) => matchesCatQuery(item, displayName, normQ))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, currentLanguage()));
    if (entries.length === 0) {
      h('p', 'flag-hint', grid).textContent = STRINGS.flagCatEmpty;
      return;
    }
    const nameCounts = new Map<string, number>();
    for (const { displayName } of entries) {
      const key = normalizeFlagName(displayName);
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    const cardMap = new Map<string, HTMLButtonElement>();
    for (const { item, displayName } of entries) {
      const card = h('button', 'flag-cat-card', grid) as HTMLButtonElement;
      card.type = 'button';
      card.setAttribute('aria-pressed', String(selectedCatId === item.id));
      const img = h('img', '', card) as HTMLImageElement;
      img.setAttribute('src', `data:image/png;base64,${item.png}`);
      img.alt = '';
      h('span', 'flag-cat-name', card).textContent = displayName;
      if (
        item.group === 'region' &&
        typeof item.country === 'string' &&
        (nameCounts.get(normalizeFlagName(displayName)) ?? 0) > 1
      ) {
        h('span', 'flag-cat-country', card).textContent = regionalFlagCountryName(item.country);
      }
      card.addEventListener('click', () => {
        const run = ++catRunId;
        void catalogueFlagCell(item).then((res) => {
          if (closed || run !== catRunId) return;
          if (!res.ok) return;
          const provenance = catalogueFlagProvenance(item);
          selectedCatId = item.id;
          draft = {
            id: item.id,
            label: displayName,
            cell: res.value,
            provenance,
            status: 'ok',
          };
          renderHeaderAndShare();
          // Toggle aria-pressed in place instead of rebuilding the grid (preserves focus).
          for (const [cid, btn] of cardMap) {
            btn.setAttribute('aria-pressed', String(cid === item.id));
          }
          syncApplyDisabled();
        });
      });
      cardMap.set(item.id, card);
      grid.append(card);
    }
  }

  function renderCatalogueTab(): void {
    if (catLoading) {
      const box = h('div', 'flag-loading-box', body);
      h('p', 'flag-loading-text', box).textContent = STRINGS.flagCatLoading;
      const skel = h('div', 'flag-skel-grid', box);
      for (let i = 0; i < 8; i++) h('div', 'flag-skel-cell', skel);
      syncApplyDisabled();
      return;
    }
    if (catFailed) {
      const er = h('div', 'flag-inline-err', body);
      h('span', '', er).textContent = STRINGS.flagErrDecodeTitle;
      button(
        er,
        STRINGS.flagWikiRetryBtn,
        () => {
          catFailed = false;
          ensureCatalogueLoaded();
          renderBody();
        },
        'hud-btn sm',
      );
      syncApplyDisabled();
      return;
    }

    const used: { entry: PreparedFlagEntry; owner: string }[] = [];
    const seenIds = new Set<string>();
    for (const f of options.factions) {
      const entry = options.currentFlags.get(f.key);
      if (entry === undefined || entry.status === 'red' || seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      used.push({ entry, owner: f.name });
    }
    if (used.length > 0) {
      const strip = h('div', 'flag-reused-strip', body);
      h('span', 'flag-reused-label', strip).textContent = STRINGS.flagCatReusedLabel;
      const list = h('div', 'flag-reused-list', strip);
      for (const { entry, owner } of used) {
        const chip = h('button', 'flag-reused-chip', list) as HTMLButtonElement;
        chip.type = 'button';
        const cv = h('canvas', '', chip) as HTMLCanvasElement;
        paintFlagCell(cv, entry.cell);
        chip.append(document.createTextNode(owner));
        chip.addEventListener('click', () => {
          draft = entry;
          selectedCatId = entry.id;
          renderHeaderAndShare();
          syncApplyDisabled();
        });
      }
    }

    const controls = h('div', 'flag-cat-controls', body);
    const search = h('input', 'hud-input', controls) as HTMLInputElement;
    search.type = 'search';
    search.value = catSearch;
    search.placeholder = isRegionGroup(catGroup) ? STRINGS.flagCatRegionSearchPlaceholder : STRINGS.flagCatSearchPlaceholder;
    search.setAttribute('aria-label', STRINGS.flagCatSearchLabel);

    const grp = h('select', 'import-select', controls) as HTMLSelectElement;
    grp.style.width = 'auto';
    grp.setAttribute('aria-label', STRINGS.flagCatGroupLabel);
    const groupOpts: readonly ['all' | 'world' | '1815' | 'region', string][] = [
      ['all', STRINGS.flagCatGroupAll],
      ['world', STRINGS.flagCatGroupWorld],
      ['1815', STRINGS.flagCatGroup1815],
      ['region', STRINGS.flagCatGroupRegions],
    ];
    for (const [val, label] of groupOpts) {
      const o = h('option', '', grp) as HTMLOptionElement;
      o.value = val;
      o.textContent = label;
      if (catGroup === val) o.selected = true;
    }
    if (catGroup === 'region') {
      const countrySel = h('select', 'import-select flag-cat-country-select', controls) as HTMLSelectElement;
      countrySel.style.width = 'auto';
      countrySel.setAttribute('aria-label', STRINGS.flagCatRegionCountryLabel);
      const noneOption = h('option', '', countrySel) as HTMLOptionElement;
      noneOption.value = '';
      noneOption.textContent = STRINGS.flagCatRegionCountryPlaceholder;
      noneOption.disabled = true;
      noneOption.selected = regionalCountry === undefined;
      for (const country of regionalCountries) {
        const option = h('option', '', countrySel) as HTMLOptionElement;
        option.value = country.code;
        option.textContent = country.name;
        if (regionalCountry === country.code) option.selected = true;
      }
      countrySel.addEventListener('change', () => {
        regionalCountry = countrySel.value === '' ? undefined : countrySel.value;
        catSearch = '';
        if (regionalCountry !== undefined) ensureRegionalCountry(regionalCountry);
        renderBody();
      });
    }

    const grid = h('div', 'flag-cat-grid', body);
    search.addEventListener('input', () => {
      catSearch = search.value;
      renderCatGrid(grid);
    });
    grp.addEventListener('change', () => {
      catGroup = grp.value as 'all' | 'world' | '1815' | 'region';
      if (catGroup === 'region' && regionalCountry !== undefined) ensureRegionalCountry(regionalCountry);
      renderBody();
    });

    renderCatGrid(grid);
    syncApplyDisabled();
  }

  // --- Wikimedia ---
  function runWikiSearch(rawQuery: string): void {
    wikiQuery = rawQuery.trim();
    const run = ++wikiRunId;
    wikiStatus = 'searching';
    wikiError = '';
    wikiItems = [];
    wikiSelectedTitle = undefined;
    if (activeTab === 'wikimedia') renderBody();

    void commons
      .search(wikiQuery)
      .then((res) => {
        if (closed || run !== wikiRunId) return;
        if (!res.ok) {
          if ('cancelled' in res) return;
          const kind = res.errors[0]?.kind ?? 'commons-no-response';
          if (kind === 'commons-empty') {
            wikiStatus = 'empty';
            wikiItems = [];
          } else {
            wikiStatus = 'error';
            // A failed search never blames a licence; only an explicit rate limit has its own message.
            wikiError = kind === 'commons-rate-limited' ? STRINGS.flagWikiErrorRate : STRINGS.flagWikiNoResponse;
          }
          if (activeTab === 'wikimedia') renderBody();
          return;
        }
        wikiStatus = 'done';
        wikiItems = res.value;
        if (activeTab === 'wikimedia') renderBody();
      })
      .catch(() => {
        if (closed || run !== wikiRunId) return;
        wikiStatus = 'error';
        wikiError = STRINGS.flagWikiNoResponse;
        if (activeTab === 'wikimedia') renderBody();
      });
  }

  function chooseWikiItem(item: CommonsSearchItem): void {
    const run = ++wikiRunId;
    wikiSelectedTitle = item.title;
    wikiStatus = 'downloading';
    wikiError = '';
    renderBody();

    void commons
      .choose(item)
      .then((res) => {
        if (closed || run !== wikiRunId) return;
        if (!res.ok) {
          if ('cancelled' in res) return;
          const kind = res.errors[0]?.kind ?? 'commons-unusable';
          wikiStatus = 'error';
          wikiError = commonsErrorMessage(kind);
          renderBody();
          return;
        }
        const resolved = res.value;
        draft = {
          id: makeFlagId('commons', resolved.cell.sha256),
          label: resolved.name,
          cell: resolved.cell,
          provenance: resolved.provenance,
          status: 'ok',
        };
        wikiStatus = 'done';
        renderHeaderAndShare();
        renderBody();
      })
      .catch(() => {
        if (closed || run !== wikiRunId) return;
        wikiStatus = 'error';
        wikiError = STRINGS.flagWikiNoResponse;
        renderBody();
      });
  }

  function renderWikimediaTab(): void {
    const form = h('form', 'flag-cat-controls', body) as HTMLFormElement;
    const qIn = h('input', 'hud-input', form) as HTMLInputElement;
    qIn.type = 'search';
    qIn.value = wikiQuery;
    qIn.placeholder = STRINGS.flagWikiPlaceholder;
    qIn.setAttribute('aria-label', STRINGS.flagWikiSearchLabel);
    qIn.addEventListener('input', () => {
      wikiQuery = qIn.value;
    });
    const goBtn = h('button', 'hud-btn primary sm', form) as HTMLButtonElement;
    goBtn.type = 'submit';
    goBtn.textContent = STRINGS.flagWikiSearchBtn;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      runWikiSearch(qIn.value);
    });

    if (wikiStatus === 'searching' || wikiStatus === 'downloading') {
      const box = h('div', 'flag-loading-box', body);
      h('p', 'flag-loading-text', box).textContent =
        wikiStatus === 'downloading' ? STRINGS.flagWikiDownloading : STRINGS.flagWikiSearching;
      const skel = h('div', 'flag-skel-grid', box);
      for (let i = 0; i < 8; i++) h('div', 'flag-skel-cell', skel);
    } else if (wikiStatus === 'error') {
      const er = h('div', 'flag-inline-err', body);
      h('span', '', er).textContent = wikiError || STRINGS.flagWikiNoResponse;
      button(er, STRINGS.flagWikiRetryBtn, () => runWikiSearch(wikiQuery), 'hud-btn sm');
    } else if (wikiStatus === 'empty') {
      h('p', 'flag-hint', body).textContent = STRINGS.flagWikiEmpty;
    } else if (wikiStatus === 'done') {
      h('p', 'flag-hint', body).textContent = fillTemplate(STRINGS.flagWikiCount, { count: wikiItems.length });
      const grid = h('div', 'flag-cat-grid', body);
      for (const item of wikiItems) {
        const card = h('button', 'flag-cat-card', grid) as HTMLButtonElement;
        card.type = 'button';
        card.setAttribute('aria-pressed', String(wikiSelectedTitle === item.title));
        if (item.thumbUrl !== undefined) {
          const img = h('img', '', card) as HTMLImageElement;
          img.referrerPolicy = 'no-referrer';
          img.loading = 'lazy';
          img.alt = '';
          img.setAttribute('src', item.thumbUrl);
        }
        h('span', 'flag-cat-name', card).textContent = item.name;
        card.addEventListener('click', () => chooseWikiItem(item));
      }
    }
    syncApplyDisabled();
  }

  // --- Upload ---
  function canApplyUpload(): boolean {
    if (upCell === undefined || upError !== '') return false;
    if (upOriginChoice === 'own') return ownWorkFlagProvenance(author).ok;
    const res = webFlagProvenance(upUrl, upFreeUse);
    return res.ok;
  }

  function syncUploadDraft(): void {
    upCommonsRedirect = false;
    upCommonsTitle = '';
    if (upCell === undefined || upError !== '') {
      draft = undefined;
      renderHeaderAndShare();
      syncApplyDisabled();
      return;
    }
    if (upOriginChoice === 'own') {
      const prov = ownWorkFlagProvenance(author);
      if (prov.ok) {
        draft = {
          id: makeFlagId('own', upCell.sha256),
          label: STRINGS.flagUploadLabelOwn,
          cell: upCell,
          provenance: prov.value,
          status: 'amber',
          reason: STRINGS.flagUploadReasonOwn,
        };
      } else {
        draft = undefined;
      }
    } else {
      const prov = webFlagProvenance(upUrl, upFreeUse);
      if (prov.ok) {
        draft = {
          id: makeFlagId('web', upCell.sha256),
          label: STRINGS.flagUploadLabelWeb,
          cell: upCell,
          provenance: prov.value,
          status: 'amber',
          reason: STRINGS.flagUploadReasonWeb,
        };
      } else {
        const err = prov.errors[0];
        if (err?.kind === 'own-flag-commons-link') {
          upCommonsRedirect = true;
          upCommonsTitle = err.title ?? '';
        }
        draft = undefined;
      }
    }
    renderHeaderAndShare();
    syncApplyDisabled();
  }

  function renderUploadTab(): void {
    const fbox = h('div', 'flag-file-box', body);
    const meta = h('div', 'flag-file-meta', fbox);
    h('span', 'flag-file-name', meta).textContent = upFileName || STRINGS.flagUploadNoFile;
    h('span', 'flag-file-sub', meta).textContent = upFileSub || STRINGS.flagUploadSubHint;

    const fileIn = h('input', '', fbox) as HTMLInputElement;
    fileIn.type = 'file';
    fileIn.accept = '.svg,.png,.webp,image/svg+xml,image/png,image/webp';
    fileIn.hidden = true;
    fileIn.addEventListener('change', () => {
      const file = fileIn.files?.[0];
      if (file === undefined) return;
      const run = ++upRunId;
      upFileName = file.name;
      upFileSub = formatFileSize(file.size);
      void readFlagSourceFile(file).then((res) => {
        if (closed || run !== upRunId) return;
        if (!res.ok) {
          upCell = undefined;
          const first = res.errors[0];
          const item = importErrorItem(first?.kind ?? 'flag-decode-failed', first as unknown as Record<string, unknown>);
          upError = item.detail || item.title;
          syncUploadDraft();
          if (activeTab === 'upload') renderBody();
          return;
        }
        upCell = res.value.cell;
        upError = '';
        syncUploadDraft();
        if (activeTab === 'upload') renderBody();
      });
    });

    button(
      fbox,
      upFileName === '' ? STRINGS.flagUploadPickBtn : STRINGS.flagUploadChangeBtn,
      () => fileIn.click(),
      'hud-btn sm',
    );

    if (upError !== '') {
      const er = h('div', 'flag-inline-err', body);
      er.textContent = upError;
    }

    if (upCell !== undefined && upError === '') {
      const qField = h('div', 'flag-field', body);
      h('label', '', qField).textContent = STRINGS.flagUploadOriginQuestion;
      const pair = h('div', 'flag-choice-pair', qField);
      const originOpts: readonly ['own' | 'web', string][] = [
        ['own', STRINGS.flagUploadOriginOwn],
        ['web', STRINGS.flagUploadOriginWeb],
      ];
      for (const [choice, label] of originOpts) {
        const b = h('button', 'flag-choice-btn', pair) as HTMLButtonElement;
        b.type = 'button';
        b.setAttribute('aria-pressed', String(upOriginChoice === choice));
        b.textContent = label;
        b.addEventListener('click', () => {
          upOriginChoice = choice;
          syncUploadDraft();
          renderBody();
          const refreshed = Array.from(body.querySelectorAll('.flag-choice-btn')).find(
            (el) => el.textContent === label,
          ) as HTMLElement | undefined;
          refreshed?.focus();
        });
      }

      if (upOriginChoice === 'own') {
        h('div', 'flag-inline-warn', body).textContent = STRINGS.flagUploadOwnNotice;
      } else {
        const fUrl = h('div', 'flag-field', body);
        const lUrl = h('label', '', fUrl) as HTMLLabelElement;
        lUrl.htmlFor = 'flag-up-url';
        lUrl.textContent = STRINGS.flagUploadUrlLabel;
        const iUrl = h('input', 'hud-input', fUrl) as HTMLInputElement;
        iUrl.id = 'flag-up-url';
        iUrl.type = 'url';
        iUrl.value = upUrl;
        iUrl.placeholder = STRINGS.flagUploadUrlPlaceholder;

        const webFeedback = h('div', '', body);
        const renderWebFeedback = (): void => {
          webFeedback.replaceChildren();
          if (upCommonsRedirect) {
            const box = h('div', 'flag-inline-warn', webFeedback);
            h('span', '', box).textContent = STRINGS.flagUploadCommonsRedirect;
            button(
              box,
              STRINGS.flagUploadGoWikiBtn,
              () => {
                const query = upCommonsTitle !== '' ? upCommonsTitle.replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ') : options.faction.name;
                activeTab = 'wikimedia';
                for (const [id] of tabDefs) {
                  tabBtns.get(id)!.setAttribute('aria-selected', String(id === activeTab));
                }
                runWikiSearch(query);
              },
              'hud-btn sm',
            );
            return;
          }
          const chkLbl = h('label', 'flag-check-row', webFeedback);
          const chk = h('input', '', chkLbl) as HTMLInputElement;
          chk.type = 'checkbox';
          chk.checked = upFreeUse;
          chk.addEventListener('change', () => {
            upFreeUse = chk.checked;
            syncUploadDraft();
            renderWebFeedback();
          });
          chkLbl.append(document.createTextNode(STRINGS.flagUploadFreeUseLabel));

          const trimmed = upUrl.trim();
          if (trimmed !== '') {
            const res = webFlagProvenance(trimmed, upFreeUse);
            if (!res.ok) {
              const err = res.errors[0];
              if (err?.kind === 'own-flag-invalid-url') {
                h('div', 'flag-inline-err', webFeedback).textContent = STRINGS.flagUploadInvalidUrl;
              } else if (err?.kind === 'own-flag-not-free') {
                h('div', 'flag-inline-warn', webFeedback).textContent = STRINGS.flagUploadNotFree;
              }
            } else {
              h('div', 'flag-inline-warn', webFeedback).textContent = STRINGS.flagUploadWebNotice;
            }
          } else {
            h('div', 'flag-inline-warn', webFeedback).textContent = STRINGS.flagUploadWebNotice;
          }
        };

        iUrl.addEventListener('input', () => {
          upUrl = iUrl.value;
          syncUploadDraft();
          renderWebFeedback();
        });
        renderWebFeedback();
      }
    }
    syncApplyDisabled();
  }

  // --- Stripes ---
  async function computeStripeDraft(): Promise<void> {
    const run = ++stripeRunId;
    const spec = stripeSpecFor(stripePattern, stripeColors);
    const res = await stripeFlag(spec);
    if (closed || run !== stripeRunId) return;
    if (!res.ok) return;
    const prov = ownWorkFlagProvenance(author);
    if (!prov.ok) return;
    draft = {
      id: makeFlagId('stripe', res.value.sha256),
      label: STRINGS.flagStripeLabel,
      cell: res.value,
      provenance: prov.value,
      status: 'amber',
      reason: STRINGS.flagStripeReason,
    };
    renderHeaderAndShare();
    syncApplyDisabled();
  }

  function renderStripesTab(): void {
    const patBox = h('div', 'flag-field', body);
    h('label', '', patBox).textContent = STRINGS.flagStripeDesignLabel;
    const pats = h('div', 'stripe-patterns', patBox);
    const patDefs: readonly [StripePatternId, string][] = [
      ['h2', STRINGS.flagStripeH2],
      ['h3', STRINGS.flagStripeH3],
      ['v2', STRINGS.flagStripeV2],
      ['v3', STRINGS.flagStripeV3],
      ['cross', STRINGS.flagStripeCross],
    ];
    for (const [id, label] of patDefs) {
      const b = h('button', 'stripe-pat-btn', pats) as HTMLButtonElement;
      b.type = 'button';
      b.setAttribute('aria-pressed', String(stripePattern === id));
      b.textContent = label;
      b.addEventListener('click', () => {
        stripePattern = id;
        void computeStripeDraft();
        renderBody();
        const refreshed = Array.from(body.querySelectorAll('.stripe-pat-btn')).find(
          (el) => el.textContent === label,
        ) as HTMLElement | undefined;
        refreshed?.focus();
      });
    }

    const colCount = stripePattern === 'h3' || stripePattern === 'v3' ? 3 : 2;
    const colsRow = h('div', 'stripe-colors-row', body);
    for (let i = 0; i < colCount; i++) {
      const box = h('label', 'stripe-color-box', colsRow);
      const inp = h('input', '', box) as HTMLInputElement;
      inp.type = 'color';
      inp.value = stripeColors[i]!;
      inp.addEventListener('input', () => {
        stripeColors[i] = inp.value.toLowerCase();
        void computeStripeDraft();
      });
      box.append(document.createTextNode(fillTemplate(STRINGS.flagStripeColorLabel, { count: i + 1 })));
    }

    h('div', 'flag-inline-warn', body).textContent = STRINGS.flagStripeNotice;
    syncApplyDisabled();
  }

  function renderBody(): void {
    body.replaceChildren();
    if (activeTab === 'catalogue') renderCatalogueTab();
    else if (activeTab === 'wikimedia') renderWikimediaTab();
    else if (activeTab === 'upload') renderUploadTab();
    else renderStripesTab();
  }

  renderHeaderAndShare();
  selectTab(activeTab);
  // Keep initial focus inside the modal for keyboard users.
  (activeTab === 'catalogue' ? closeBtn : cancelBtn).focus();

  return { close };
}
