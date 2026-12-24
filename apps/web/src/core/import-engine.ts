// Spec 052 FR-956, FR-957, FR-961: the work of the import worker, over the importer the command uses. Imported only by the
// worker's entry (and by tests): it is what makes the lazy chunk. It reads the given file and posts; it sends nothing
// anywhere.
import {
  encodePackage,
  convertMap,
  parseCuration,
  planCuration,
  readSource,
  rotateContextBytes,
  summariseSource,
  usedProperties,
  viewerLimits,
  type Curation,
  type ImportError,
  type ImportStage,
  type ReadSource,
} from '@mbrg/build-map/importer';
import { ringsOf, toleranceOf } from './import-geometry';
import { checkBrowserCuration } from './import-curation';
import {
  BROWSER_CAPS,
  looksLikeImage,
  refuseFile,
  type ConvertResult,
  type InspectResult,
  type JobFailure,
  type JobMessage,
  type JobRequest,
  type PreparedMap,
  type PrepareResult,
} from './import-messages';

type Post = (message: JobMessage, transfer?: ArrayBuffer[]) => void;

const caps = { features: BROWSER_CAPS.features, positions: BROWSER_CAPS.positions };

const failed = (stage: ImportStage, errors: readonly ImportError[]): JobFailure => ({ ok: false, problem: 'import', stage, errors: [...errors] });

async function bytesOf(request: JobRequest): Promise<Uint8Array | JobFailure> {
  const refused = refuseFile({ name: request.name, size: request.file.size, type: request.file.type });
  if (refused !== undefined) return refused;
  const bytes = new Uint8Array(await request.file.arrayBuffer());
  return looksLikeImage(bytes) ? { ok: false, problem: 'image-not-supported' } : bytes;
}

/** The curation text of a request, checked; members the browser form never writes are refused (FR-958). Library maps may carry one context. */
function curationOf(text: string, allowContext = false): Curation | JobFailure {
  const parsed = parseCuration(new TextEncoder().encode(text), 'curation.json');
  if (!parsed.ok) return failed('curation', parsed.errors);
  const check = checkBrowserCuration(parsed.value, allowContext);
  if (check.errors.length > 0) return failed('curation', check.errors);
  if (check.sideTooLarge !== undefined) return { ok: false, problem: 'side-too-large', ...check.sideTooLarge };
  return parsed.value;
}

async function contextOf(request: JobRequest & { job: 'convert' }, curation: Curation): Promise<{ name: string; bytes: Uint8Array }[] | JobFailure> {
  if (curation.context.length === 0) return [];
  const file = request.context;
  if (file === undefined) return failed('curation', [{ kind: 'invalid-curation', path: 'context' }]);
  if (file.size > BROWSER_CAPS.bytes) return { ok: false, problem: 'file-too-large', bytes: file.size, cap: BROWSER_CAPS.bytes };
  const raw = new Uint8Array(await file.arrayBuffer());
  if (request.contextRotation === undefined) return [{ name: curation.context[0]!, bytes: raw }];
  const rotated = rotateContextBytes(raw, request.contextRotation, curation.context[0]!);
  if (!rotated.ok) return failed('sources', rotated.errors);
  return [{ name: curation.context[0]!, bytes: rotated.value }];
}

function sourceOf(name: string, bytes: Uint8Array, used: string[]): ReadSource | JobFailure {
  const read = readSource({ file: name, bytes, usedProperties: used }, { usedProperties: [], caps });
  return read.ok ? read.value : failed('sources', read.errors);
}

async function inspect(request: JobRequest, post: Post): Promise<InspectResult> {
  post({ type: 'stage', stage: 'reading' });
  const bytes = await bytesOf(request);
  if (!(bytes instanceof Uint8Array)) return bytes;
  post({ type: 'stage', stage: 'sources' });
  const source = sourceOf(request.name, bytes, []);
  return 'ok' in source ? source : { ok: true, summary: summariseSource(source) };
}

const folded = (text: string): string => text.normalize('NFC').toLowerCase();

/** FR-958: people write the names of the zones they leave out; every entry that is no key becomes the keys of the zones so named. */
function excludedKeys(exclude: readonly string[], units: readonly { key: string; sourceName: string | undefined }[]): string[] {
  const keys = new Set(units.map((u) => u.key));
  const out = exclude.flatMap((entry) => {
    if (keys.has(entry)) return [entry];
    const named = units.filter((u) => u.sourceName !== undefined && folded(u.sourceName) === folded(entry)).map((u) => u.key);
    return named.length > 0 ? named : [entry];
  });
  return [...new Set(out)];
}

async function prepare(request: JobRequest & { job: 'prepare' }, post: Post): Promise<PrepareResult> {
  post({ type: 'stage', stage: 'reading' });
  const curation = curationOf(request.curation);
  if ('ok' in curation) return curation;
  const bytes = await bytesOf(request);
  if (!(bytes instanceof Uint8Array)) return bytes;
  post({ type: 'stage', stage: 'sources' });
  const source = sourceOf(request.name, bytes, usedProperties(curation));
  if ('ok' in source) return source;
  post({ type: 'stage', stage: 'curation' });
  let planned = planCuration(source.features, curation);
  const { selected, other } = planned.plan.selection;
  const exclude = excludedKeys(curation.exclude, [...selected, ...other]);
  const renamed = exclude.join('\n') !== curation.exclude.join('\n');
  if (renamed) planned = planCuration(source.features, { ...curation, exclude });
  const { plan, errors } = planned;
  const tolerance = toleranceOf(source.extent);
  const prepared: PreparedMap = {
    territories: plan.territories.map((t) => {
      const faction = plan.factionOf.get(t.key);
      return {
        key: t.key,
        type: t.kind,
        ...(t.name === undefined ? {} : { name: t.name }),
        units: t.units.map((u) => u.key),
        ...(faction === undefined ? {} : { faction }),
        rings: ringsOf(t.units.flatMap((u) => u.polygons), tolerance),
      };
    }),
    factions: plan.factions,
    other: ringsOf(plan.selection.other.flatMap((u) => u.polygons), tolerance),
    extent: source.extent,
    ...(renamed ? { exclude } : {}),
    errors,
  };
  return { ok: true, prepared };
}

async function convert(request: JobRequest & { job: 'convert' }, post: Post): Promise<ConvertResult> {
  post({ type: 'stage', stage: 'reading' });
  const curation = curationOf(request.curation, request.context !== undefined);
  if ('ok' in curation) return curation;
  const contexts = await contextOf(request, curation);
  if (!Array.isArray(contexts)) return contexts;
  const bytes = await bytesOf(request);
  if (!(bytes instanceof Uint8Array)) return bytes;
  const converted = convertMap({
    curation,
    primary: { file: request.name, bytes },
    context: contexts.map((c) => ({ file: c.name, bytes: c.bytes })),
    caps,
    onStage: (stage) => post({ type: 'stage', stage }),
  });
  if (!converted.ok) return failed(converted.stage, converted.errors);
  post({ type: 'stage', stage: 'encoding' });
  // Spec 052 FR-987: the code of a library source goes into the presentation data; without one the bytes are as before.
  const named = request.source === undefined ? converted : { ...converted, presentation: { ...converted.presentation, source: request.source } };
  const encoded = await encodePackage(named);
  if (!encoded.ok) return failed(encoded.stage, encoded.errors);
  const { map, presentation, width, height, details } = converted;
  const entries = details.numbering.land.length + details.numbering.sea.length;
  return {
    ok: true,
    package: {
      files: { 'map.json': encoded.files.map, 'presentation.json': encoded.files.presentation, 'ids.png': encoded.files.image },
      width,
      height,
      territories: map.territories.length,
      factions: details.numbering.factions.length,
      warnings: viewerLimits(map, presentation, width, height, entries, details.numbering.factions).warnings,
    },
  };
}

/** The buffers a result hands over instead of copying. */
function transfersOf(result: InspectResult | PrepareResult | ConvertResult): ArrayBuffer[] {
  if (!result.ok) return [];
  if ('package' in result) return Object.values(result.package.files).map((bytes) => bytes.buffer as ArrayBuffer);
  if (!('prepared' in result)) return [];
  const { territories, other } = result.prepared;
  return [...territories.flatMap((t) => t.rings), ...other].map((ring) => ring.buffer as ArrayBuffer);
}

/** Does one job and posts its stages and its result. It never throws: an unexpected fault is `worker-failed`. */
export async function runJob(request: JobRequest, post: Post): Promise<void> {
  let result: InspectResult | PrepareResult | ConvertResult;
  try {
    result = await (request.job === 'inspect' ? inspect(request, post) : request.job === 'prepare' ? prepare(request, post) : convert(request, post));
  } catch {
    result = { ok: false, problem: 'worker-failed' };
  }
  post({ type: 'done', result }, transfersOf(result));
}
