// Spec 052 FR-988: what the match screen says about where the map data comes from: one short line, and the rows of the detail
// it opens. The facts come from the table of `shared`, the words from the strings module. Pure.
import { MAP_SOURCES, mapSourceIdOf, type MapSource, type MapSourceId } from '@mbrg/shared';
import { STRINGS, fillTemplate } from './strings';

export interface CreditRow {
  readonly label: string;
  readonly text: string;
  readonly href?: string;
}

export interface MapCredit {
  readonly line: string;
  readonly rows: readonly CreditRow[];
}

const licenceText = (source: MapSource): string => (source.licence === 'public-domain' ? STRINGS.mapLicencePublicDomain : STRINGS.mapLicenceCcBy);

const changesText = (source: MapSource): string => (source.changes === 'simplified' ? STRINGS.mapChangesSimplified : STRINGS.mapChangesFiltered);

/** The line of the library's review screen (FR-988). */
export function libraryCreditLine(id: MapSourceId): string {
  const source = MAP_SOURCES[id];
  const licence = source.licence === 'public-domain' ? STRINGS.libLicencePublicDomain : STRINGS.mapLicenceCcBy;
  return fillTemplate(STRINGS.libCreditLine, { name: source.name, value: licence });
}

/** The review line in pieces: a source whose licence asks to be named links to its data and to the licence. */
export function libraryCreditParts(id: MapSourceId): readonly { readonly text: string; readonly href?: string }[] {
  const line = libraryCreditLine(id);
  const source = MAP_SOURCES[id];
  if (source.licenceUrl === undefined) return [{ text: line }];
  const licence = licenceText(source);
  const nameAt = line.indexOf(source.name);
  const licenceAt = line.indexOf(licence, nameAt + source.name.length);
  return [
    { text: line.slice(0, nameAt) },
    { text: source.name, href: source.url },
    { text: line.slice(nameAt + source.name.length, licenceAt) },
    { text: licence, href: source.licenceUrl },
    { text: line.slice(licenceAt + licence.length) },
  ];
}

/** Whether the presentation declares a flag atlas (the map may use catalogue flags that ask for attribution). */
const hasFlagAtlas = (presentation: unknown): boolean => {
  if (typeof presentation !== 'object' || presentation === null) return false;
  const flags = (presentation as { flags?: unknown }).flags;
  return typeof flags === 'object' && flags !== null && !Array.isArray(flags);
};

/** Undefined when the presentation data names no source this version knows (and has no flag atlas): then nothing is shown. */
export function mapCreditOf(presentation: unknown): MapCredit | undefined {
  const flagRow = hasFlagAtlas(presentation)
    ? [{ label: STRINGS.mapCreditFlags, text: STRINGS.mapCreditFlagsLink, href: 'credits.html' }]
    : [];
  const id = mapSourceIdOf(presentation);
  if (id === undefined) {
    if (flagRow.length === 0) return undefined;
    return { line: STRINGS.mapCreditFlagsLine, rows: flagRow };
  }
  const source = MAP_SOURCES[id];
  const licence = licenceText(source);
  const name = source.provider === undefined ? source.name : `${source.name}, ${source.provider}`;
  return {
    // A licence that asks for attribution is named on the line itself.
    line: fillTemplate(source.licence === 'public-domain' ? STRINGS.mapCreditLine : STRINGS.mapCreditLineLicensed, { name: source.name, value: licence }),
    rows: [
      { label: STRINGS.mapCreditData, text: name, href: source.url },
      ...(source.doi === undefined ? [] : [{ label: STRINGS.mapCreditDoi, text: source.doi, href: source.url }]),
      { label: STRINGS.mapCreditLicence, text: licence, ...(source.licenceUrl === undefined ? {} : { href: source.licenceUrl }) },
      { label: STRINGS.mapCreditChanges, text: changesText(source) },
      ...flagRow,
    ],
  };
}
