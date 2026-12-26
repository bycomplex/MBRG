// Step 3 of the browser map importer wizard (spec 052 FR-961, FR-962, FR-966):
// conversion progress with cancel, local package preview (with clickable sea zones and viewer-limit notices),
// plain-Spanish error display, and upload to PlayNet (new map or new version).
import type { BuiltPresentation } from '@mbrg/build-map/importer';
import type { OwnMap } from '@mbrg/protocol';
import { entryKind, type FlagProvenance, type FlagProvenanceEntry, type MapData } from '@mbrg/shared';
import { curationJson, type ImportState } from '../core/import-curation';
import {
  STAGE_PROGRESS,
  jobFailureItems,
  stageInfoOf,
  uploadFailureItems,
  viewerWarningText,
  type ImportErrorItem,
} from '../core/import-errors';
import { formatBytes } from '../core/import-form-model';
import type { ConvertedPackage, JobStage } from '../core/import-messages';
import type { ImportSession } from '../core/import-session';
import { STRINGS, fillTemplate } from '../core/strings';
import { isFlagEntryValid, type PreparedFlagEntry } from './import-flags';
import type { PlayNet } from './live-net';
import { button, h } from './play-dom';

export interface ImportConvertDeps {
  readonly session: ImportSession;
  readonly net: PlayNet;
  readonly file: File;
  readonly state: ImportState;
  readonly flags?: ReadonlyMap<string, PreparedFlagEntry>;
  readonly reimportMapId?: string;
  /** What the page "Volver" link does: back to the review on the error screen, the previous page otherwise. */
  readonly setBackAction?: (action: (() => void) | undefined) => void;
  readonly onBackForm: () => void;
  readonly onBackPrepare: () => void;
  readonly onUploaded: (map: OwnMap) => void;
}

const PREVIEW_W = 512;
const PREVIEW_H = 464;
const SEA_TINTS: readonly [number, number, number][] = [
  [58, 110, 130],
  [84, 138, 150],
  [44, 92, 116],
  [104, 150, 150],
  [66, 124, 122],
  [52, 102, 140],
  [92, 128, 162],
];

function hexRgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return [120, 112, 98];
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function isUncertainUploadOutcome(outcome: string): boolean {
  return (
    outcome === 'network' ||
    outcome === 'retry' ||
    outcome === 'unavailable' ||
    outcome === 'validator-timeout' ||
    outcome === 'fatal'
  );
}

export function mountImportConvert(parent: HTMLElement, deps: ImportConvertDeps): void {
  const host = h('div', '', parent);
  let cancelled = false;

  const renderErrors = (
    title: string,
    items: readonly ImportErrorItem[],
    options?: { canRetryUpload?: () => void; uncertain?: boolean },
  ): void => {
    host.replaceChildren();
    deps.setBackAction?.(deps.onBackPrepare);
    const card = h('section', 'conv-err-card', host);
    card.setAttribute('role', 'alert');
    h('h2', 'conv-err-title', card).textContent = title;
    const ul = h('ul', 'conv-err-list', card);
    for (const item of items) {
      const li = h('li', '', ul);
      h('strong', '', li).textContent = item.title;
      h('span', '', li).textContent = item.detail;
    }
    const note = h('p', 'import-field-hint', card);
    note.textContent = options?.uncertain === true ? STRINGS.convUploadUncertainNote : STRINGS.convErrNoQuotaNote;
    const actions = h('div', 'conv-card-actions', card);
    if (options?.uncertain === true) {
      const mapsLink = h('a', 'hud-btn', actions) as HTMLAnchorElement;
      mapsLink.setAttribute('href', '?maps=1');
      mapsLink.textContent = STRINGS.importBackMaps;
    }
    button(actions, STRINGS.convBackForm, deps.onBackForm);
    button(
      actions,
      STRINGS.convBackPrepare,
      deps.onBackPrepare,
      options?.canRetryUpload === undefined ? 'hud-btn primary' : 'hud-btn',
    );
    if (options?.canRetryUpload !== undefined) {
      button(actions, STRINGS.createRetry, options.canRetryUpload, 'hud-btn primary');
    }
  };

  const renderProgress = (): { update: (stage: JobStage) => void } => {
    host.replaceChildren();
    deps.setBackAction?.(undefined);
    const card = h('section', 'conv-center-card', host);
    h('h2', 'conv-card-h2', card).textContent = fillTemplate(STRINGS.convHeading, { name: deps.state.mapName });
    const head = h('div', 'conv-prog-head', card);
    const stageText = h('span', '', head);
    const pctText = h('span', 'conv-prog-pct hud-num', head);
    const track = h('div', 'conv-prog-track', card);
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    const fill = h('div', 'conv-prog-fill', track);

    const ul = h('ul', 'conv-stage-list', card);
    const rows = new Map<JobStage, { li: HTMLElement; dot: HTMLElement }>();
    for (const info of STAGE_PROGRESS) {
      const li = h('li', 'is-wait', ul);
      const dot = h('span', 'conv-stage-dot', li);
      dot.textContent = STRINGS.convDotWait;
      h('span', '', li).textContent = info.label;
      rows.set(info.stage, { li, dot });
    }

    h('p', 'import-field-hint', card).textContent = STRINGS.convCancelNote;
    const actions = h('div', 'conv-card-actions', card);
    button(
      actions,
      STRINGS.convCancelBtn,
      () => {
        cancelled = true;
        deps.session.cancel();
        deps.onBackPrepare();
      },
      'hud-btn danger',
    );

    const update = (stage: JobStage): void => {
      const info = stageInfoOf(stage);
      const activeIdx = STAGE_PROGRESS.findIndex((s) => s.stage === stage);
      stageText.textContent = info.label;
      pctText.textContent = `${info.pct} %`;
      track.setAttribute('aria-valuenow', String(info.pct));
      fill.style.width = `${info.pct}%`;
      STAGE_PROGRESS.forEach((s, idx) => {
        const r = rows.get(s.stage)!;
        if (idx < activeIdx) {
          r.li.className = 'is-done';
          r.dot.textContent = STRINGS.convDotDone;
        } else if (idx === activeIdx) {
          r.li.className = 'is-active';
          r.dot.textContent = STRINGS.convDotActive;
        } else {
          r.li.className = 'is-wait';
          r.dot.textContent = STRINGS.convDotWait;
        }
      });
    };

    update('reading');
    return { update };
  };

  const renderPreview = (
    pkg: ConvertedPackage,
    flagUpload?: { readonly atlas: Uint8Array; readonly provenance: Uint8Array; readonly presentation: Uint8Array },
  ): void => {
    host.replaceChildren();
    deps.setBackAction?.(undefined);
    const decoder = new TextDecoder();
    const mapData = JSON.parse(decoder.decode(pkg.files['map.json'])) as MapData;
    const presBytes = flagUpload?.presentation ?? pkg.files['presentation.json'];
    const pres = JSON.parse(decoder.decode(presBytes)) as BuiltPresentation;

    const seaEntries = mapData.territories.filter((t) => entryKind(t) === 'sea');
    const totalBytes =
      pkg.files['map.json'].byteLength +
      presBytes.byteLength +
      pkg.files['ids.png'].byteLength +
      (flagUpload?.atlas.byteLength ?? 0);

    const panel = h('main', 'import-panel', host);
    const layout = h('div', 'conv-prev-layout', panel);

    const mapCol = h('section', 'conv-prev-map', layout);
    const mapHead = h('div', 'conv-prev-head', mapCol);
    h('span', 'import-section-label', mapHead).textContent = STRINGS.convPreviewTitle;

    const canvasBox = h('div', 'conv-canvas-box', mapCol);
    const canvas = h('canvas', '', canvasBox) as HTMLCanvasElement;
    canvas.width = PREVIEW_W;
    canvas.height = PREVIEW_H;

    const mapFoot = h('div', 'conv-prev-head conv-prev-foot', mapCol);
    mapFoot.hidden = seaEntries.length === 0;
    const seaInfo = h('span', 'import-field-hint', mapFoot);
    seaInfo.textContent = STRINGS.convPreviewSeaHint;

    const side = h('aside', 'conv-prev-side', layout);
    h('h2', 'conv-card-h2', side).textContent = deps.state.mapName;

    const stats = h('div', 'conv-stat-grid hud-num', side);
    for (const [k, v] of [
      [STRINGS.convStatTerritories, String(pkg.territories)],
      [STRINGS.convStatFactions, String(pkg.factions)],
      [STRINGS.convStatSeas, String(seaEntries.length)],
      [STRINGS.convStatSize, formatBytes(totalBytes)],
    ] as const) {
      const sc = h('div', 'conv-stat-card', stats);
      h('span', 'conv-stat-k', sc).textContent = k;
      h('span', 'conv-stat-v', sc).textContent = v;
    }

    if (pkg.warnings.length > 0) {
      const noticeBox = h('div', 'conv-notice-box', side);
      noticeBox.setAttribute('role', 'status');
      h('div', 'conv-notice-title', noticeBox).textContent = STRINGS.convNoticesTitle;
      const ul = h('ul', 'conv-notice-list', noticeBox);
      for (const w of pkg.warnings) {
        h('li', '', ul).textContent = viewerWarningText(w);
      }
    }

    h('div', 'conv-quota-line', side).textContent = STRINGS.convQuotaNote;

    const uploadErrBox = h('div', 'import-alert', side);
    uploadErrBox.setAttribute('role', 'alert');
    uploadErrBox.hidden = true;

    const actions = h('div', 'conv-prev-actions', side);
    const uploadLabel = deps.reimportMapId !== undefined ? STRINGS.convReuploadBtn : STRINGS.convUploadBtn;
    const doUpload = (): void => {
      uploadBtn.disabled = true;
      backBtn.disabled = true;
      uploadBtn.textContent = STRINGS.convUploading;
      uploadErrBox.hidden = true;
      const files: { name: string; bytes: Uint8Array }[] = [
        { name: 'map.json', bytes: pkg.files['map.json'] },
        { name: 'ids.png', bytes: pkg.files['ids.png'] },
        { name: 'presentation.json', bytes: presBytes },
      ];
      if (flagUpload !== undefined) {
        files.push({ name: 'flags.png', bytes: flagUpload.atlas });
        files.push({ name: 'provenance.json', bytes: flagUpload.provenance });
      }
      const name = deps.state.mapName.trim();
      const req =
        deps.reimportMapId !== undefined
          ? deps.net.uploadOwnMapVersion(deps.reimportMapId, name, files)
          : deps.net.uploadOwnMap(name, files);
      void req.then((res) => {
        uploadBtn.disabled = false;
        backBtn.disabled = false;
        uploadBtn.textContent = uploadLabel;
        if (!res.ok) {
          const items = uploadFailureItems(res.outcome, res.items, res.retryAfter);
          renderErrors(STRINGS.convUploadErrTitle, items, {
            canRetryUpload: () => renderPreview(pkg, flagUpload),
            uncertain: isUncertainUploadOutcome(res.outcome),
          });
          return;
        }
        deps.onUploaded(res.value);
      });
    };

    const uploadBtn = button(actions, uploadLabel, doUpload, 'hud-btn primary');
    const backBtn = button(actions, STRINGS.convBackPrepare, deps.onBackPrepare);

    // Decode ids.png locally into a clickable preview canvas.
    void paintConvertedPreview(canvas, pkg.files['ids.png'], mapData, pres, seaInfo);
  };

  const progress = renderProgress();
  void deps.session
    .run(
      {
        job: 'convert',
        file: deps.file,
        name: deps.file.name,
        curation: curationJson(deps.state),
      },
      (stage) => {
        if (!cancelled) progress.update(stage);
      },
    )
    .then(async (res) => {
      if (cancelled) return;
      if (!res.ok) {
        renderErrors(STRINGS.convErrTitle, jobFailureItems(res));
        return;
      }
      const pkg = res.package;
      const flagEntries = deps.flags;
      if (flagEntries === undefined || flagEntries.size === 0) {
        // FR-984: flagless maps send no atlas and no provenance manifest.
        renderPreview(pkg);
        return;
      }
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      const pres = JSON.parse(decoder.decode(pkg.files['presentation.json'])) as BuiltPresentation & {
        flags?: unknown;
        factions: Array<BuiltPresentation['factions'][number] & { flag?: number }>;
      };
      const nameToEntry = new Map<string, PreparedFlagEntry>();
      for (const f of deps.state.factions) {
        const entry = flagEntries.get(f.key);
        if (entry !== undefined && isFlagEntryValid(entry)) {
          nameToEntry.set(f.name, entry);
        }
      }
      const inputs: { key: string; bytes: Uint8Array }[] = [];
      const entryById = new Map<string, PreparedFlagEntry>();
      const factionFlagId = new Map<number, string>();
      for (const pf of pres.factions) {
        if (pf.name === undefined) continue;
        const entry = nameToEntry.get(pf.name);
        if (entry === undefined) continue;
        factionFlagId.set(pf.id, entry.id);
        if (!entryById.has(entry.id)) {
          entryById.set(entry.id, entry);
          inputs.push({ key: entry.id, bytes: entry.cell.bytes });
        }
      }
      if (inputs.length === 0) {
        // FR-984: if no flagged faction matched the converted map, omit atlas and manifest.
        renderPreview(pkg);
        return;
      }
      const packed = await deps.session.run({ job: 'flag-atlas', flags: inputs });
      if (cancelled) return;
      if (!packed.ok) {
        renderErrors(
          STRINGS.convErrTitle,
          packed.errors.map((e) => ({ title: STRINGS.flagErrAtlasEncodeTitle, detail: e.kind })),
        );
        return;
      }
      const slotById = new Map(packed.atlas.slots.map((s) => [s.key, s]));
      const provEntries: FlagProvenanceEntry[] = [];
      for (const s of packed.atlas.slots) {
        const entry = entryById.get(s.key);
        if (entry === undefined || !isFlagEntryValid({ ...entry, cell: { bytes: entry.cell.bytes, sha256: s.cellSha256 } })) {
          renderErrors(STRINGS.convErrTitle, [
            { title: STRINGS.flagErrInvalidCellTitle, detail: STRINGS.flagErrInvalidCellDetail },
          ]);
          return;
        }
        provEntries.push({
          slot: s.slot,
          cellSha256: s.cellSha256,
          ...entry.provenance,
        });
      }
      const nextPres = {
        ...pres,
        flags: packed.atlas.descriptor,
        factions: pres.factions.map((pf) => {
          const fid = factionFlagId.get(pf.id);
          const slotInfo = fid === undefined ? undefined : slotById.get(fid);
          return slotInfo === undefined ? pf : { ...pf, flag: slotInfo.slot };
        }),
      };
      const manifest: FlagProvenance = {
        atlasSha256: packed.atlas.descriptor.sha256,
        flags: provEntries,
      };
      renderPreview(pkg, {
        atlas: packed.atlas.bytes,
        provenance: encoder.encode(JSON.stringify(manifest)),
        presentation: encoder.encode(JSON.stringify(nextPres)),
      });
    })
    .catch(() => {
      if (cancelled) return;
      renderErrors(STRINGS.convErrTitle, [
        { title: STRINGS.flagErrAtlasEncodeTitle, detail: STRINGS.flagErrAtlasEncodeDetail },
      ]);
    });
}

async function paintConvertedPreview(
  canvas: HTMLCanvasElement,
  pngBytes: Uint8Array,
  mapData: MapData,
  pres: BuiltPresentation,
  seaInfo: HTMLElement,
): Promise<void> {
  if (typeof createImageBitmap !== 'function') return;
  let bitmap: ImageBitmap | undefined;
  try {
    const blob = new Blob([pngBytes.buffer as ArrayBuffer], { type: 'image/png' });
    bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    return;
  }

  const ids = new Uint32Array(PREVIEW_W * PREVIEW_H);
  try {
    const tmp = document.createElement('canvas');
    tmp.width = PREVIEW_W;
    tmp.height = PREVIEW_H;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    if (tctx === null) return;
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(bitmap, 0, 0, PREVIEW_W, PREVIEW_H);
    const raw = tctx.getImageData(0, 0, PREVIEW_W, PREVIEW_H).data;
    for (let i = 0; i < ids.length; i++) {
      ids[i] = (raw[i * 4]! << 16) | (raw[i * 4 + 1]! << 8) | raw[i * 4 + 2]!;
    }
  } finally {
    bitmap.close();
  }

  const entryById = new Map(mapData.territories.map((t) => [t.id, t]));
  const terrName = new Map(pres.territories.map((t) => [t.id, t.name]));
  const facColor = new Map(pres.factions.map((f) => [f.id, hexRgb(f.color ?? '#7a7265')]));
  const seaIdxById = new Map<number, number>();
  let seaIdx = 0;
  for (const t of mapData.territories) {
    if (entryKind(t) === 'sea') seaIdxById.set(t.id, seaIdx++);
  }

  let selectedSeaId = -1;
  const paint = (): void => {
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    const img = ctx.createImageData(PREVIEW_W, PREVIEW_H);
    const out = img.data;
    const seaNeighbors =
      selectedSeaId > 0 ? new Set(entryById.get(selectedSeaId)?.neighbors ?? []) : undefined;

    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      let col: [number, number, number];
      if (id === 0) {
        col = [36, 31, 26];
      } else {
        const entry = entryById.get(id);
        if (entry === undefined) {
          col = [36, 31, 26];
        } else if (entryKind(entry) === 'sea') {
          const idx = seaIdxById.get(id) ?? 0;
          col = id === selectedSeaId ? [196, 160, 86] : SEA_TINTS[idx % SEA_TINTS.length]!;
        } else {
          const base = facColor.get((entry as { owner: number }).owner) ?? [120, 112, 98];
          if (seaNeighbors !== undefined) {
            col = seaNeighbors.has(id)
              ? [Math.min(255, base[0] + 32), Math.min(255, base[1] + 28), Math.min(255, base[2] + 18)]
              : [Math.round(base[0] * 0.6), Math.round(base[1] * 0.6), Math.round(base[2] * 0.6)];
          } else {
            col = base;
          }
        }
        const x = i % PREVIEW_W;
        const r = i + 1;
        const b = i + PREVIEW_W;
        if ((x < PREVIEW_W - 1 && ids[r] !== id) || (b < ids.length && ids[b] !== id)) {
          col = [Math.round(col[0] * 0.55), Math.round(col[1] * 0.55), Math.round(col[2] * 0.55)];
        }
      }
      out[i * 4] = col[0];
      out[i * 4 + 1] = col[1];
      out[i * 4 + 2] = col[2];
      out[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };

  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(PREVIEW_W - 1, Math.floor(((e.clientX - r.left) / r.width) * PREVIEW_W)));
    const y = Math.max(0, Math.min(PREVIEW_H - 1, Math.floor(((e.clientY - r.top) / r.height) * PREVIEW_H)));
    const id = ids[y * PREVIEW_W + x]!;
    if (!seaIdxById.has(id)) return;
    selectedSeaId = selectedSeaId === id ? -1 : id;
    if (selectedSeaId < 0) {
      seaInfo.textContent = STRINGS.convPreviewSeaHint;
    } else {
      const seaName = terrName.get(selectedSeaId) ?? String(selectedSeaId);
      const landNames = (entryById.get(selectedSeaId)?.neighbors ?? [])
        .filter((nid) => {
          const e = entryById.get(nid);
          return e !== undefined && entryKind(e) === 'land';
        })
        .map((nid) => terrName.get(nid) ?? String(nid));
      if (landNames.length === 0) {
        seaInfo.textContent = fillTemplate(STRINGS.convPreviewSeaEmpty, { name: seaName });
      } else {
        const shown =
          landNames.length > 5
            ? `${landNames.slice(0, 5).join(', ')} (+${landNames.length - 5})`
            : landNames.join(', ');
        seaInfo.textContent = fillTemplate(STRINGS.convPreviewSeaSelected, { name: seaName, names: shown });
      }
    }
    paint();
  });

  paint();
}
