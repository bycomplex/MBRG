import { describe, expect, it } from 'vitest';
import worldMap from '../../../maps/world-countries/map.json?raw';
import worldPresentation from '../../../maps/world-countries/presentation.json?raw';
import {
  FLAG_PROVENANCE_KINDS,
  checkCommonsLicence,
  checkFlagProvenance,
  checkPresentation,
  commonsFileTitle,
  flagCellBytes,
  flagErrorItems,
  forbiddenLicenceMarker,
} from '../src/index';
import type { FlagAtlasFacts, FlagProvenanceError, FlagsDescriptor } from '../src/index';

// Spec 052 T4.1 (FR-980, FR-982; spec 051 FR-928..FR-933): the provenance rules of the flags of an uploaded map.

const ATLAS_SHA = 'a'.repeat(64);
const CELLS = ['1'.repeat(64), '2'.repeat(64), '3'.repeat(64), '4'.repeat(64)];
const SHA1 = 'f'.repeat(40);
const descriptor = (count: number): FlagsDescriptor => ({ file: 'flags.png', width: 64, height: 42, columns: 4, count, sha256: ATLAS_SHA });
const facts = (count: number, known: readonly string[] = [CELLS[0]!]): FlagAtlasFacts => ({
  descriptor: descriptor(count),
  cellSha256: CELLS.slice(0, count),
  isCatalogueFlag: (cell, licence) => licence === 'PD' && known.includes(cell),
});
const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
const catalogue = (slot: number) => ({ slot, origin: 'catalogue', licence: 'PD', cellSha256: CELLS[slot] });
const commons = (slot: number) => ({ slot, origin: 'wikimedia-commons', licence: 'PD', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_X.svg', sourceSha1: SHA1, cellSha256: CELLS[slot] });
const external = (slot: number) => ({ slot, origin: 'external-url', licence: 'CC0', licenceUrl: CC0_URL, sourceUrl: 'https://flags.example.org/x.png', cellSha256: CELLS[slot] });
const ownWork = (slot: number) => ({ slot, origin: 'own-work', licence: 'CC0', licenceUrl: CC0_URL, author: 'Ana', cellSha256: CELLS[slot] });

const errorsOf = (entries: unknown[], count = entries.length, atlasSha256: unknown = ATLAS_SHA): FlagProvenanceError[] => {
  const result = checkFlagProvenance({ atlasSha256, flags: entries }, facts(count));
  return result.ok ? [] : result.errors;
};
const kindsOf = (entry: object): string[] => errorsOf([entry], 1).map((e) => e.kind);

describe('spec 052 T4.1 the manifest: one entry per slot, bound to the atlas', () => {
  it('FR-928 FR-929 the four origins with an eligible licence pass, and the value holds only known fields in slot order', () => {
    const result = checkFlagProvenance({ atlasSha256: ATLAS_SHA, flags: [ownWork(3), catalogue(0), external(2), commons(1)] }, facts(4));
    expect(result).toStrictEqual({ ok: true, value: { atlasSha256: ATLAS_SHA, flags: [catalogue(0), commons(1), external(2), ownWork(3)] } });
  });

  it('FR-928 a missing, repeated or out-of-range slot is invalid-provenance', () => {
    expect(errorsOf([catalogue(0)], 2)).toStrictEqual([{ kind: 'invalid-provenance', slot: 1 }]);
    expect(errorsOf([catalogue(0), catalogue(0)], 2)).toStrictEqual([{ kind: 'invalid-provenance', slot: 0 }, { kind: 'invalid-provenance', slot: 1 }]);
    expect(errorsOf([{ ...catalogue(0), slot: 5 }, commons(1)], 2)).toStrictEqual([{ kind: 'invalid-provenance' }, { kind: 'invalid-provenance', slot: 0 }]);
    expect(errorsOf([catalogue(0), commons(1)], 1)).toStrictEqual([{ kind: 'invalid-provenance' }]);
  });

  it('FR-929 an unknown member, at any level, or a manifest of another shape is invalid-provenance', () => {
    expect(kindsOf({ ...catalogue(0), note: 'x' })).toStrictEqual(['invalid-provenance']);
    for (const manifest of [null, [], 'x', { atlasSha256: ATLAS_SHA }, { atlasSha256: ATLAS_SHA, flags: [catalogue(0)], extra: 1 }]) {
      expect(checkFlagProvenance(manifest, facts(1))).toStrictEqual({ ok: false, errors: [{ kind: 'invalid-provenance' }] });
    }
  });

  it('FR-930 another atlas digest is provenance-atlas-mismatch; another cell digest names its slot', () => {
    expect(errorsOf([catalogue(0)], 1, 'b'.repeat(64))).toStrictEqual([{ kind: 'provenance-atlas-mismatch' }]);
    expect(errorsOf([{ ...catalogue(0), cellSha256: 'c'.repeat(64) }, { ...commons(1), cellSha256: CELLS[0] }])).toStrictEqual([
      { kind: 'provenance-cell-mismatch', slot: 0 },
      { kind: 'provenance-cell-mismatch', slot: 1 },
    ]);
  });

  it('FR-931 a catalogue claim for a cell the catalogues do not hold, or with another licence, is unknown-catalogue-flag', () => {
    expect(errorsOf([catalogue(0), catalogue(1)])).toStrictEqual([{ kind: 'unknown-catalogue-flag', slot: 1 }]);
    expect(errorsOf([{ ...catalogue(0), licence: 'CC0', licenceUrl: CC0_URL }])).toStrictEqual([{ kind: 'unknown-catalogue-flag', slot: 0 }]);
  });

  it('NFR-272 each origin refuses a source that is not its own kind of address', () => {
    const bad = [
      { ...external(0), sourceUrl: 'http://flags.example.org/x.png' },
      { ...external(0), sourceUrl: 'javascript:alert(1)' },
      { ...external(0), sourceUrl: 'data:image/png;base64,AA' },
      { ...external(0), sourceUrl: 'https://127.0.0.1/x' },
      { ...external(0), sourceUrl: 'https://localhost/x' },
      { ...external(0), sourceUrl: 'https://user@flags.example.org/x' },
      { ...external(0), sourceUrl: undefined },
      // A Commons file declared as an outside source would skip the Commons check.
      { ...external(0), sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_X.svg' },
      { ...external(0), sourceUrl: 'https://upload.wikimedia.org/x.svg' },
      // So would a Wikipedia one: its pages show Commons files.
      { ...external(0), sourceUrl: 'https://wikipedia.org/x.svg' },
      { ...external(0), sourceUrl: 'https://en.wikipedia.org/wiki/File:Flag_of_X.svg' },
      { ...external(0), sourceUrl: 'https://ES.m.Wikipedia.ORG:443/wiki/Archivo:X.svg' },
      { ...commons(0), sourceUrl: 'https://commons.wikimedia.org.example.org/wiki/File:X.svg' },
      { ...commons(0), sourceUrl: 'https://en.wikipedia.org/wiki/File:X.svg' },
      { ...commons(0), sourceSha1: 'ABC' },
      { ...commons(0), sourceSha1: undefined },
      { ...external(0), sourceSha1: SHA1 },
      { ...ownWork(0), sourceUrl: 'https://flags.example.org/x.png' },
      { ...ownWork(0), author: undefined },
      { ...ownWork(0), author: 'a\u0000b' },
      { ...ownWork(0), author: 'x'.repeat(201) },
      { ...ownWork(0), licence: 'PD' },
      { ...ownWork(0), licenceUrl: undefined },
      { ...external(0), licenceUrl: 'http://creativecommons.org/publicdomain/zero/1.0/' },
    ];
    for (const entry of bad) expect(kindsOf(JSON.parse(JSON.stringify(entry))), JSON.stringify(entry)).toStrictEqual(['invalid-provenance']);
    for (const sourceUrl of ['https://notwikipedia.org/x.png', 'https://wikipedia.org.example.org/x.png']) expect(kindsOf({ ...external(0), sourceUrl }), sourceUrl).toStrictEqual([]);
    expect(kindsOf({ ...ownWork(0), sourceUrl: 'own-work' })).toStrictEqual([]);
    expect(kindsOf({ ...catalogue(0), licenceUrl: '' })).toStrictEqual([]);
  });
});

describe('spec 052 T4.1 licences: only PD and CC0; what is refused says which', () => {
  it('FR-980 D6 CC BY in every form is forbidden-flag-licence, with its marker and the declared text', () => {
    for (const [licence, marker] of [
      ['CC-BY-4.0', 'cc-by'],
      ['CC BY 3.0', 'cc-by'],
      ['CC-BY-SA-4.0', 'cc-by-sa'],
      ['CC BY-NC 2.0', 'cc-by-nc'],
      ['CC BY-NC-SA 4.0', 'cc-by-nc'],
      ['CC BY-ND 4.0', 'cc-by-nd'],
      ['GFDL', 'gfdl'],
      ['GPL', 'gpl'],
      ['OGL v3.0', 'ogl'],
    ] as const) {
      expect(errorsOf([{ ...external(0), licence }]), licence).toStrictEqual([{ kind: 'forbidden-flag-licence', slot: 0, marker, licence }]);
    }
  });

  it('FR-980 an unknown licence is refused with its name; an absent one is unverified', () => {
    expect(errorsOf([{ ...external(0), licence: 'MIT' }])).toStrictEqual([{ kind: 'forbidden-flag-licence', slot: 0, marker: 'unknown', licence: 'MIT' }]);
    expect(errorsOf([{ ...external(0), licence: 'public domain' }])[0]).toMatchObject({ kind: 'forbidden-flag-licence', licence: 'public domain' });
    for (const licence of [undefined, '', '  ', 7]) expect(kindsOf({ ...external(0), licence }), String(licence)).toStrictEqual(['unverified-flag-licence']);
  });

  it('FR-980 a licence deed of another licence next to PD or CC0 is ambiguous and refused', () => {
    expect(kindsOf({ ...external(0), licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' })).toStrictEqual(['forbidden-flag-licence']);
  });
});

describe('spec 052 T4.9 catalogue CC BY / CC BY-SA entries', () => {
  const BY_SA_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';
  const BY_URL = 'https://creativecommons.org/licenses/by/4.0/';
  const attributed = (slot: number, licence = 'CC-BY-SA-4.0', licenceUrl = BY_SA_URL) => ({
    slot,
    origin: 'catalogue',
    licence,
    licenceUrl,
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Flag_of_X.svg',
    author: 'Ana',
    cellSha256: CELLS[slot],
  });
  const attributedFacts = (licence = 'CC-BY-SA-4.0'): FlagAtlasFacts => ({
    descriptor: descriptor(1),
    cellSha256: [CELLS[0]!],
    isCatalogueFlag: (cell, declared) => cell === CELLS[0] && declared === licence,
  });

  it('a catalogue CC BY-SA or CC BY entry passes when the catalogue holds the cell under that licence', () => {
    for (const [licence, licenceUrl] of [
      ['CC-BY-SA-4.0', BY_SA_URL],
      ['CC-BY-4.0', BY_URL],
    ] as const) {
      const entry = attributed(0, licence, licenceUrl);
      expect(checkFlagProvenance({ atlasSha256: ATLAS_SHA, flags: [entry] }, attributedFacts(licence))).toStrictEqual({
        ok: true,
        value: { atlasSha256: ATLAS_SHA, flags: [entry] },
      });
    }
  });

  it('a catalogue attribution entry without author, canonical licence deed or Commons source is invalid-provenance', () => {
    const factsWith = attributedFacts();
    for (const broken of [
      { ...attributed(0), author: undefined },
      { ...attributed(0), author: '' },
      { ...attributed(0), licenceUrl: undefined },
      { ...attributed(0), licenceUrl: BY_URL },
      { ...attributed(0), sourceUrl: undefined },
      { ...attributed(0), sourceUrl: 'https://example.org/flag.svg' },
    ]) {
      expect(kindsOfWith(broken, factsWith), JSON.stringify(broken)).toStrictEqual(['invalid-provenance']);
    }
  });

  it('CC BY and CC BY-SA remain refused outside the built-in catalogue', () => {
    expect(errorsOf([{ ...external(0), licence: 'CC-BY-4.0' }])).toStrictEqual([{ kind: 'forbidden-flag-licence', slot: 0, marker: 'cc-by', licence: 'CC-BY-4.0' }]);
    expect(errorsOf([{ ...commons(0), licence: 'CC-BY-SA-4.0' }])).toStrictEqual([{ kind: 'forbidden-flag-licence', slot: 0, marker: 'cc-by-sa', licence: 'CC-BY-SA-4.0' }]);
    expect(errorsOf([{ ...ownWork(0), licence: 'CC-BY-4.0' }])).toStrictEqual([{ kind: 'forbidden-flag-licence', slot: 0, marker: 'cc-by', licence: 'CC-BY-4.0' }]);
  });

  const kindsOfWith = (entry: object, atlas: FlagAtlasFacts): string[] => {
    const result = checkFlagProvenance({ atlasSha256: ATLAS_SHA, flags: [entry] }, atlas);
    return result.ok ? [] : result.errors.map((e) => e.kind);
  };
});

describe('spec 052 T4.1 the hardened Commons check', () => {
  const PD_TAGS = ['Category:Flags of X', 'Template:PD-old', 'Template:Information', 'Template:Cc-zero', 'Category:CC-Zero'];

  it('FR-933 public domain and CC0 with clean categories and templates pass', () => {
    for (const licence of ['Public domain', 'CC0', 'CC0 1.0']) expect(checkCommonsLicence(licence, PD_TAGS), licence).toBeUndefined();
    // A subject named like a marker inside a word is not a licence.
    expect(checkCommonsLicence('Public domain', ['Category:Flags of Oglala', 'Category:Google'])).toBeUndefined();
  });

  it('FR-933 the PD-old + CC BY-SA file is refused although its summary says public domain', () => {
    expect(checkCommonsLicence('Public domain', ['Template:PD-old', 'Category:CC-BY-SA-4.0'])).toStrictEqual({
      kind: 'forbidden-flag-licence',
      marker: 'cc-by-sa',
      licence: 'Category:CC-BY-SA-4.0',
    });
  });

  // The marker list of `flags-1815/build-catalogue.mjs` (the reference) and of FR-980: one case each.
  it.each([
    ['Template:Cc-by-4.0', 'cc-by'],
    ['Category:CC-BY-SA-3.0,2.5,2.0,1.0', 'cc-by-sa'],
    ['Template:Cc-by-nc-2.0', 'cc-by-nc'],
    ['Template:Cc-by-nd-2.0', 'cc-by-nd'],
    ['Template:Cc-sa-1.0', 'cc-sa'],
    ['Category:GFDL', 'gfdl'],
    ['Template:GPL', 'gpl'],
    ['Template:LGPL', 'gpl'],
    ['Template:OGL3', 'ogl'],
    ['Template:KOGL', 'ogl'],
    ['Template:Attribution', 'attribution'],
    ['Category:Share Alike licenses', 'share-alike'],
    ['Template:ShareAlike', 'share-alike'],
    ['Template:Free Art License', 'free-art'],
    ['Template:FAL', 'free-art'],
    ['Template:Copyrighted', 'copyrighted'],
    ['Category:Fair use', 'fair-use'],
    ['Template:Non-free', 'non-free'],
    ['Template:Nonfree', 'non-free'],
  ])('FR-932 the tag %s is refused as %s', (tag, marker) => {
    expect(forbiddenLicenceMarker(tag)).toBe(marker);
    expect(checkCommonsLicence('Public domain', ['Template:PD-old', tag])).toMatchObject({ kind: 'forbidden-flag-licence', marker });
  });

  it.each([
    ['full width letters', 'Category:\uff23\uff23 \uff22\uff39-\uff33\uff21 4.0', 'cc-by-sa'],
    ['a soft hyphen', 'Category:CC B\u00adY-SA 4.0', 'cc-by-sa'],
    ['a zero width space', 'Template:Cc\u200b-by-nc', 'cc-by-nc'],
    ['a zero width joiner and a byte order mark', 'Template:GF\u200dD\ufeffL', 'gfdl'],
    ['a combining grapheme joiner', 'Category:Attri\u034fbution', 'attribution'],
  ])('FR-933 a marker hidden by %s is still seen', (_how, tag, marker) => {
    expect(forbiddenLicenceMarker(tag)).toBe(marker);
    expect(checkCommonsLicence('Public domain', ['Template:PD-old', tag])).toMatchObject({ kind: 'forbidden-flag-licence', marker });
  });

  it('FR-933 a summary that is not PD or CC0 is refused; missing metadata is unverified', () => {
    expect(checkCommonsLicence('CC BY 4.0', PD_TAGS)).toMatchObject({ marker: 'cc-by' });
    expect(checkCommonsLicence('No restrictions', PD_TAGS)).toStrictEqual({ kind: 'forbidden-flag-licence', marker: 'unknown', licence: 'No restrictions' });
    expect(checkCommonsLicence(undefined, PD_TAGS)).toStrictEqual({ kind: 'unverified-flag-licence' });
    expect(checkCommonsLicence('', PD_TAGS)).toStrictEqual({ kind: 'unverified-flag-licence' });
    expect(checkCommonsLicence('Public domain', [])).toStrictEqual({ kind: 'unverified-flag-licence' });
  });

  it('FR-933 only one Commons file page address gives a title', () => {
    expect(commonsFileTitle('https://commons.wikimedia.org/wiki/File:Flag_of_X.svg')).toBe('File:Flag of X.svg');
    expect(commonsFileTitle('https://commons.wikimedia.org/wiki/File%3AFlag_of_Morocco_(1666%E2%80%931915).svg')).toBe('File:Flag of Morocco (1666–1915).svg');
    for (const url of [
      'https://commons.wikimedia.org/wiki/Category:Flags',
      'https://commons.wikimedia.org/wiki/File:A.svg|File:B.svg',
      'https://commons.wikimedia.org/wiki/File:A.svg%7CFile:B.svg',
      'https://commons.wikimedia.org/wiki/File:A.svg?action=raw',
      'https://commons.wikimedia.org:8080/wiki/File:A.svg',
      'http://commons.wikimedia.org/wiki/File:A.svg',
      'https://commons.wikimedia.org/w/index.php?title=File:A.svg',
      'https://commons.wikimedia.org/wiki/File:',
      'https://commons.wikimedia.org/wiki/File:%E0%A4',
      7,
    ]) {
      expect(commonsFileTitle(url), String(url)).toBeUndefined();
    }
  });
});

describe('spec 052 T4.1 cells and reply items', () => {
  it('spec 051 FR-930 the bytes of a cell are its rows in order, 10,752 of them', () => {
    const rgba = Uint8Array.from({ length: 128 * 84 * 4 }, (_, i) => i % 251);
    const cell = flagCellBytes(rgba, 128, { ...descriptor(3), columns: 2 }, 2);
    expect(cell.length).toBe(10_752);
    expect(Array.from(cell.subarray(0, 4))).toStrictEqual(Array.from(rgba.subarray(42 * 128 * 4, 42 * 128 * 4 + 4)));
    expect(Array.from(cell.subarray(64 * 4, 64 * 4 + 4))).toStrictEqual(Array.from(rgba.subarray(43 * 128 * 4, 43 * 128 * 4 + 4)));
  });

  it('FR-932 the items are closed words: each kind once, then the slot and which licence', () => {
    const items = flagErrorItems(errorsOf([{ ...external(0), licence: 'CC BY' }, { ...external(1), licence: 'CC BY' }, { ...external(2), licence: 'No known <restrictions> of any kind at all' }]));
    expect(items).toStrictEqual(['forbidden-flag-licence', 'flag-0-cc-by', 'flag-1-cc-by', 'flag-2-no-known-restrictions-of-any-k']);
    const many = Array.from({ length: 100 }, (_, slot) => ({ kind: 'unverified-flag-licence' as const, slot: 1000 + slot }));
    expect(flagErrorItems(many)).toHaveLength(64);
    for (const item of [...items, ...FLAG_PROVENANCE_KINDS]) expect(item).toMatch(/^[a-z0-9-]{1,40}$/);
  });
});

describe('spec 052 T4.1 regression: predefined flagged maps need no manifest', () => {
  it('FR-983 world-countries passes the presentation check with its atlas descriptor and no provenance', () => {
    const result = checkPresentation(JSON.parse(worldMap), JSON.parse(worldPresentation));
    expect(result.ok).toBe(true);
  });
});
