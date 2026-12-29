// Step 2 of the browser map importer wizard (spec 052 FR-959, FR-960):
// 2-D map preview always visible, 3-tab right rail (Territorios / Facciones / Mares), windowed territory list
// (fluid at 1,000+ territories), bulk faction assignment, faction colours & auto-assign, sea seeds matching
// sea-zones.html, and live prepareErrors warnings before conversion.
import { namesIn } from '@mbrg/shared';
import { windowOf } from '../core/board-window';
import { autoAssignFlags } from '../core/flag-auto';
import { loadFlagCatalogue, loadRegionalFlagCountries, regionalFlagCountries, type CatalogueFlag, type RegionalCatalogueFlag, type RegionalCatalogueOutcome } from './flag-catalogue';
import { encodeCuration, type ImportState } from '../core/import-curation';
import type { PreparedMap, PreparedTerritory } from '../core/import-messages';
import {
  addFaction,
  addSea,
  assignFactions,
  autoAssignColors,
  prepareErrors,
  removeFaction,
  removeSea,
  renameFaction,
  setFactionColor,
  setTerritoryName,
  updateSea,
} from '../core/import-prepare';
import {
  canvasToLonLat,
  curationDownloadName,
  factionTerritoryCounts,
  filterTerritories,
  hitTestLandTerritory,
  isPointOnLand,
  lonLatToCanvas,
  prepareWarningText,
  previewFrame,
  resolveEditedName,
  territoryDisplayName,
  territoryFactionKey,
} from '../core/import-prepare-view';
import { STRINGS, currentLanguage, fillTemplate } from '../core/strings';
import type { CommonsFlags } from './commons-flags';
import { catalogueFlagCell, catalogueFlagProvenance } from './flag-source';
import {
  createFlagFrame,
  displayCatalogueName,
  isFlagEntryValid,
  openFlagModal,
  removeInvalidFlags,
  type FlagModalHandle,
  type PreparedFlagEntry,
} from './import-flags';
import { button, h } from './play-dom';

export interface ImportPrepareDeps {
  readonly prepared: PreparedMap;
  readonly initialState: ImportState;
  readonly initialFlags?: ReadonlyMap<string, PreparedFlagEntry>;
  readonly authorName?: string;
  readonly commons?: CommonsFlags;
  readonly catalogueLoader?: () => Promise<readonly CatalogueFlag[]>;
  readonly regionalCatalogueLoader?: (countries: readonly string[]) => Promise<RegionalCatalogueOutcome | readonly RegionalCatalogueFlag[]>;
  readonly onBack: (state: ImportState, flags?: ReadonlyMap<string, PreparedFlagEntry>) => void;
  readonly onConvert: (state: ImportState, flags?: ReadonlyMap<string, PreparedFlagEntry>) => void;
}

const CANVAS_W = 512;
const CANVAS_H = 464;
const ROW_H = 40;
const FALLBACK_COLOR = '#7a7265';

type RailTab = 'territories' | 'factions' | 'seas';

/** Returns the same action as its own "back to options" button, edits included. */
export function mountImportPrepare(parent: HTMLElement, deps: ImportPrepareDeps): () => void {
  let state = deps.initialState;
  let flags = new Map<string, PreparedFlagEntry>(deps.initialFlags ?? []);
  let activeTab: RailTab = 'territories';
  let searchQuery = '';
  let facSearchQuery = '';
  let facFilter: 'all' | 'flagged' | 'notices' = 'all';
  let activeModal: FlagModalHandle | undefined;
  let disposed = false;
  let autoAdded = new Map<string, string>();
  let autoStatusText = '';
  const selectedKeys = new Set<string>();
  let selectedSea = state.seas.length > 0 ? 0 : -1;
  let addingSea = false;
  let seaMessage = '';
  let seaBad = false;
  let hoveredText: string = STRINGS.prepHoverHint;
  const loadCatalogue = deps.catalogueLoader ?? loadFlagCatalogue;
  const loadRegionalCatalogue = deps.regionalCatalogueLoader ?? loadRegionalFlagCountries;
  const authorName = deps.authorName ?? '';

  const frame = previewFrame(deps.prepared.extent, CANVAS_W, CANVAS_H);

  const panel = h('main', 'import-panel', parent);
  const layout = h('div', 'prep-layout', panel);

  // --- Left: 2-D preview stage (always visible) ---
  const stage = h('section', 'prep-stage', layout);
  const stageBar = h('div', 'prep-stage-bar', stage);
  const mapTitle = h('span', 'prep-map-title', stageBar);
  const stageStats = h('span', 'prep-map-stats hud-num', stageBar);

  const mapWrap = h('div', 'prep-map-wrap', stage);
  const canvas = h('canvas', '', mapWrap) as HTMLCanvasElement;
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;

  const mapFoot = h('div', 'prep-map-foot', stage);
  const hoverInfo = h('span', '', mapFoot);
  hoverInfo.textContent = hoveredText;

  // --- Right: 3-tab rail ---
  const rail = h('aside', 'prep-rail', layout);
  const railInner = h('div', 'prep-rail-inner', rail);
  const tabBar = h('div', 'prep-tabs', railInner);
  tabBar.setAttribute('role', 'tablist');

  const tabOrder: RailTab[] = ['territories', 'factions', 'seas'];
  const tabButtons = new Map<RailTab, HTMLButtonElement>();
  const panes = new Map<RailTab, HTMLElement>();

  const selectTab = (tab: RailTab, focusBtn = false): void => {
    activeTab = tab;
    if (tab !== 'seas') addingSea = false;
    for (const id of tabOrder) {
      const btn = tabButtons.get(id)!;
      const selected = id === tab;
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      panes.get(id)!.hidden = !selected;
      if (selected && focusBtn) btn.focus();
    }
    syncMapMode();
    if (tab === 'territories') renderTerritoryWindow();
    if (tab === 'factions') renderFactions();
    if (tab === 'seas') renderSeas();
  };

  for (const id of tabOrder) {
    const btn = h('button', 'prep-tab', tabBar) as HTMLButtonElement;
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(id === activeTab));
    btn.tabIndex = id === activeTab ? 0 : -1;
    btn.addEventListener('click', () => selectTab(id));
    btn.addEventListener('keydown', (e) => {
      const idx = tabOrder.indexOf(id);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectTab(tabOrder[(idx + 1) % tabOrder.length]!, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectTab(tabOrder[(idx + tabOrder.length - 1) % tabOrder.length]!, true);
      }
    });
    tabButtons.set(id, btn);
  }

  // --- Pane 1: Territories (windowed list + search + bulk assign) ---
  const terrPane = h('div', 'prep-pane', railInner);
  terrPane.setAttribute('role', 'tabpanel');
  panes.set('territories', terrPane);

  const searchRow = h('div', 'prep-search-row', terrPane);
  const searchInput = h('input', 'hud-input', searchRow) as HTMLInputElement;
  searchInput.type = 'search';
  searchInput.placeholder = STRINGS.prepSearchPlaceholder;
  searchInput.setAttribute('aria-label', STRINGS.prepSearchPlaceholder);

  const bulkBar = h('div', 'prep-bulk', terrPane);
  bulkBar.hidden = true;
  const bulkTop = h('div', 'prep-bulk-top', bulkBar);
  const bulkCount = h('span', 'prep-bulk-count hud-num', bulkTop);
  button(
    bulkTop,
    STRINGS.prepBulkClear,
    () => {
      selectedKeys.clear();
      syncAll();
    },
    'prep-link-clear',
  );
  const bulkControls = h('div', 'prep-bulk-controls', bulkBar);
  const bulkSelect = h('select', 'import-select', bulkControls) as HTMLSelectElement;
  bulkSelect.setAttribute('aria-label', STRINGS.prepBulkTargetLabel);
  button(
    bulkControls,
    STRINGS.prepBulkApply,
    () => {
      const targetKey = bulkSelect.value;
      if (targetKey === '' || selectedKeys.size === 0) return;
      const chosen = deps.prepared.territories.filter((t) => t.type === 'land' && selectedKeys.has(t.key));
      state = assignFactions(state, chosen, targetKey);
      selectedKeys.clear();
      syncAll();
    },
    'hud-btn primary sm',
  );

  // Windowed scroll container for 1,000+ territories.
  const terrScroll = h('div', 'prep-list prep-window-scroll', terrPane);
  const terrSpacer = h('div', 'prep-window-spacer', terrScroll);
  const terrViewport = h('div', 'prep-window-rows', terrSpacer);

  let filteredTerrs: PreparedTerritory[] = [];

  const renderTerritoryWindow = (): void => {
    const vpHeight = terrScroll.clientHeight || 360;
    const win = windowOf(filteredTerrs.length, terrScroll.scrollTop, vpHeight, ROW_H);
    terrSpacer.style.height = `${win.height}px`;
    terrViewport.style.transform = `translateY(${win.top}px)`;
    terrViewport.replaceChildren();

    const facByKey = new Map(state.factions.map((f) => [f.key, f]));
    for (let i = win.first; i < win.last; i++) {
      const t = filteredTerrs[i]!;
      const isSea = t.type === 'sea';
      const isSel = !isSea && selectedKeys.has(t.key);
      const row = h('div', `prep-t-row${isSel ? ' is-sel' : ''}${isSea ? ' is-sea' : ''}`, terrViewport);
      row.style.height = `${ROW_H}px`;

      const cb = h('input', '', row) as HTMLInputElement;
      cb.type = 'checkbox';
      cb.disabled = isSea;
      cb.checked = isSel;
      cb.setAttribute('aria-label', territoryDisplayName(state, t));
      cb.addEventListener('change', () => {
        if (cb.checked) selectedKeys.add(t.key);
        else selectedKeys.delete(t.key);
        syncBulkBar();
        paintMap();
        row.classList.toggle('is-sel', cb.checked);
      });

      const fk = territoryFactionKey(state, t);
      const fac = fk !== undefined ? facByKey.get(fk) : undefined;
      const sw = h('span', 'prep-swatch', row);
      sw.style.background = isSea ? '#3b697c' : (fac?.color ?? FALLBACK_COLOR);

      const nameIn = h('input', 'prep-inline-in', row) as HTMLInputElement;
      nameIn.type = 'text';
      nameIn.value = territoryDisplayName(state, t);
      nameIn.setAttribute('aria-label', STRINGS.prepTerritoryNameLabel);
      nameIn.addEventListener('change', () => {
        const currentBase = state.territoryNames[t.key] ?? t.name ?? t.key;
        const currentEn = state.territoryNamesEn?.[t.key];
        const edited = resolveEditedName({ name: currentBase, ...(currentEn === undefined ? {} : { nameEn: currentEn }) }, nameIn.value, currentLanguage());
        if (edited === undefined) return;
        state = setTerritoryName(state, t.key, edited.name === '' ? undefined : edited.name, edited.name !== '');
        syncWarnings();
      });

      if (isSea) {
        h('span', 'prep-sea-tag', row).textContent = STRINGS.prepSeaTag;
      } else {
        h('span', 'prep-t-fac', row).textContent = fac === undefined ? STRINGS.hudUnknown : namesIn(fac, currentLanguage()).name;
      }
    }
  };

  terrScroll.addEventListener('scroll', renderTerritoryWindow, { passive: true });
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    filteredTerrs = filterTerritories(state, deps.prepared, searchQuery);
    terrScroll.scrollTop = 0;
    renderTerritoryWindow();
  });

  // --- Pane 2: Factions ---
  const facPane = h('div', 'prep-pane', railInner);
  facPane.setAttribute('role', 'tabpanel');
  facPane.hidden = true;
  panes.set('factions', facPane);

  const facTools = h('div', 'prep-fac-tools', facPane);
  button(
    facTools,
    STRINGS.prepFactionAutoColors,
    () => {
      state = autoAssignColors(state);
      syncAll();
    },
    'hud-btn sm',
  );
  button(
    facTools,
    STRINGS.prepFactionAdd,
    () => {
      const nextNum = state.factions.length + 1;
      const created = addFaction(state, fillTemplate(STRINGS.prepFactionNewName, { count: nextNum }));
      state = autoAssignColors(created.state);
      syncAll();
    },
    'hud-btn sm',
  );
  const autoFlagsBtn = button(
    facPane,
    STRINGS.prepFlagAutoBtn,
    () => {
      void runAutoAssign();
    },
    'hud-btn sm prep-auto-btn',
  );
  const autoBar = h('div', 'prep-auto-bar', facPane);
  autoBar.hidden = true;
  const autoBarText = h('span', '', autoBar);
  const autoUndoBtn = button(
    autoBar,
    STRINGS.prepFlagAutoUndo,
    () => {
      if (autoAdded.size === 0) return;
      for (const [fk, flagId] of autoAdded) {
        // Only remove flags still matching what auto-assign placed; never revert manual edits.
        if (flags.get(fk)?.id === flagId) flags.delete(fk);
      }
      autoAdded = new Map();
      autoStatusText = '';
      autoBar.hidden = true;
      autoBar.classList.remove('is-err');
      syncAll();
    },
    'prep-link-btn is-ok',
  );

  const facSearchRow = h('div', 'prep-search-row', facPane);
  const facSearchInput = h('input', 'hud-input', facSearchRow) as HTMLInputElement;
  facSearchInput.type = 'search';
  facSearchInput.placeholder = STRINGS.prepSearchPlaceholder;
  facSearchInput.setAttribute('aria-label', STRINGS.prepSearchPlaceholder);
  facSearchInput.addEventListener('input', () => {
    facSearchQuery = facSearchInput.value;
    renderFactions();
  });

  const facSummary = h('div', 'prep-flag-summary', facPane);
  const facList = h('div', 'prep-list', facPane);

  const flagUsageCount = (flagId: string): number => {
    let total = 0;
    for (const f of state.factions) {
      if (flags.get(f.key)?.id === flagId) total++;
    }
    return total;
  };

  const runAutoAssign = async (): Promise<void> => {
    autoFlagsBtn.disabled = true;
    try {
      let catalogue: readonly CatalogueFlag[];
      try {
        const [world, loadedRegional] = await Promise.all([
          loadCatalogue(),
          loadRegionalCatalogue(regionalFlagCountries().map((country) => country.code)),
        ]);
        const regional = Array.isArray(loadedRegional)
          ? (loadedRegional as readonly RegionalCatalogueFlag[])
          : (loadedRegional as RegionalCatalogueOutcome).flags;
        catalogue = [...world, ...regional];
      } catch {
        if (disposed) return;
        autoAdded = new Map();
        autoStatusText = STRINGS.prepFlagAutoLoadError;
        autoBarText.textContent = autoStatusText;
        autoUndoBtn.hidden = true;
        autoBar.classList.add('is-err');
        autoBar.hidden = false;
        return;
      }
      if (disposed) return;
      const input = state.factions.map((f) => ({
        id: f.key,
        name: f.name,
        ...(f.shortName === undefined ? {} : { alias: f.shortName }),
        hasFlag: flags.has(f.key),
      }));
      const matches = autoAssignFlags(input, catalogue);
      if (matches.length === 0) {
        autoAdded = new Map();
        autoStatusText = STRINGS.prepFlagAutoNone;
        autoBarText.textContent = autoStatusText;
        autoUndoBtn.hidden = true;
        autoBar.classList.remove('is-err');
        autoBar.hidden = false;
        return;
      }
      const catById = new Map(catalogue.map((c) => [c.id, c]));
      const newlyAdded = new Map<string, string>();
      for (const match of matches) {
        if (disposed) return;
        if (flags.has(match.factionId)) continue;
        if (!state.factions.some((f) => f.key === match.factionId)) continue;
        const item = catById.get(match.flagId);
        if (item === undefined) continue;
        const cellRes = await catalogueFlagCell(item);
        if (disposed) return;
        if (!cellRes.ok) continue;
        // Re-check after await in case the faction was removed or flagged manually.
        if (flags.has(match.factionId)) continue;
        if (!state.factions.some((f) => f.key === match.factionId)) continue;
        flags.set(match.factionId, {
          id: item.id,
          label: displayCatalogueName(item),
          cell: cellRes.value,
          provenance: catalogueFlagProvenance(item),
          status: 'ok',
        });
        newlyAdded.set(match.factionId, item.id);
      }
      if (disposed) return;
      if (newlyAdded.size === 0) {
        autoAdded = new Map();
        autoStatusText = STRINGS.prepFlagAutoNone;
        autoUndoBtn.hidden = true;
      } else {
        autoAdded = newlyAdded;
        autoStatusText =
          newlyAdded.size === 1
            ? STRINGS.prepFlagAutoAddedOne
            : fillTemplate(STRINGS.prepFlagAutoAddedMany, { count: newlyAdded.size });
        autoUndoBtn.hidden = false;
      }
      autoBar.classList.remove('is-err');
      autoBarText.textContent = autoStatusText;
      autoBar.hidden = false;
      syncAll();
    } finally {
      if (!disposed) autoFlagsBtn.disabled = false;
    }
  };

  const openPickerFor = (facKey: string): void => {
    const target = state.factions.find((f) => f.key === facKey);
    if (target === undefined) return;
    activeModal?.close();
    const lang = currentLanguage();
    const modalFactions = state.factions.map((f) => ({
      key: f.key,
      name: namesIn(f, lang).name,
      color: f.color ?? FALLBACK_COLOR,
    }));
    const current = modalFactions.find((f) => f.key === facKey)!;
    activeModal = openFlagModal({
      parent: panel,
      faction: current,
      factions: modalFactions,
      currentFlags: flags,
      authorName,
      commons: deps.commons,
      catalogueLoader: deps.catalogueLoader,
      regionalCatalogueLoader: deps.regionalCatalogueLoader,
      onApply: (entry, targetKeys) => {
        for (const k of targetKeys) {
          flags.set(k, entry);
          autoAdded.delete(k);
        }
        if (autoAdded.size === 0) autoBar.hidden = true;
        syncAll();
      },
      onRemove: () => {
        flags.delete(facKey);
        autoAdded.delete(facKey);
        if (autoAdded.size === 0) autoBar.hidden = true;
        syncAll();
      },
      onClose: () => {
        activeModal = undefined;
      },
    });
  };

  const renderFactions = (): void => {
    let flaggedCount = 0;
    let noticesCount = 0;
    for (const f of state.factions) {
      const entry = flags.get(f.key);
      if (entry === undefined) continue;
      flaggedCount++;
      if (entry.status === 'red' || entry.status === 'amber') noticesCount++;
    }

    facSummary.replaceChildren();
    if (flaggedCount === 0) {
      facFilter = 'all';
      h('span', '', facSummary).textContent = STRINGS.prepFlagSummaryNone;
    } else {
      const txt = h('span', 'hud-num', facSummary);
      txt.textContent = fillTemplate(STRINGS.prepFlagSummaryCount, {
        count: flaggedCount,
        total: state.factions.length,
      });
      const pills = h('div', 'prep-filter-pills', facSummary);
      const pillOpts: readonly ['all' | 'flagged' | 'notices', string][] =
        noticesCount > 0
          ? [
              ['all', STRINGS.prepFlagFilterAll],
              ['flagged', STRINGS.prepFlagFilterFlagged],
              ['notices', fillTemplate(STRINGS.prepFlagFilterNotices, { count: noticesCount })],
            ]
          : [
              ['all', STRINGS.prepFlagFilterAll],
              ['flagged', STRINGS.prepFlagFilterFlagged],
            ];
      if (noticesCount === 0 && facFilter === 'notices') facFilter = 'all';
      for (const [id, label] of pillOpts) {
        const b = h('button', 'prep-filter-pill', pills) as HTMLButtonElement;
        b.type = 'button';
        b.setAttribute('aria-pressed', String(facFilter === id));
        b.textContent = label;
        b.addEventListener('click', () => {
          facFilter = id;
          renderFactions();
        });
      }
    }

    const q = facSearchQuery.trim().toLowerCase();
    const lang = currentLanguage();
    const visible = state.factions.filter((f) => {
      if (q !== '' && !f.name.toLowerCase().includes(q) && !(f.nameEn?.toLowerCase().includes(q) ?? false)) return false;
      const entry = flags.get(f.key);
      if (facFilter === 'flagged') return entry !== undefined;
      if (facFilter === 'notices') return entry !== undefined && (entry.status === 'red' || entry.status === 'amber');
      return true;
    });

    facList.replaceChildren();
    if (visible.length === 0) {
      h('p', 'flag-hint', facList).textContent = STRINGS.prepFlagEmptySearch;
      return;
    }

    const counts = factionTerritoryCounts(state, deps.prepared);
    for (const fac of visible) {
      const entry = flags.get(fac.key);
      const sharedCount = entry === undefined ? 0 : flagUsageCount(entry.id);
      const item = h('div', 'prep-f-item', facList);
      const row = h('div', 'prep-f-row', item);

      const colIn = h('input', 'prep-f-color', row) as HTMLInputElement;
      colIn.type = 'color';
      colIn.value = fac.color ?? FALLBACK_COLOR;
      colIn.setAttribute('aria-label', STRINGS.prepFactionColorLabel);

      const flagBtn = h('button', 'prep-flag-btn', row) as HTMLButtonElement;
      flagBtn.type = 'button';
      const facLabel = namesIn(fac, lang).name;
      flagBtn.setAttribute(
        'aria-label',
        entry === undefined
          ? fillTemplate(STRINGS.prepFlagSetLabel, { name: facLabel })
          : fillTemplate(STRINGS.prepFlagChangeLabel, { name: facLabel }),
      );
      const flagFrame = entry !== undefined ? createFlagFrame(entry.cell, fac.color ?? FALLBACK_COLOR, false) : undefined;
      if (flagFrame !== undefined) {
        flagBtn.append(flagFrame);
      } else {
        h('span', 'flag-empty-slot', flagBtn).textContent = '+';
      }
      flagBtn.addEventListener('click', () => openPickerFor(fac.key));

      // Update only this row's flag border while dragging the colour picker (never rebuild the list).
      colIn.addEventListener('input', () => {
        const nextColor = colIn.value.toLowerCase();
        state = setFactionColor(state, fac.key, nextColor);
        if (flagFrame !== undefined) flagFrame.style.borderColor = nextColor;
        paintMap();
        syncWarnings();
      });

      const nameIn = h('input', 'prep-inline-in', row) as HTMLInputElement;
      nameIn.type = 'text';
      nameIn.value = namesIn(fac, lang).name;
      nameIn.setAttribute('aria-label', STRINGS.prepFactionNameLabel);
      nameIn.addEventListener('change', () => {
        const current = state.factions.find((f) => f.key === fac.key);
        if (current === undefined) return;
        const edited = resolveEditedName(current, nameIn.value, currentLanguage());
        if (edited === undefined) return;
        state = renameFaction(state, fac.key, edited.name, true);
        syncBulkBar();
        syncWarnings();
      });

      const n = counts.get(fac.key) ?? 0;
      const countEl = h('span', 'prep-f-count hud-num', row);
      countEl.textContent = n === 1 ? STRINGS.prepFactionCountOne : fillTemplate(STRINGS.prepFactionCount, { count: n });

      if (n === 0) {
        button(
          row,
          STRINGS.prepFactionDelete,
          () => {
            flags.delete(fac.key);
            autoAdded.delete(fac.key);
            state = removeFaction(state, fac.key);
            syncAll();
          },
          'hud-btn danger sm',
        );
      }

      const invalidEntry = entry !== undefined && !isFlagEntryValid(entry);
      if (entry !== undefined && (invalidEntry || entry.status === 'amber' || sharedCount > 1)) {
        const meta = h('div', 'prep-f-meta', item);
        const badges = h('div', 'prep-f-badges', meta);
        if (invalidEntry) {
          h('span', 'flag-badge is-red', badges).textContent = STRINGS.prepFlagBadgeInvalid;
        } else if (entry.status === 'amber') {
          h('span', 'flag-badge is-amber', badges).textContent = STRINGS.prepFlagBadgeReview;
        }
        if (sharedCount > 1) {
          h('span', 'flag-badge is-shared hud-num', badges).textContent = fillTemplate(STRINGS.prepFlagBadgeShared, {
            count: sharedCount,
          });
        }
        const actions = h('div', 'prep-f-meta-actions', meta);
        button(actions, STRINGS.prepFlagChangeBtn, () => openPickerFor(fac.key), 'prep-link-btn');
        button(
          actions,
          STRINGS.prepFlagRemoveShortBtn,
          () => {
            flags.delete(fac.key);
            autoAdded.delete(fac.key);
            if (autoAdded.size === 0) autoBar.hidden = true;
            syncAll();
          },
          'prep-link-btn is-danger',
        );
      }
    }
  };

  // --- Pane 3: Seas (matching sea-zones.html) ---
  const seaPane = h('div', 'prep-pane', railInner);
  seaPane.setAttribute('role', 'tabpanel');
  seaPane.hidden = true;
  panes.set('seas', seaPane);

  h('p', 'import-field-hint', seaPane).textContent = STRINGS.prepSeaHint;
  const seaList = h('div', 'prep-list', seaPane);
  const seaMsgEl = h('p', 'prep-sea-msg', seaPane);
  const seaBtns = h('div', 'prep-sea-two', seaPane);
  const seaAddBtn = button(seaBtns, STRINGS.prepSeaAdd, () => {
    addingSea = !addingSea;
    seaMessage = '';
    seaBad = false;
    syncMapMode();
    renderSeas();
  });
  const seaDelBtn = button(seaBtns, STRINGS.prepSeaRemove, () => {
    if (selectedSea < 0 || selectedSea >= state.seas.length) return;
    state = removeSea(state, selectedSea);
    selectedSea = Math.min(selectedSea, state.seas.length - 1);
    seaMessage = '';
    seaBad = false;
    syncAll();
  });

  const renderSeas = (): void => {
    seaList.replaceChildren();
    state.seas.forEach((sea, idx) => {
      const row = h('div', `prep-sea-row${idx === selectedSea ? ' is-sel' : ''}`, seaList);
      const numBtn = button(
        row,
        String(idx + 1),
        () => {
          selectedSea = idx;
          seaMessage = '';
          seaBad = false;
          renderPins();
          renderSeas();
        },
        'prep-sea-num hud-num',
      );
      const seaLabel = namesIn(sea, currentLanguage()).name;
      numBtn.setAttribute('aria-label', seaLabel);

      const nameIn = h('input', 'prep-inline-in', row) as HTMLInputElement;
      nameIn.type = 'text';
      nameIn.value = seaLabel;
      nameIn.setAttribute('aria-label', STRINGS.prepSeaNameLabel);
      nameIn.addEventListener('focus', () => {
        selectedSea = idx;
        renderPins();
      });
      nameIn.addEventListener('change', () => {
        const current = state.seas[idx];
        if (current === undefined) return;
        const edited = resolveEditedName(current, nameIn.value, currentLanguage());
        if (edited === undefined) return;
        if (edited.name === '') {
          nameIn.value = namesIn(current, currentLanguage()).name;
          return;
        }
        state = updateSea(state, idx, { name: edited.name }, true);
        renderPins();
        syncWarnings();
      });
    });

    seaAddBtn.textContent = addingSea ? STRINGS.prepSeaCancel : STRINGS.prepSeaAdd;
    seaDelBtn.disabled = selectedSea < 0 || state.seas.length === 0;
    seaMsgEl.className = seaBad ? 'prep-sea-msg is-bad' : 'prep-sea-msg';
    seaMsgEl.textContent = seaMessage || (addingSea ? STRINGS.prepSeaAddHint : STRINGS.prepSeaDragHint);
  };

  // --- Warnings + FR-981 Flag Banners + Footer ---
  const warnBox = h('div', 'prep-warn-box', panel);
  warnBox.setAttribute('role', 'alert');
  warnBox.hidden = true;

  // FR-981.1: Red error banner (strictly separate from amber).
  const redBanner = h('div', 'prep-flag-err-box', panel);
  redBanner.setAttribute('role', 'alert');
  redBanner.hidden = true;
  const redHead = h('div', 'prep-flag-err-head', redBanner);
  const redTitle = h('h2', 'prep-flag-err-title', redHead);
  button(
    redHead,
    STRINGS.prepFlagDropInvalidBtn,
    () => {
      flags = removeInvalidFlags(flags);
      for (const fk of [...autoAdded.keys()]) {
        if (!flags.has(fk)) autoAdded.delete(fk);
      }
      if (autoAdded.size === 0) autoBar.hidden = true;
      syncAll();
    },
    'hud-btn danger sm',
  );
  const redList = h('ul', 'prep-flag-err-list', redBanner);

  // FR-981.2: Amber manual-review banner (strictly separate from red).
  const amberBanner = h('div', 'prep-flag-warn-box', panel);
  amberBanner.setAttribute('role', 'status');
  amberBanner.hidden = true;
  const amberTitle = h('h2', 'prep-flag-warn-title', amberBanner);
  h('p', 'prep-flag-warn-text', amberBanner).textContent = STRINGS.prepFlagAmberBannerText;
  const amberList = h('ul', 'prep-flag-warn-list', amberBanner);

  const footer = h('div', 'prep-footer', panel);
  const statusEl = h('span', 'prep-status', footer);
  const footerActions = h('div', 'prep-footer-actions', footer);
  const goBack = (): void => {
    disposed = true;
    activeModal?.close();
    deps.onBack(state, flags);
  };
  button(footerActions, STRINGS.prepBackOptions, goBack);
  button(footerActions, STRINGS.prepExportDraft, () => {
    const bytes = encodeCuration(state);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.download = curationDownloadName(state.mapName);
    a.click();
    URL.revokeObjectURL(url);
  });
  const convertBtn = button(
    footerActions,
    STRINGS.prepConvertBtn,
    () => {
      disposed = true;
      activeModal?.close();
      deps.onConvert(state, flags);
    },
    'hud-btn primary',
  );

  // --- 2-D Map painting & pins ---
  const paintMap = (): void => {
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.fillStyle = '#24414d';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    const drawRings = (rings: readonly Float32Array[], fill: string, stroke: string): void => {
      if (rings.length === 0) return;
      ctx.beginPath();
      for (const ring of rings) {
        if (ring.length < 6) continue;
        const p0 = lonLatToCanvas(frame, ring[0]!, ring[1]!);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 2; i < ring.length; i += 2) {
          const p = lonLatToCanvas(frame, ring[i]!, ring[i + 1]!);
          ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
      }
      ctx.fillStyle = fill;
      ctx.fill('evenodd');
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    // Unselected/background land
    drawRings(deps.prepared.other, '#2f2922', '#1d1814');

    const facColor = new Map(state.factions.map((f) => [f.key, f.color ?? FALLBACK_COLOR]));
    for (const t of deps.prepared.territories) {
      if (t.type === 'sea') {
        drawRings(t.rings, '#2c5363', '#1c3641');
        continue;
      }
      const fk = territoryFactionKey(state, t);
      const base = (fk !== undefined ? facColor.get(fk) : undefined) ?? FALLBACK_COLOR;
      const isSel = selectedKeys.has(t.key);
      drawRings(t.rings, base, isSel ? '#f4ebd6' : '#1b1510');
      if (isSel) {
        drawRings(t.rings, 'rgba(244, 235, 214, 0.24)', '#d4ae5e');
      }
    }
  };

  const renderPins = (): void => {
    mapWrap.querySelectorAll('.prep-pt').forEach((el) => el.remove());
    state.seas.forEach((sea, idx) => {
      const btn = h('button', `prep-pt${idx === selectedSea ? ' is-sel' : ''}`, mapWrap) as HTMLButtonElement;
      btn.type = 'button';
      const seaTitle = namesIn(sea, currentLanguage()).name;
      btn.title = seaTitle;
      btn.setAttribute('aria-label', seaTitle);
      h('i', '', btn).textContent = String(idx + 1);

      const place = (lon: number, lat: number): void => {
        const pt = lonLatToCanvas(frame, lon, lat);
        btn.style.left = `${(pt.x / CANVAS_W) * 100}%`;
        btn.style.top = `${(pt.y / CANVAS_H) * 100}%`;
      };
      place(sea.lon, sea.lat);

      btn.onpointerdown = (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        let moved: { lon: number; lat: number } | undefined;
        btn.onpointermove = (m) => {
          const r = canvas.getBoundingClientRect();
          const cx = Math.max(0, Math.min(CANVAS_W, ((m.clientX - r.left) / r.width) * CANVAS_W));
          const cy = Math.max(0, Math.min(CANVAS_H, ((m.clientY - r.top) / r.height) * CANVAS_H));
          moved = canvasToLonLat(frame, cx, cy);
          place(moved.lon, moved.lat);
        };
        btn.onpointerup = () => {
          btn.onpointermove = null;
          btn.onpointerup = null;
          selectedSea = idx;
          if (moved !== undefined) {
            if (!isPointOnLand(deps.prepared, moved.lon, moved.lat)) {
              state = updateSea(state, idx, { lon: Number(moved.lon.toFixed(4)), lat: Number(moved.lat.toFixed(4)) });
              seaMessage = '';
              seaBad = false;
            } else {
              seaMessage = STRINGS.prepSeaLandError;
              seaBad = true;
            }
          }
          renderPins();
          renderSeas();
        };
      };

      btn.onkeydown = (e) => {
        const step = 4;
        const delta: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        };
        const d = delta[e.key];
        if (d === undefined) return;
        e.preventDefault();
        const cur = lonLatToCanvas(frame, sea.lon, sea.lat);
        const nx = Math.max(0, Math.min(CANVAS_W, cur.x + d[0]));
        const ny = Math.max(0, Math.min(CANVAS_H, cur.y + d[1]));
        const next = canvasToLonLat(frame, nx, ny);
        if (!isPointOnLand(deps.prepared, next.lon, next.lat)) {
          state = updateSea(state, idx, { lon: Number(next.lon.toFixed(4)), lat: Number(next.lat.toFixed(4)) });
          place(next.lon, next.lat);
          seaMessage = '';
          seaBad = false;
          renderSeas();
        } else {
          seaMessage = STRINGS.prepSeaLandError;
          seaBad = true;
          renderSeas();
        }
      };
    });
  };

  const eventLonLat = (e: MouseEvent): { lon: number; lat: number } => {
    const r = canvas.getBoundingClientRect();
    const cx = Math.max(0, Math.min(CANVAS_W, ((e.clientX - r.left) / r.width) * CANVAS_W));
    const cy = Math.max(0, Math.min(CANVAS_H, ((e.clientY - r.top) / r.height) * CANVAS_H));
    return canvasToLonLat(frame, cx, cy);
  };

  canvas.addEventListener('mousemove', (e) => {
    const { lon, lat } = eventLonLat(e);
    const hit = hitTestLandTerritory(deps.prepared, lon, lat);
    if (hit === undefined) {
      hoveredText = STRINGS.prepHoverHint;
    } else {
      const fk = territoryFactionKey(state, hit);
      const facHit = state.factions.find((f) => f.key === fk);
      const fn = facHit === undefined ? STRINGS.hudUnknown : namesIn(facHit, currentLanguage()).name;
      hoveredText = fillTemplate(STRINGS.mapTipLine, { name: territoryDisplayName(state, hit), owner: fn });
    }
    hoverInfo.textContent = hoveredText;
  });

  canvas.addEventListener('click', (e) => {
    const { lon, lat } = eventLonLat(e);
    if (addingSea) {
      if (isPointOnLand(deps.prepared, lon, lat)) {
        seaMessage = STRINGS.prepSeaLandError;
        seaBad = true;
        renderSeas();
        return;
      }
      const nextNum = state.seas.length + 1;
      state = addSea(state, {
        name: fillTemplate(STRINGS.prepSeaDefaultName, { count: nextNum }),
        lon: Number(lon.toFixed(4)),
        lat: Number(lat.toFixed(4)),
      });
      selectedSea = state.seas.length - 1;
      addingSea = false;
      seaMessage = '';
      seaBad = false;
      syncAll();
      return;
    }
    const hit = hitTestLandTerritory(deps.prepared, lon, lat);
    if (hit === undefined) return;
    if (selectedKeys.has(hit.key)) selectedKeys.delete(hit.key);
    else selectedKeys.add(hit.key);
    syncBulkBar();
    paintMap();
    if (activeTab === 'territories') renderTerritoryWindow();
  });

  // --- Sync helpers ---
  const syncMapMode = (): void => {
    mapWrap.classList.toggle('is-add', addingSea);
  };

  const syncBulkBar = (): void => {
    const n = selectedKeys.size;
    bulkBar.hidden = n === 0;
    bulkCount.textContent = n === 1 ? STRINGS.prepBulkCountOne : fillTemplate(STRINGS.prepBulkCount, { count: n });
    const prev = bulkSelect.value;
    bulkSelect.replaceChildren();
    const bulkLang = currentLanguage();
    for (const f of state.factions) {
      const opt = h('option', '', bulkSelect) as HTMLOptionElement;
      opt.value = f.key;
      opt.textContent = namesIn(f, bulkLang).name;
    }
    if (prev !== '' && state.factions.some((f) => f.key === prev)) bulkSelect.value = prev;
  };

  const syncWarnings = (): void => {
    const errs = prepareErrors(state, deps.prepared);
    warnBox.replaceChildren();
    warnBox.hidden = errs.length === 0;
    for (const err of errs.slice(0, 6)) {
      h('li', '', warnBox.querySelector('ul') ?? h('ul', 'prep-warn-list', warnBox)).textContent = prepareWarningText(err, state);
    }

    const redItems: { name: string; reason: string }[] = [];
    const amberItems: { name: string; reason: string }[] = [];
    let totalFlagged = 0;
    const warnLang = currentLanguage();
    for (const f of state.factions) {
      const entry = flags.get(f.key);
      if (entry === undefined) continue;
      totalFlagged++;
      const fLabel = namesIn(f, warnLang).name;
      if (!isFlagEntryValid(entry)) {
        redItems.push({ name: fLabel, reason: entry.reason ?? STRINGS.prepFlagRedDefaultReason });
      } else if (entry.status === 'amber') {
        amberItems.push({ name: fLabel, reason: entry.reason ?? entry.label });
      }
    }

    redBanner.hidden = redItems.length === 0;
    redList.replaceChildren();
    if (redItems.length > 0) {
      redTitle.textContent =
        redItems.length === 1
          ? STRINGS.prepFlagRedBannerOne
          : fillTemplate(STRINGS.prepFlagRedBannerMany, { count: redItems.length });
      for (const item of redItems) {
        const li = h('li', '', redList);
        h('strong', '', li).textContent = `${item.name}: `;
        li.append(document.createTextNode(item.reason));
      }
    }

    amberBanner.hidden = amberItems.length === 0;
    amberList.replaceChildren();
    if (amberItems.length > 0) {
      amberTitle.textContent = fillTemplate(STRINGS.prepFlagAmberBannerTitle, { count: amberItems.length });
      for (const item of amberItems) {
        h('li', '', amberList).textContent = `${item.name} (${item.reason})`;
      }
    }

    if (errs.length > 0) {
      statusEl.className = 'prep-status is-bad';
      statusEl.textContent =
        errs.length === 1
          ? STRINGS.prepProblemsOne
          : fillTemplate(STRINGS.prepProblemsMany, { count: errs.length });
      convertBtn.disabled = true;
      return;
    }
    if (redItems.length > 0) {
      statusEl.className = 'prep-status is-bad';
      statusEl.textContent =
        redItems.length === 1
          ? STRINGS.prepFlagStatusRedOne
          : fillTemplate(STRINGS.prepFlagStatusRedMany, { count: redItems.length });
      convertBtn.disabled = true;
      return;
    }
    statusEl.className = 'prep-status is-ok';
    if (totalFlagged === 0) {
      statusEl.textContent = STRINGS.prepFlagStatusReadyNone;
    } else if (amberItems.length > 0) {
      statusEl.textContent = fillTemplate(STRINGS.prepFlagStatusReadyAmber, {
        count: totalFlagged,
        value: amberItems.length,
      });
    } else if (totalFlagged === 1) {
      statusEl.textContent = STRINGS.prepFlagStatusReadyOne;
    } else {
      statusEl.textContent = fillTemplate(STRINGS.prepFlagStatusReadyCount, { count: totalFlagged });
    }
    convertBtn.disabled = false;
  };

  const syncHeader = (): void => {
    mapTitle.textContent = state.mapName;
    stageStats.textContent = fillTemplate(STRINGS.prepStats, {
      count: deps.prepared.territories.length,
      total: state.factions.length,
      value: state.seas.length,
    });
    tabButtons.get('territories')!.textContent = fillTemplate(STRINGS.prepTabTerritories, { count: deps.prepared.territories.length });
    tabButtons.get('factions')!.textContent = fillTemplate(STRINGS.prepTabFactions, { count: state.factions.length });
    tabButtons.get('seas')!.textContent = fillTemplate(STRINGS.prepTabSeas, { count: state.seas.length });
  };

  const syncAll = (): void => {
    filteredTerrs = filterTerritories(state, deps.prepared, searchQuery);
    syncHeader();
    syncMapMode();
    syncBulkBar();
    syncWarnings();
    paintMap();
    renderPins();
    renderTerritoryWindow();
    if (activeTab === 'factions') renderFactions();
    if (activeTab === 'seas') renderSeas();
  };

  syncAll();
  return goBack;
}
