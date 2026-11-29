// The capture scene (spec 038 FR-713 to FR-716, NFR-187): the viewer drawn once for the bot's screenshot, with no interface, a fixed
// camera given by the address, no animation and no stream. It reads through `loadCapture` (which refuses a round that is not applied),
// draws the state after round k and then tells the page's state to the capturing browser: `data-capture` on the document element is
// "ready" once the frame is complete (map, labels, marks) or "error" when the match or the round cannot be shown.
import type { MapData, PresentationData } from '@mbrg/shared';
import { ANNEX_MIN_WIDTH, ANNEX_REACH, annexationFrameBox, captureCamera, captureMarks, mainAnnexationBox } from '../core/capture';
import type { CaptureRequest } from '../core/capture';
import { checkCapabilities, checkCounts } from '../core/capabilities';
import type { Camera } from '../core/camera';
import { assignFactionColors } from '../core/colors';
import { factionColorList, factionIndexOf, ownerTable } from '../core/entries';
import type { EntryIndex } from '../core/entries';
import { ownersOf } from '../core/live-rounds';
import { checkPackage, parsePackage } from '../core/package';
import type { PieceIndex } from '../core/regions';
import { THEME } from '../core/theme';
import { probeCapabilities } from '../render/renderer';
import { loadCapture } from './capture-load';
import { pageServerOrigin } from './live-config';
import { createLiveNet } from './live-net';
import { createFrameLoop } from './frame-loop';
import { ensureMapFont } from './map-font';
import { createMapView } from './map-view';

/** Inflates a zlib stream with the platform decompressor. */
async function inflate(zlib: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Two frames of the frame loop: whatever was drawn is on screen when the signal is raised. */
const painted = (): Promise<void> =>
  new Promise((resolve) => {
    let left = 2;
    const loop = createFrameLoop(() => {
      left -= 1;
      if (left > 0) return true;
      resolve();
      return false;
    });
    loop.request();
  });

async function draw(request: CaptureRequest): Promise<boolean> {
  const canvas = document.getElementById('map') as HTMLCanvasElement;
  const labelCanvas = document.getElementById('labels') as HTMLCanvasElement;
  const data = await loadCapture(createLiveNet({ base: pageServerOrigin(), fetch: fetch.bind(globalThis) }), request);
  if (!data.ok) return false;
  const decoder = new TextDecoder('utf-8');
  const font = ensureMapFont();
  const parsed = await parsePackage({ map: decoder.decode(data.files['map.json']), presentation: decoder.decode(data.files['presentation.json']), image: data.files['ids.png'] }, inflate);
  if (!parsed.ok) return false;
  const pkg = parsed.value;
  if (checkPackage(pkg.map, pkg.presentation, pkg.width, pkg.height, pkg.values).length > 0) return false;
  const map = pkg.map as MapData;
  const presentation = pkg.presentation as PresentationData;
  if (checkCounts(map).length > 0) return false;
  if (checkCapabilities(probeCapabilities(), pkg.width, pkg.height, map.territories.length + 1, presentation.factions.length + 1).length > 0) return false;
  await font;
  const colors = assignFactionColors(map, presentation, THEME);
  if (!colors.ok) return false;
  const owners = ownersOf(data.state.owners);
  const absorber = data.record === undefined ? undefined : factionIndexOf(map).get(data.record.absorber);
  const marks = captureMarks(request.round, absorber);
  const area = { width: canvas.clientWidth, height: canvas.clientHeight };
  // PROTOTYPE (spec 042): ?style=a|b|c picks the option shown; the final build keeps one.
  const style = new URLSearchParams(location.search).get('style') ?? 'old';
  const annexedIds = style === 'old' ? [] : (data.record?.transferred ?? []);
  let annexed: ReadonlySet<number> | undefined;
  // The annexation frame holds the main pieces of the absorber after round k, excluding tiny distant outlier islands (FR-716, FR-732).
  const cameraFor = (index: EntryIndex, pieces: PieceIndex): Camera => {
    let box;
    let minWidth: number | undefined;
    if (request.frame === 'round' && data.record !== undefined) {
      const wanted = new Set<number>();
      for (const [territory, faction] of owners) {
        const entry = index.indexOf.get(territory);
        if (faction === data.record.absorber && entry !== undefined) wanted.add(entry);
      }
      if (style === 'old') {
        box = mainAnnexationBox(pieces, wanted);
      } else {
        const moved = new Set<number>();
        for (const id of annexedIds) {
          const entry = index.indexOf.get(id);
          if (entry !== undefined) moved.add(entry);
        }
        annexed = moved;
        box = annexationFrameBox(pieces, moved, wanted, ANNEX_REACH * pkg.width);
        minWidth = ANNEX_MIN_WIDTH;
      }
    }
    return captureCamera(request.frame, box, { w: pkg.width, h: pkg.height }, area, minWidth);
  };
  const view = createMapView({
    canvas,
    labelCanvas,
    map,
    presentation,
    width: pkg.width,
    height: pkg.height,
    values: pkg.values,
    colors: colors.value,
    viewport: area,
    start: { round: request.round, owners, cameraFor, layoutForCamera: true, factionLabelsOnly: true, ...(marks === undefined ? {} : { marks }), ...(style === 'old' ? {} : { annexedIds }) },
  });
  view.paint(0);
  if ((style === 'b' || style === 'c') && data.record !== undefined && request.frame === 'round') {
    const nameOf = (id: number): string => presentation.factions.find((f) => f.id === id)?.name ?? '';
    const lit = colors.value.get(data.record.absorber) ?? [255, 255, 255];
    addCaption(nameOf(data.record.absorber), nameOf(data.record.eliminated), lit);
    if (style === 'c') {
      const table = ownerTable(view.index, owners, factionIndexOf(map));
      addLocator(view, table, factionColorList(map, colors.value), annexed ?? new Set(), absorber ?? 0, area, { w: pkg.width, h: pkg.height });
    }
  }
  await painted();
  return true;
}

function addCaption(absorber: string, victim: string, lit: readonly number[]): void {
  const bar = document.createElement('div');
  bar.style.cssText =
    'position:absolute;left:0;right:0;bottom:0;height:68px;display:flex;align-items:center;justify-content:center;gap:16px;padding:0 32px;background:rgba(12,9,6,0.86);color:#fff;font:600 30px "Noto Sans",sans-serif;white-space:nowrap;overflow:hidden;';
  const swatch = document.createElement('span');
  swatch.style.cssText = `flex:none;width:26px;height:26px;border-radius:5px;border:3px solid #fff;background:rgb(${lit.join(',')});`;
  const name = (text: string): HTMLSpanElement => {
    const el = document.createElement('span');
    el.textContent = text;
    el.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;';
    return el;
  };
  const verb = document.createElement('span');
  verb.textContent = 'anexiona';
  verb.style.cssText = 'flex:none;font-weight:400;opacity:0.75;';
  bar.append(swatch, name(absorber), verb, name(victim));
  document.body.appendChild(bar);
}

function addLocator(
  view: ReturnType<typeof createMapView>,
  table: Uint16Array,
  colorList: readonly (readonly number[])[],
  annexed: ReadonlySet<number>,
  absorber: number,
  area: { width: number; height: number },
  image: { w: number; h: number },
): void {
  const mw = 320;
  const mh = Math.max(1, Math.round((mw * image.h) / image.w));
  const canvas = document.createElement('canvas');
  canvas.width = mw;
  canvas.height = mh;
  canvas.style.cssText = `position:absolute;right:20px;top:20px;width:${mw}px;height:${mh}px;border:2px solid rgba(255,255,255,0.7);background:#0c0906;`;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(mw, mh);
  const index = view.index;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const cell = index.cells[Math.floor((y * image.h) / mh) * image.w + Math.floor((x * image.w) / mw)]!;
      const kind = index.fills[cell];
      let rgb: readonly number[] = [12, 9, 6];
      if (kind === 'sea') rgb = [38, 52, 66];
      else if (kind === 'land') {
        const owner = table[cell] ?? 0;
        const base = colorList[owner] ?? [90, 90, 90];
        rgb = annexed.has(cell) ? [255, 255, 255] : owner === absorber ? base : base.map((c) => Math.round(c * 0.55));
      }
      const o = (y * mw + x) * 4;
      pixels.data[o] = rgb[0]!;
      pixels.data[o + 1] = rgb[1]!;
      pixels.data[o + 2] = rgb[2]!;
      pixels.data[o + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const cam = view.camera();
  const w = area.width / cam.scale;
  const h = area.height / cam.scale;
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#000';
  const rx = ((cam.x - w / 2) * mw) / image.w;
  const ry = ((cam.y - h / 2) * mh) / image.h;
  ctx.strokeRect(rx - 1, ry - 1, (w * mw) / image.w + 2, (h * mh) / image.h + 2);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#fff';
  ctx.strokeRect(rx, ry, (w * mw) / image.w, (h * mh) / image.h);
  document.body.appendChild(canvas);
}

/** Starts capture mode; `request` is absent when the address was not a valid capture address. */
export function startCapture(request: CaptureRequest | undefined): void {
  const raise = (state: 'ready' | 'error'): void => {
    document.documentElement.dataset.capture = state;
  };
  if (request === undefined) return raise('error');
  draw(request).then(
    (done) => raise(done ? 'ready' : 'error'),
    () => raise('error'),
  );
}
