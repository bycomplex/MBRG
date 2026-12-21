// Synthetic map packages and upload frames for the user-map tests (spec 052). A grid of square cells, one territory each:
// the id image, map.json and presentation.json agree by construction (4-adjacent cells touch, nothing else does).
import { deflateSync } from 'node:zlib';
import { encodeUpload } from '@mbrg/protocol';
import type { UploadFile } from '@mbrg/protocol';
import { concat, ihdr, chunk, SIGNATURE } from '../../../../packages/shared/test/helpers/png-files';

export interface GridOptions {
  readonly cols: number;
  readonly rows: number;
  /** Side of a cell, in pixels: the image is `cols * cell` by `rows * cell`. */
  readonly cell: number;
  /** How many factions share the territories (default 2). */
  readonly factions?: number;
}

export interface GridPackage {
  readonly map: Uint8Array;
  readonly ids: Uint8Array;
  readonly presentation: Uint8Array;
  readonly territories: number;
  readonly side: { readonly width: number; readonly height: number };
}

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The id image of a grid: RGB, filter 0, row `y` repeats the scanline of its cell row. */
export function gridIdPng(cols: number, rows: number, cell: number): Uint8Array {
  const width = cols * cell;
  const height = rows * cell;
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let r = 0; r < rows; r++) {
    const first = r * cell * stride;
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c + 1;
      for (let x = c * cell; x < (c + 1) * cell; x++) {
        raw[first + 1 + x * 3] = (id >> 16) & 255;
        raw[first + 2 + x * 3] = (id >> 8) & 255;
        raw[first + 3 + x * 3] = id & 255;
      }
    }
    for (let y = 1; y < cell; y++) raw.copyWithin((r * cell + y) * stride, first, first + stride);
  }
  return concat([SIGNATURE, ihdr(width, height, 2), chunk('IDAT', new Uint8Array(deflateSync(raw, { level: 1 }))), chunk('IEND', new Uint8Array(0))]);
}

export function gridPackage(options: GridOptions): GridPackage {
  const { cols, rows, cell } = options;
  const factions = options.factions ?? 2;
  const territories = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const neighbors: number[] = [];
      if (r > 0) neighbors.push((r - 1) * cols + c + 1);
      if (c > 0) neighbors.push(r * cols + c);
      if (c < cols - 1) neighbors.push(r * cols + c + 2);
      if (r < rows - 1) neighbors.push((r + 1) * cols + c + 1);
      territories.push({ id: r * cols + c + 1, owner: ((r * cols + c) % factions) + 1, neighbors });
    }
  }
  const presentation = {
    factions: Array.from({ length: factions }, (_, i) => ({ id: i + 1, name: `Faction ${i + 1}` })),
    territories: territories.map((t) => ({ id: t.id, name: `Cell ${t.id}` })),
  };
  return {
    map: bytesOf(JSON.stringify({ territories })),
    ids: gridIdPng(cols, rows, cell),
    presentation: bytesOf(JSON.stringify(presentation)),
    territories: territories.length,
    side: { width: cols * cell, height: rows * cell },
  };
}

/** The upload frame of a package (only the files given are carried). */
export function frameOf(pkg: Pick<GridPackage, 'map' | 'ids' | 'presentation'>, name = 'Test map', extra: readonly UploadFile[] = []): Uint8Array {
  return encodeUpload(name, [
    { name: 'map.json', bytes: pkg.map },
    { name: 'ids.png', bytes: pkg.ids },
    { name: 'presentation.json', bytes: pkg.presentation },
    ...extra,
  ]);
}

export { bytesOf };

// ---- a validator for the HTTP tests: the very code of the child, run in this process (fast), with hooks for the odd cases ----
import type { PackageValidator, ValidationJob, ValidationOutcome } from '../../src/service/package-validator';
import { runJob } from '../../src/service/validator-child';

export interface InProcessValidator extends PackageValidator {
  /** Jobs seen, in order. */
  readonly jobs: ValidationJob[];
  /** What the next jobs answer instead of validating (consumed in order). */
  readonly answers: ValidationOutcome[];
  /** When set, a job waits for it before it answers (to hold an upload in flight). */
  gate: Promise<void> | undefined;
  /** What `load()` reports. */
  busy: boolean;
}

export function inProcessValidator(): InProcessValidator {
  const self: InProcessValidator = {
    jobs: [],
    answers: [],
    gate: undefined,
    busy: false,
    async validate(job) {
      self.jobs.push(job);
      if (self.gate !== undefined) await self.gate;
      const forced = self.answers.shift();
      if (forced !== undefined) return forced;
      try {
        const reply = await runJob(job);
        return reply as ValidationOutcome;
      } catch {
        return { ok: false, kind: 'unavailable' };
      }
    },
    load: () => (self.busy ? { running: 1, waiting: 4 } : { running: 0, waiting: 0 }),
    close: async () => undefined,
  };
  return self;
}
