// The built-in flag catalogues as data for the two places that need them (spec 052 FR-979, FR-982; spec 051 FR-931): the digests of
// every cell for the server, and the cells themselves for the viewer, both written as TypeScript (the viewer's build emits no `.png`
// or `.json`). Pure: manifest texts and PNG bytes come in, the two file texts come out. Regenerate with `npm run flag-catalogue -w @mbrg/build-map`.
import { sha256Hex } from '../importer/sha256';
import { pngRgbaCodec } from '../io/png-codec';

/** The committed catalogue folders under `data/`, in the order of the output, and the prefix of their ids. */
export const CATALOGUE_FOLDERS = [
  { folder: 'flags', group: 'world' },
  { folder: 'flags-1815', group: '1815' },
] as const;

export interface CatalogueInput {
  readonly group: 'world' | '1815';
  /** The text of the folder's `manifest.json`. */
  readonly manifest: string;
  /** The bytes of a PNG of the folder by its file name. */
  readonly png: (file: string) => Uint8Array;
}

interface ManifestFlag {
  readonly key: string;
  readonly name: string;
  readonly file: string;
  readonly source: string;
  readonly licence: string;
  readonly attribution: string;
}

const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const LICENCES: Readonly<Record<string, 'PD' | 'CC0'>> = { 'Public domain': 'PD', CC0: 'CC0', 'CC0 (own work)': 'CC0' };

export const DIGESTS_PATH = 'packages/shared/src/flag-catalogue-digests.ts';
export const DATA_PATH = 'apps/web/src/core/flag-catalogue-data.ts';

const HEADER = '// GENERATED from tools/build-map/data/flags and flags-1815 by `npm run flag-catalogue -w @mbrg/build-map`. Do not edit.\n';

/** A TypeScript literal of a value, in plain ASCII. */
const literal = (value: unknown): string => JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function generateFlagCatalogue(inputs: readonly CatalogueInput[]): { readonly digests: string; readonly data: string } {
  const cells: Record<'PD' | 'CC0', Set<string>> = { PD: new Set(), CC0: new Set() };
  const rows: string[] = [];
  for (const input of inputs) {
    const manifest = JSON.parse(input.manifest) as { flags: ManifestFlag[] };
    for (const flag of manifest.flags) {
      const licence = LICENCES[flag.licence];
      if (licence === undefined) throw new Error(`${flag.key}: licence "${flag.licence}" is not public domain or CC0`);
      const bytes = input.png(flag.file);
      const decoded = pngRgbaCodec.decode(bytes);
      if (!decoded.ok || decoded.value.width !== 64 || decoded.value.height !== 42) throw new Error(`${flag.key}: not a 64 x 42 PNG`);
      cells[licence].add(sha256Hex(decoded.value.rgba));
      rows.push(
        `  ${literal({
          id: `${input.group}:${flag.key}`,
          group: input.group,
          name: flag.name,
          licence,
          ...(licence === 'CC0' ? { licenceUrl: CC0_URL } : {}),
          ...(flag.source.startsWith('https://') ? { sourceUrl: flag.source } : {}),
          author: flag.attribution.slice(0, 200).trim(),
          png: Buffer.from(bytes).toString('base64'),
        })},\n`,
      );
    }
  }
  const list = (name: string, set: Set<string>): string => `const ${name}: ReadonlySet<string> = new Set([\n${[...set].sort().map((d) => `  '${d}',\n`).join('')}]);\n`;
  const digests =
    `${HEADER}// The SHA-256 of the raw RGBA bytes of every catalogue cell, by licence (spec 051 FR-931).\n` +
    `import type { FlagLicence } from './flag-provenance';\n\n` +
    `${list('PD', cells.PD)}\n${list('CC0', cells.CC0)}\n` +
    `/** Whether a built-in catalogue holds a flag with these cell bytes under this licence. */\n` +
    `export const isCatalogueFlag = (cellSha256: string, licence: FlagLicence): boolean => (licence === 'PD' ? PD : CC0).has(cellSha256);\n`;
  const data =
    `${HEADER}// The catalogue cells for the flag picker (a lazy chunk, see \`flag-catalogue.ts\`): each one is its committed PNG in base64, read\n` +
    `// with the shared decoder so that the pixels, and so the digest the server checks, are exactly the catalogue's.\n` +
    `import type { FlagLicence } from '@mbrg/shared';\n\n` +
    `export interface CatalogueFlag {\n  readonly id: string;\n  readonly group: 'world' | '1815';\n  readonly name: string;\n  readonly licence: FlagLicence;\n` +
    `  readonly licenceUrl?: string;\n  readonly sourceUrl?: string;\n  readonly author: string;\n  readonly png: string;\n}\n\n` +
    `export const CATALOGUE_FLAGS: readonly CatalogueFlag[] = [\n${rows.join('')}];\n`;
  return { digests, data };
}
