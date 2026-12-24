// Step 2 of the browser map importer wizard (spec 052 FR-959, FR-960):
// 2-D map preview always visible, 3-tab right rail (Territorios / Facciones / Mares), windowed territory list
// (fluid at 1,000+ territories), bulk faction assignment, faction colours & auto-assign, sea seeds matching
// sea-zones.html, and live prepareErrors warnings before conversion.
import { windowOf } from '../core/board-window';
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
  territoryDisplayName,
  territoryFactionKey,
} from '../core/import-prepare-view';
import { STRINGS, fillTemplate } from '../core/strings';
import { button, h } from './play-dom';

export interface ImportPrepareDeps {
  readonly prepared: PreparedMap;
  readonly initialState: ImportState;
  readonly onBack: (state: ImportState) => void;
  readonly onConvert: (state: ImportState) => void;
}

const CANVAS_W = 512;
const CANVAS_H = 464;
const ROW_H = 40;
const FALLBACK_COLOR = '#7a7265';

type RailTab = 'territories' | 'factions' | 'seas';

/** Returns the same action as its own "back to options" button, edits included. */
export function mountImportPrepare(parent: HTMLElement, deps: ImportPrepareDeps): () => void {
  let state = deps.initialState;
  let activeTab: RailTab = 'territories';
  let searchQuery = '';
  const selectedKeys = new Set<string>();
  let selectedSea = state.seas.length > 0 ? 0 : -1;
  let addingSea = false;
  let seaMessage = '';
  let seaBad = false;
  let hoveredText: string = STRINGS.prepHoverHint;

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
  const tabBar = h('div', 'prep-tabs', rail);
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
  const terrPane = h('div', 'prep-pane', rail);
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
        const trimmed = nameIn.value.trim();
        state = setTerritoryName(state, t.key, trimmed === '' ? undefined : trimmed);
        syncWarnings();
      });

      if (isSea) {
        h('span', 'prep-sea-tag', row).textContent = STRINGS.prepSeaTag;
      } else {
        h('span', 'prep-t-fac', row).textContent = fac?.name ?? STRINGS.hudUnknown;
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
  const facPane = h('div', 'prep-pane', rail);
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
  h('p', 'import-field-hint', facPane).textContent = STRINGS.prepFactionHint;
  const facList = h('div', 'prep-list', facPane);

  const renderFactions = (): void => {
    facList.replaceChildren();
    const counts = factionTerritoryCounts(state, deps.prepared);
    for (const fac of state.factions) {
      const row = h('div', 'prep-f-row', facList);
      const colIn = h('input', 'prep-f-color', row) as HTMLInputElement;
      colIn.type = 'color';
      colIn.value = fac.color ?? FALLBACK_COLOR;
      colIn.setAttribute('aria-label', STRINGS.prepFactionColorLabel);
      colIn.addEventListener('input', () => {
        state = setFactionColor(state, fac.key, colIn.value.toLowerCase());
        paintMap();
        syncWarnings();
      });

      const nameIn = h('input', 'prep-inline-in', row) as HTMLInputElement;
      nameIn.type = 'text';
      nameIn.value = fac.name;
      nameIn.setAttribute('aria-label', STRINGS.prepFactionNameLabel);
      nameIn.addEventListener('change', () => {
        state = renameFaction(state, fac.key, nameIn.value.trim());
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
            state = removeFaction(state, fac.key);
            syncAll();
          },
          'hud-btn danger sm',
        );
      }
    }
  };

  // --- Pane 3: Seas (matching sea-zones.html) ---
  const seaPane = h('div', 'prep-pane', rail);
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
      numBtn.setAttribute('aria-label', sea.name);

      const nameIn = h('input', 'prep-inline-in', row) as HTMLInputElement;
      nameIn.type = 'text';
      nameIn.value = sea.name;
      nameIn.setAttribute('aria-label', STRINGS.prepSeaNameLabel);
      nameIn.addEventListener('focus', () => {
        selectedSea = idx;
        renderPins();
      });
      nameIn.addEventListener('change', () => {
        state = updateSea(state, idx, { name: nameIn.value.trim() || sea.name });
        renderPins();
        syncWarnings();
      });
    });

    seaAddBtn.textContent = addingSea ? STRINGS.prepSeaCancel : STRINGS.prepSeaAdd;
    seaDelBtn.disabled = selectedSea < 0 || state.seas.length === 0;
    seaMsgEl.className = seaBad ? 'prep-sea-msg is-bad' : 'prep-sea-msg';
    seaMsgEl.textContent = seaMessage || (addingSea ? STRINGS.prepSeaAddHint : STRINGS.prepSeaDragHint);
  };

  // --- Warnings + Footer ---
  const warnBox = h('div', 'prep-warn-box', panel);
  warnBox.setAttribute('role', 'alert');
  warnBox.hidden = true;

  const footer = h('div', 'prep-footer', panel);
  const statusEl = h('span', 'prep-status', footer);
  const footerActions = h('div', 'prep-footer-actions', footer);
  const goBack = (): void => deps.onBack(state);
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
  const convertBtn = button(footerActions, STRINGS.prepConvertBtn, () => deps.onConvert(state), 'hud-btn primary');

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
      btn.title = sea.name;
      btn.setAttribute('aria-label', sea.name);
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
      const fn = state.factions.find((f) => f.key === fk)?.name ?? STRINGS.hudUnknown;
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
    for (const f of state.factions) {
      const opt = h('option', '', bulkSelect) as HTMLOptionElement;
      opt.value = f.key;
      opt.textContent = f.name;
    }
    if (prev !== '' && state.factions.some((f) => f.key === prev)) bulkSelect.value = prev;
  };

  const syncWarnings = (): void => {
    const errs = prepareErrors(state, deps.prepared);
    warnBox.replaceChildren();
    warnBox.hidden = errs.length === 0;
    if (errs.length === 0) {
      statusEl.className = 'prep-status is-ok';
      statusEl.textContent = STRINGS.prepReady;
      convertBtn.disabled = false;
      return;
    }
    statusEl.className = 'prep-status is-bad';
    statusEl.textContent =
      errs.length === 1
        ? STRINGS.prepProblemsOne
        : fillTemplate(STRINGS.prepProblemsMany, { count: errs.length });
    const list = h('ul', 'prep-warn-list', warnBox);
    for (const err of errs.slice(0, 6)) {
      h('li', '', list).textContent = prepareWarningText(err, state);
    }
    convertBtn.disabled = true;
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
