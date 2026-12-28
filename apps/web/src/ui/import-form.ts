// Step 1 of the browser map importer wizard (spec 052 FR-957, FR-958): GeoJSON file picker with pre-read guards,
// local inspect summary, core settings, folded advanced settings, and local curation draft load.
import type { SourceSummary } from '@mbrg/build-map/importer';
import { loadCurationText, type ImportState } from '../core/import-curation';
import {
  detailOptions,
  projectionOptions,
  formatBytes,
  formatExcludeText,
  formatFilterText,
  formatLatRange,
  formatLonRange,
  formatSamples,
  formReadiness,
  groupableProperties,
  initialFactionCount,
  parseExcludeText,
  parseFilterText,
  suggestImportState,
} from '../core/import-form-model';
import { BROWSER_CAPS, refuseFile, type JobFailure } from '../core/import-messages';
import type { ImportSession } from '../core/import-session';
import { STRINGS, fillTemplate } from '../core/strings';
import { button, h } from './play-dom';

export interface ImportFormData {
  file: File | undefined;
  summary: SourceSummary | undefined;
  state: ImportState;
}

export interface ImportFormDeps {
  readonly session: ImportSession;
  readonly initial: ImportFormData;
  readonly lockedMapName?: string;
  /** Called when the user selects a file or loads a draft (work that a reload would lose). */
  readonly onDirty?: () => void;
  readonly onPrepare: (data: { file: File; summary: SourceSummary; state: ImportState }) => Promise<string | undefined>;
}

function failureText(fail: JobFailure): string {
  if (fail.problem === 'image-not-supported') return STRINGS.importErrImage;
  if (fail.problem === 'file-too-large') {
    return fillTemplate(STRINGS.importErrTooLarge, { size: formatBytes(fail.bytes), limit: formatBytes(fail.cap) });
  }
  return STRINGS.importErrInspect;
}

export function mountImportForm(parent: HTMLElement, deps: ImportFormDeps): void {
  let file = deps.initial.file;
  let summary = deps.initial.summary;
  let state: ImportState = deps.initial.state;
  let busy = false;
  let errorMsg = '';
  let infoMsg = '';

  const panel = h('main', 'import-panel', parent);
  const grid = h('div', 'import-grid', panel);
  const main = h('section', 'import-main', grid);
  const side = h('aside', 'import-side', grid);
  const footer = h('div', 'import-footer', panel);

  const alertBox = h('div', 'import-alert', main);
  alertBox.setAttribute('role', 'alert');
  alertBox.hidden = true;
  const infoBox = h('div', 'import-notice', main);
  infoBox.setAttribute('role', 'status');
  infoBox.hidden = true;

  const setMessages = (err: string, info = ''): void => {
    errorMsg = err;
    infoMsg = info;
    alertBox.textContent = errorMsg;
    alertBox.hidden = errorMsg === '';
    infoBox.textContent = infoMsg;
    infoBox.hidden = infoMsg === '';
  };

  // --- File picker ---
  const fileField = h('div', 'import-field', main);
  h('h2', 'import-section-label', fileField).textContent = STRINGS.importFileSection;
  h('p', 'import-field-hint', fileField).textContent = STRINGS.importFileHint;
  const fileDrop = h('div', 'import-file-drop', fileField);
  const fileInfo = h('div', 'import-file-info', fileDrop);
  const fileNameEl = h('span', 'import-file-name', fileInfo);
  const fileSubEl = h('span', 'import-file-sub hud-num', fileInfo);
  const fileInput = h('input', '', fileDrop) as HTMLInputElement;
  fileInput.type = 'file';
  fileInput.accept = '.geojson,.json,application/geo+json,application/json';
  fileInput.hidden = true;
  const fileBtn = button(fileDrop, STRINGS.importFileChoose, () => fileInput.click());

  // --- Map name ---
  const nameField = h('div', 'import-field', main);
  const nameLbl = h('label', '', nameField) as HTMLLabelElement;
  nameLbl.htmlFor = 'import-map-name';
  nameLbl.textContent = STRINGS.importMapNameLabel;
  const nameInput = h('input', 'hud-input', nameField) as HTMLInputElement;
  nameInput.id = 'import-map-name';
  nameInput.type = 'text';
  nameInput.placeholder = STRINGS.importMapNamePlaceholder;
  nameInput.value = state.mapName;
  nameInput.addEventListener('input', () => {
    state = { ...state, mapName: nameInput.value };
    syncButtons();
  });

  // --- Columns (name & key) ---
  const colRow = h('div', 'import-row-2', main);
  const colNameField = h('div', 'import-field', colRow);
  const colNameLbl = h('label', '', colNameField) as HTMLLabelElement;
  colNameLbl.htmlFor = 'import-col-name';
  colNameLbl.textContent = STRINGS.importColNameLabel;
  const colNameSelect = h('select', 'import-select', colNameField) as HTMLSelectElement;
  colNameSelect.id = 'import-col-name';
  colNameSelect.addEventListener('change', () => {
    const nextName = colNameSelect.value === '' ? [] : [colNameSelect.value];
    const isOnePerUnit = state.factionBy?.property === state.columns.key;
    state = {
      ...state,
      columns: { ...state.columns, name: nextName },
      ...(isOnePerUnit && state.columns.key !== ''
        ? { factionBy: { property: state.columns.key, ...(nextName[0] !== undefined ? { nameProperty: nextName[0] } : {}) } }
        : {}),
    };
    syncButtons();
  });

  const colKeyField = h('div', 'import-field', colRow);
  const colKeyLbl = h('label', '', colKeyField) as HTMLLabelElement;
  colKeyLbl.htmlFor = 'import-col-key';
  colKeyLbl.textContent = STRINGS.importColKeyLabel;
  const colKeySelect = h('select', 'import-select', colKeyField) as HTMLSelectElement;
  colKeySelect.id = 'import-col-key';
  colKeySelect.addEventListener('change', () => {
    const prevKey = state.columns.key;
    const nextKey = colKeySelect.value;
    const isOnePerUnit = state.factionBy?.property === prevKey;
    state = {
      ...state,
      columns: { ...state.columns, key: nextKey },
      ...(isOnePerUnit && nextKey !== ''
        ? { factionBy: { property: nextKey, ...(state.columns.name[0] !== undefined ? { nameProperty: state.columns.name[0] } : {}) } }
        : {}),
    };
    syncButtons();
  });

  // --- Faction grouping ---
  const groupField = h('div', 'import-field', main);
  const groupLbl = h('label', '', groupField) as HTMLLabelElement;
  groupLbl.htmlFor = 'import-col-faction';
  groupLbl.textContent = STRINGS.importColGroupLabel;
  const groupSelect = h('select', 'import-select', groupField) as HTMLSelectElement;
  groupSelect.id = 'import-col-faction';
  groupSelect.addEventListener('change', () => {
    const val = groupSelect.value;
    if (val === '') {
      if (state.columns.key !== '') {
        state = {
          ...state,
          factionBy: {
            property: state.columns.key,
            ...(state.columns.name[0] !== undefined ? { nameProperty: state.columns.name[0] } : {}),
          },
        };
      } else {
        const { factionBy: _, ...rest } = state;
        state = rest;
      }
    } else {
      state = { ...state, factionBy: { property: val } };
    }
    renderSummary();
  });

  // --- Projection & Detail ---
  const projDetailRow = h('div', 'import-row-2', main);
  const projField = h('div', 'import-field', projDetailRow);
  h('span', 'import-field-lbl', projField).textContent = STRINGS.importProjectionLabel;
  const projGroup = h('div', 'import-choices', projField);
  projGroup.setAttribute('role', 'group');
  projGroup.setAttribute('aria-label', STRINGS.importProjectionLabel);
  const projHint = h('p', 'import-field-hint', projField);
  const projButtons = new Map<string, HTMLButtonElement>();
  for (const opt of projectionOptions()) {
    const btn = button(
      projGroup,
      opt.label,
      () => {
        state = { ...state, params: { ...state.params, projection: opt.id } };
        syncChoices();
      },
      'import-choice',
    );
    projButtons.set(opt.id, btn);
  }

  const detailField = h('div', 'import-field', projDetailRow);
  h('span', 'import-field-lbl', detailField).textContent = STRINGS.importDetailLabel;
  const detailGroup = h('div', 'import-choices hud-num', detailField);
  detailGroup.setAttribute('role', 'group');
  detailGroup.setAttribute('aria-label', STRINGS.importDetailLabel);
  const detailButtons = new Map<number, HTMLButtonElement>();
  for (const opt of detailOptions()) {
    const btn = h('button', 'import-choice', detailGroup) as HTMLButtonElement;
    btn.type = 'button';
    h('span', '', btn).textContent = opt.label;
    h('span', 'import-choice-sub', btn).textContent = opt.px;
    btn.addEventListener('click', () => {
      state = { ...state, params: { ...state.params, side: opt.side } };
      syncChoices();
      syncButtons();
    });
    detailButtons.set(opt.side, btn);
  }

  // --- Folded Advanced settings ---
  const adv = h('details', 'import-adv', main) as HTMLDetailsElement;
  const advSummary = h('summary', 'import-adv-summary', adv);
  const advHead = h('div', '', advSummary);
  h('div', 'import-adv-title', advHead).textContent = STRINGS.importAdvTitle;
  h('div', 'import-adv-sub', advHead).textContent = STRINGS.importAdvSub;
  const advCue = h('span', 'import-adv-cue', advSummary);
  advCue.textContent = STRINGS.importAdvShow;
  adv.addEventListener('toggle', () => {
    advCue.textContent = adv.open ? STRINGS.importAdvHide : STRINGS.importAdvShow;
  });

  const advBody = h('div', 'import-adv-body', adv);
  const advFilterRow = h('div', 'import-row-2', advBody);

  const filterField = h('div', 'import-field', advFilterRow);
  const filterLbl = h('label', '', filterField) as HTMLLabelElement;
  filterLbl.htmlFor = 'import-adv-filter';
  filterLbl.textContent = STRINGS.importAdvFilterLabel;
  const filterInput = h('input', 'hud-input', filterField) as HTMLInputElement;
  filterInput.id = 'import-adv-filter';
  filterInput.type = 'text';
  filterInput.placeholder = STRINGS.importAdvFilterPlaceholder;
  filterInput.addEventListener('change', () => {
    state = { ...state, select: parseFilterText(filterInput.value) };
  });

  const excludeField = h('div', 'import-field', advFilterRow);
  const excludeLbl = h('label', '', excludeField) as HTMLLabelElement;
  excludeLbl.htmlFor = 'import-adv-exclude';
  excludeLbl.textContent = STRINGS.importAdvExcludeLabel;
  const excludeInput = h('input', 'hud-input', excludeField) as HTMLInputElement;
  excludeInput.id = 'import-adv-exclude';
  excludeInput.type = 'text';
  excludeInput.placeholder = STRINGS.importAdvExcludePlaceholder;
  excludeInput.addEventListener('change', () => {
    state = { ...state, exclude: parseExcludeText(excludeInput.value) };
  });

  const terrByField = h('div', 'import-field', advBody);
  const terrByLbl = h('label', '', terrByField) as HTMLLabelElement;
  terrByLbl.htmlFor = 'import-adv-terr-by';
  terrByLbl.textContent = STRINGS.importAdvTerritoryByLabel;
  const terrBySelect = h('select', 'import-select', terrByField) as HTMLSelectElement;
  terrBySelect.id = 'import-adv-terr-by';
  terrBySelect.addEventListener('change', () => {
    const val = terrBySelect.value;
    if (val === '') {
      const { territoryBy: _, ...rest } = state;
      state = rest;
    } else {
      state = { ...state, territoryBy: { property: val } };
    }
  });

  const numField = (
    row: HTMLElement,
    id: string,
    label: string,
    min: number,
    max: number,
    onChange: (value: number | undefined) => void,
  ): HTMLInputElement => {
    const field = h('div', 'import-field', row);
    const lbl = h('label', '', field) as HTMLLabelElement;
    lbl.htmlFor = id;
    lbl.textContent = label;
    const input = h('input', 'hud-input hud-num', field) as HTMLInputElement;
    input.id = id;
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.addEventListener('change', () => {
      const raw = input.value.trim();
      if (raw === '') {
        onChange(undefined);
        return;
      }
      const n = Number(raw);
      if (Number.isFinite(n) && n >= min && n <= max) onChange(Math.round(n));
    });
    return input;
  };

  const advNumRow1 = h('div', 'import-row-2', advBody);
  const minPieceInput = numField(advNumRow1, 'import-adv-minpiece', STRINGS.importAdvMinPieceLabel, 1, 5000, (v) => {
    if (v !== undefined) state = { ...state, params: { ...state.params, minPieceSize: v } };
  });
  const gapFillInput = numField(advNumRow1, 'import-adv-gap', STRINGS.importAdvGapFillLabel, 0, 50, (v) => {
    const params = { ...state.params };
    if (v === undefined) delete params.gapFill;
    else params.gapFill = v;
    state = { ...state, params };
  });

  const advNumRow2 = h('div', 'import-row-2', advBody);
  const exclaveInput = numField(advNumRow2, 'import-adv-exclave', STRINGS.importAdvExclaveLabel, 0, 1024, (v) => {
    const params = { ...state.params };
    if (v === undefined) delete params.exclaveReach;
    else params.exclaveReach = v;
    state = { ...state, params };
  });
  const enclosedInput = numField(advNumRow2, 'import-adv-enclosed', STRINGS.importAdvEnclosedLabel, 0, 500, (v) => {
    const params = { ...state.params };
    if (v === undefined) delete params.enclosedReach;
    else params.enclosedReach = v;
    state = { ...state, params };
  });

  const advNumRow3 = h('div', 'import-row-2', advBody);
  const contextGapInput = numField(advNumRow3, 'import-adv-ctx-gap', STRINGS.importAdvContextGapLabel, 0, 50, (v) => {
    const params = { ...state.params };
    if (v === undefined) delete params.contextGap;
    else params.contextGap = v;
    state = { ...state, params };
  });

  const tilingRow = h('label', 'import-check-row', advBody) as HTMLLabelElement;
  const tilingCheck = h('input', '', tilingRow) as HTMLInputElement;
  tilingCheck.type = 'checkbox';
  h('span', '', tilingRow).textContent = STRINGS.importAdvTilingLabel;
  tilingCheck.addEventListener('change', () => {
    const params = { ...state.params };
    if (tilingCheck.checked) delete params.tiling;
    else params.tiling = false;
    state = { ...state, params };
  });

  // --- Footer ---
  const draftInput = h('input', '', footer) as HTMLInputElement;
  draftInput.type = 'file';
  draftInput.accept = '.json,application/json';
  draftInput.hidden = true;
  const draftBtn = button(footer, STRINGS.importLoadDraft, () => draftInput.click());
  const footerActions = h('div', 'import-footer-actions', footer);
  const prepareBtn = button(
    footerActions,
    STRINGS.importNextPrepare,
    () => {
      if (busy) return;
      const ready = formReadiness(state, file !== undefined && summary !== undefined);
      if (!ready.ok) {
        setMessages(ready.message);
        return;
      }
      busy = true;
      setMessages('');
      syncButtons();
      void deps.onPrepare({ file: file!, summary: summary!, state }).then((err) => {
        busy = false;
        if (err !== undefined) setMessages(err);
        syncButtons();
      });
    },
    'hud-btn primary',
  );

  // --- Sync helpers ---
  const syncChoices = (): void => {
    for (const [id, btn] of projButtons) btn.setAttribute('aria-pressed', String(id === state.params.projection));
    const projections = projectionOptions();
    const activeProj = projections.find((p) => p.id === state.params.projection) ?? projections[0]!;
    projHint.textContent = activeProj.hint;
    for (const [sideVal, btn] of detailButtons) btn.setAttribute('aria-pressed', String(sideVal === state.params.side));
  };

  const syncAdvanced = (): void => {
    filterInput.value = formatFilterText(state.select);
    excludeInput.value = formatExcludeText(state.exclude);
    minPieceInput.value = String(state.params.minPieceSize);
    gapFillInput.value = state.params.gapFill === undefined ? '' : String(state.params.gapFill);
    contextGapInput.value = state.params.contextGap === undefined ? '' : String(state.params.contextGap);
    exclaveInput.value = state.params.exclaveReach === undefined ? '' : String(state.params.exclaveReach);
    enclosedInput.value = state.params.enclosedReach === undefined ? '' : String(state.params.enclosedReach);
    tilingCheck.checked = state.params.tiling !== false;
  };

  const syncColumns = (): void => {
    colNameSelect.replaceChildren();
    colKeySelect.replaceChildren();
    groupSelect.replaceChildren();
    terrBySelect.replaceChildren();
    const props = summary?.properties ?? [];
    for (const prop of props) {
      const nameOpt = h('option', '', colNameSelect) as HTMLOptionElement;
      nameOpt.value = prop.name;
      nameOpt.textContent = fillTemplate(STRINGS.importColSamples, { name: prop.name, text: formatSamples(prop) });

      const keyOpt = h('option', '', colKeySelect) as HTMLOptionElement;
      keyOpt.value = prop.name;
      keyOpt.textContent = fillTemplate(STRINGS.importColDistinct, { name: prop.name, count: prop.distinctValues });
    }
    colNameSelect.value = state.columns.name[0] ?? '';
    colKeySelect.value = state.columns.key;
    colNameSelect.disabled = props.length === 0;
    colKeySelect.disabled = props.length === 0;

    const oneOpt = h('option', '', groupSelect) as HTMLOptionElement;
    oneOpt.value = '';
    oneOpt.textContent =
      summary !== undefined
        ? fillTemplate(STRINGS.importGroupOnePerUnit, { count: summary.features })
        : STRINGS.importGroupNone;
    if (summary !== undefined) {
      for (const prop of groupableProperties(summary)) {
        const opt = h('option', '', groupSelect) as HTMLOptionElement;
        opt.value = prop.name;
        opt.textContent = fillTemplate(STRINGS.importGroupByColumn, { name: prop.name, count: prop.distinctValues });
      }
    }
    const grpProp = state.factionBy?.property ?? '';
    groupSelect.value = grpProp === state.columns.key ? '' : grpProp;
    groupSelect.disabled = summary === undefined;

    const noTerrOpt = h('option', '', terrBySelect) as HTMLOptionElement;
    noTerrOpt.value = '';
    noTerrOpt.textContent = STRINGS.importGroupNone;
    if (summary !== undefined) {
      for (const prop of groupableProperties(summary)) {
        const opt = h('option', '', terrBySelect) as HTMLOptionElement;
        opt.value = prop.name;
        opt.textContent = fillTemplate(STRINGS.importColDistinct, { name: prop.name, count: prop.distinctValues });
      }
    }
    terrBySelect.value = state.territoryBy?.property ?? '';
    terrBySelect.disabled = summary === undefined;
  };

  const renderSummary = (): void => {
    side.replaceChildren();
    h('h2', 'import-section-label', side).textContent = STRINGS.importSummaryTitle;
    if (summary === undefined) {
      const box = h('div', 'import-summary-box', side);
      h('p', 'import-field-hint', box).textContent = STRINGS.importSummaryEmpty;
      return;
    }
    const kvBox = h('div', 'import-summary-box', side);
    const kv = h('div', 'import-summary-kv hud-num', kvBox);
    const pairs: [string, string][] = [
      [STRINGS.importSummaryUnits, String(summary.features)],
      [STRINGS.importSummarySkipped, String(summary.skippedNull)],
      [STRINGS.importSummaryFactions, String(initialFactionCount(state, summary))],
      [STRINGS.importSummaryLon, formatLonRange(summary.extent)],
      [STRINGS.importSummaryLat, formatLatRange(summary.extent)],
    ];
    for (const [k, v] of pairs) {
      h('span', '', kv).textContent = k;
      h('span', '', kv).textContent = v;
    }

    h('h2', 'import-section-label', side).textContent = STRINGS.importColumnsTitle;
    const colsBox = h('div', 'import-summary-box', side);
    const table = h('table', 'import-cols-table', colsBox);
    const thead = h('thead', '', table);
    const headRow = h('tr', '', thead);
    h('th', '', headRow).textContent = STRINGS.importColHeadName;
    h('th', '', headRow).textContent = STRINGS.importColHeadSamples;
    const tbody = h('tbody', '', table);
    for (const prop of summary.properties) {
      const tr = h('tr', '', tbody);
      h('td', '', tr).textContent = prop.name;
      const samples = formatSamples(prop);
      h('td', '', tr).textContent = prop.unique
        ? fillTemplate(STRINGS.importColUniqueCount, { text: samples, count: prop.distinctValues })
        : samples;
    }
  };

  const syncFileHeader = (): void => {
    if (file === undefined) {
      fileNameEl.textContent = STRINGS.importFileEmpty;
      fileSubEl.textContent = '';
      fileBtn.textContent = STRINGS.importFileChoose;
      return;
    }
    fileNameEl.textContent = file.name;
    fileBtn.textContent = STRINGS.importFileChange;
    if (summary === undefined) {
      fileSubEl.textContent = STRINGS.importFileReading;
    } else {
      const tpl = summary.features === 1 ? STRINGS.importFileMetaOne : STRINGS.importFileMeta;
      fileSubEl.textContent = fillTemplate(tpl, { size: formatBytes(file.size), count: summary.features });
    }
  };

  const syncButtons = (): void => {
    const ready = formReadiness(state, file !== undefined && summary !== undefined);
    prepareBtn.disabled = busy || !ready.ok;
    prepareBtn.textContent = busy ? STRINGS.importPreparing : STRINGS.importNextPrepare;
    fileBtn.disabled = busy;
    draftBtn.disabled = busy;
  };

  const syncAll = (): void => {
    nameInput.value = state.mapName;
    syncFileHeader();
    syncColumns();
    syncChoices();
    syncAdvanced();
    renderSummary();
    syncButtons();
  };

  // --- File selection handler ---
  fileInput.addEventListener('change', () => {
    const picked = fileInput.files?.[0];
    fileInput.value = '';
    if (picked === undefined) return;
    const refused = refuseFile({ name: picked.name, size: picked.size, type: picked.type });
    if (refused !== undefined) {
      setMessages(failureText(refused));
      return;
    }
    busy = true;
    file = picked;
    summary = undefined;
    deps.onDirty?.();
    setMessages('');
    syncAll();
    void deps.session.run({ job: 'inspect', file: picked, name: picked.name }).then((result) => {
      busy = false;
      if (!result.ok) {
        file = undefined;
        summary = undefined;
        setMessages(failureText(result));
        syncAll();
        return;
      }
      summary = result.summary;
      const keepName = deps.lockedMapName ?? (state.mapName.trim() !== '' ? state.mapName : undefined);
      const suggested = suggestImportState(picked.name, result.summary, keepName);
      // Preserve loaded draft settings if the user already loaded a curation matching this source's columns.
      const keepDraft = state.columns.key !== '' && result.summary.properties.some((p) => p.name === state.columns.key);
      state = keepDraft ? { ...state, primary: picked.name, mapName: keepName ?? suggested.mapName } : suggested;
      syncAll();
    });
  });

  // --- Load saved curation draft ---
  draftInput.addEventListener('change', () => {
    const picked = draftInput.files?.[0];
    draftInput.value = '';
    if (picked === undefined) return;
    if (picked.size > BROWSER_CAPS.bytes) {
      setMessages(fillTemplate(STRINGS.importErrTooLarge, { size: formatBytes(picked.size), limit: formatBytes(BROWSER_CAPS.bytes) }));
      return;
    }
    void picked.text().then((text) => {
      const loaded = loadCurationText(text, picked.name, state.mapName);
      if (!loaded.ok) {
        setMessages(STRINGS.importDraftFailed);
        return;
      }
      state = { ...loaded.value, primary: file?.name ?? loaded.value.primary };
      deps.onDirty?.();
      setMessages('', STRINGS.importDraftLoaded);
      syncAll();
    });
  });

  syncAll();
}
