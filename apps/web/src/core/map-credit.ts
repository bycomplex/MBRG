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

/** Undefined when the presentation data names no source this version knows: then nothing is shown. */
export function mapCreditOf(presentation: unknown): MapCredit | undefined {
  const id = mapSourceIdOf(presentation);
  if (id === undefined) return undefined;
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
    ],
  };
}
