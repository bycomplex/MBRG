// The capture scene (spec 038 FR-713 to FR-716, NFR-187): the viewer drawn once for the bot's screenshot, with no interface, a fixed
// camera given by the address, no animation and no stream. It reads through `loadCapture` (which refuses a round that is not applied),
// draws the state after round k and then tells the page's state to the capturing browser: `data-capture` on the document element is
// "ready" once the frame is complete (map, labels, marks) or "error" when the match or the round cannot be shown.
import type { MapData, PresentationData, Rgb } from '@mbrg/shared';
import { annexationBox, captionOf, captureCamera, captureMarksOf, finalCamera, roundFrame, winnerCaptionOf } from '../core/capture';
import type { CaptureRequest } from '../core/capture';
import type { FlagBounds } from '../core/flags';
import { checkCapabilities, checkCounts } from '../core/capabilities';
import type { Camera } from '../core/camera';
import { assignFactionColors } from '../core/colors';
import { factionIndexOf } from '../core/entries';
import type { EntryIndex } from '../core/entries';
import { ownersOf } from '../core/live-rounds';
import { mapSourceOf } from '../core/map-source';
import { presentationIn } from '../core/map-names';
import { awaitEnglishNames } from './map-names';
import { currentLanguage } from '../core/strings';
import { checkPackage, parsePackage } from '../core/package';
import type { PieceIndex } from '../core/regions';
import type { Box } from '../core/tour-camera';
import { THEME } from '../core/theme';
import { probeCapabilities } from '../render/renderer';
import { buildCaption, buildWinnerCaption } from './capture-caption';
import { loadCapture, readCaptureAtlas } from './capture-load';
import { prepareFlagAtlas } from './flag-image';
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
  const net = createLiveNet({ base: pageServerOrigin(), fetch: fetch.bind(globalThis) });
  const data = await loadCapture(net, request);
  if (!data.ok) return false;
  const decoder = new TextDecoder('utf-8');
  const font = ensureMapFont();
  const lang = currentLanguage();
  const source = mapSourceOf(data.match);
  const namesPromise = lang === 'en' && !('matchId' in source) ? (net.readMapNames?.(source) ?? Promise.resolve(undefined)) : Promise.resolve(undefined);
  const parsed = await parsePackage({ map: decoder.decode(data.files['map.json']), presentation: decoder.decode(data.files['presentation.json']), image: data.files['ids.png'] }, inflate);
  if (!parsed.ok) return false;
  const pkg = parsed.value;
  if (checkPackage(pkg.map, pkg.presentation, pkg.width, pkg.height, pkg.values).length > 0) return false;
  const map = pkg.map as MapData;
  const namesFile = lang === 'en' && !('matchId' in source) ? await awaitEnglishNames(namesPromise) : undefined;
  const presentation = presentationIn(pkg.presentation as PresentationData, lang, namesFile);
  if (checkCounts(map).length > 0) return false;
  if (checkCapabilities(probeCapabilities(), pkg.width, pkg.height).length > 0) return false;
  await font;
  const colors = assignFactionColors(map, presentation, THEME);
  if (!colors.ok) return false;
  // Spec 050 FR-927: the flag atlas once, only for a round capture of round >= 1 of a flagged map; the decode finishes before
  // the frame is painted so it never competes with the two rAF of `painted()` under SwiftShader, and a failure draws without it.
  const atlas = await readCaptureAtlas(net, request, mapSourceOf(data.match), presentation);
  const preparedAtlas = atlas === undefined ? undefined : await prepareFlagAtlas(atlas);
  const atlasUrl = preparedAtlas?.url;
  const atlasBounds = preparedAtlas?.bounds;
  const owners = ownersOf(data.state.owners);
  const winner = request.frame === 'final' ? data.match.winner : undefined;
  if (request.frame === 'final' && winner === undefined) return false;
  const absorber = data.record === undefined ? undefined : factionIndexOf(map).get(data.record.absorber);
  const marks = captureMarksOf(request.frame, request.round, absorber);
  const area = { width: canvas.clientWidth, height: canvas.clientHeight };
  // Spec 042: a round capture outlines the land annexed in the round (the record's `transferred`) and names who annexed whom.
  const round = request.frame === 'round' && data.record !== undefined ? data.record : undefined;
  const annexedIds = round?.transferred ?? [];
  // The round frame holds the annexed land and the absorber's land around it (FR-761); without annexed land in the map, the frame of 039.
  const cameraFor = (index: EntryIndex, pieces: PieceIndex): Camera => {
    let frame: { readonly box: Box | undefined; readonly minWidth: number } | undefined;
    if (request.frame === 'final') {
      const wanted = new Set<number>();
      for (const territory of owners.keys()) {
        const entry = index.indexOf.get(territory);
        if (entry !== undefined && index.fills[entry] === 'land') wanted.add(entry);
      }
      return finalCamera(annexationBox(index.cells, index.width, index.height, wanted), { w: pkg.width, h: pkg.height }, area);
    }
    if (round !== undefined) {
      const wanted = new Set<number>();
      for (const [territory, faction] of owners) {
        const entry = index.indexOf.get(territory);
        if (faction === round.absorber && entry !== undefined) wanted.add(entry);
      }
      const moved = new Set<number>();
      for (const id of annexedIds) {
        const entry = index.indexOf.get(id);
        if (entry !== undefined) moved.add(entry);
      }
      frame = roundFrame(pieces, moved, wanted, pkg.width);
    }
    return captureCamera(request.frame, frame?.box, { w: pkg.width, h: pkg.height }, area, frame?.minWidth);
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
    start: {
      round: request.round,
      owners,
      cameraFor,
      layoutForCamera: true,
      factionLabelsOnly: true,
      ...(marks === undefined ? {} : { marks }),
      ...(round === undefined ? {} : { annexedIds, quietNames: true }),
    },
  });
  view.paint(0);
  if (round !== undefined) {
    const nameOf = (id: number): string => presentation.factions.find((f) => f.id === id)?.name ?? '';
    addCaption(captionOf(nameOf(round.absorber), nameOf(round.eliminated)), round, colors.value, atlasUrl, atlasBounds, presentation);
  }
  if (request.frame === 'final' && winner !== undefined) {
    const winnerName = presentation.factions.find((f) => f.id === winner)?.name ?? '';
    addWinnerCaption(winnerCaptionOf(winnerName), winner, colors.value, atlasUrl, atlasBounds, presentation);
  }
  await painted();
  return true;
}

/** Spec 042 FR-765, spec 050 FR-927: the caption bar over the foot of the image, with the flags of both factions on flagged maps. */
function addCaption(
  parts: ReturnType<typeof captionOf>,
  round: { readonly absorber: number; readonly eliminated: number },
  colors: ReadonlyMap<number, Rgb>,
  atlasUrl: string | undefined,
  atlasBounds: readonly FlagBounds[] | undefined,
  presentation: PresentationData,
): void {
  const descriptor = presentation.flags;
  const bar = buildCaption({
    parts,
    absorberId: round.absorber,
    annexedId: round.eliminated,
    absorberRgb: colors.get(round.absorber) ?? [255, 255, 255],
    annexedRgb: colors.get(round.eliminated) ?? [255, 255, 255],
    flags: descriptor === undefined ? undefined : { presentation, descriptor, atlasUrl, bounds: atlasBounds },
  });
  document.body.appendChild(bar);
}

/** The caption bar of the finished match: the winner's flag or swatch, their name and that they win the match. */
function addWinnerCaption(
  parts: ReturnType<typeof winnerCaptionOf>,
  winnerId: number,
  colors: ReadonlyMap<number, Rgb>,
  atlasUrl: string | undefined,
  atlasBounds: readonly FlagBounds[] | undefined,
  presentation: PresentationData,
): void {
  const descriptor = presentation.flags;
  const bar = buildWinnerCaption({
    parts,
    winnerId,
    winnerRgb: colors.get(winnerId) ?? [255, 255, 255],
    flags: descriptor === undefined ? undefined : { presentation, descriptor, atlasUrl, bounds: atlasBounds },
  });
  document.body.appendChild(bar);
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
