// Pure map catalog presentation and candidate filter helpers (spec 046 FR-796, FR-807).
// No DOM, no I/O, no ambient time or randomness.
import { STRINGS, fillTemplate } from './strings';

export interface MapCounts {
  readonly factions: number;
  readonly territories: number;
}

export interface MapCardView {
  readonly id: string;
  readonly name: string;
  readonly tag: string | undefined;
  readonly thumbnailUrl: string | undefined;
  readonly factions: number | undefined;
  readonly territories: number | undefined;
  readonly rounds: number | undefined;
  readonly estimatedDuration: string | undefined;
}

interface OfficialMeta {
  readonly name: string;
  readonly tag: string;
  readonly thumbnailUrl: string;
}

const OFFICIAL_MAPS: Readonly<Record<string, OfficialMeta>> = {
  'spain-provinces': {
    name: STRINGS.createMapSpainProvinces,
    tag: STRINGS.createMapTagClassic,
    thumbnailUrl: '/atlas/dev-s7-r2.webp',
  },
  'world-countries': {
    name: STRINGS.createMapWorldCountries,
    tag: STRINGS.createMapTagRobinson,
    thumbnailUrl: '/atlas/dev-s101-r1.webp',
  },
  'world-1815': {
    name: STRINGS.createMapWorld1815,
    tag: STRINGS.createMapTagHistoric,
    thumbnailUrl: '/atlas/dev-s42-r2.webp',
  },
  'spain-municipios': {
    name: STRINGS.createMapSpainMunicipios,
    tag: STRINGS.createMapTagEpic,
    thumbnailUrl: '/atlas/dev-s19-r3.webp',
  },
  dev: {
    name: STRINGS.landingMapDev,
    tag: STRINGS.createMapTagClassic,
    thumbnailUrl: '/atlas/dev-s101-r1.webp',
  },
};

/** Legible Spanish display name for known official maps, falling back cleanly to the raw map id. */
export function mapDisplayName(id: string): string {
  return OFFICIAL_MAPS[id]?.name ?? id;
}

/** Formats an estimated match duration in Spanish minutes/hours from round count and seconds per round. */
export function formatEstimatedDuration(rounds: number, intervalSec: number): string {
  const mins = Math.max(1, Math.round((Math.max(0, rounds) * Math.max(1, intervalSec)) / 60));
  if (mins < 60) return fillTemplate(STRINGS.createDurationMin, { value: mins });
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? fillTemplate(STRINGS.createDurationHours, { value: h }) : fillTemplate(STRINGS.createDurationHoursMin, { count: h, value: m });
}

/** Safely extracts faction and territory counts from a public map.json object; returns undefined when invalid. */
export function parseMapCounts(raw: unknown): MapCounts | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.factions) || !Array.isArray(record.territories)) return undefined;
  const factions = record.factions.length;
  const territories = record.territories.length;
  if (factions < 1 || territories < 1) return undefined;
  return { factions, territories };
}

/** Builds the card presentation for one public map id with optional live counts and round interval. */
export function mapCatalogCard(id: string, counts?: MapCounts, intervalSec?: number): MapCardView {
  const meta = OFFICIAL_MAPS[id];
  const factions = counts?.factions;
  const territories = counts?.territories;
  const rounds = factions !== undefined ? Math.max(0, factions - 1) : undefined;
  const estimatedDuration =
    rounds !== undefined && intervalSec !== undefined && intervalSec > 0
      ? formatEstimatedDuration(rounds, intervalSec)
      : undefined;
  return {
    id,
    name: meta?.name ?? id,
    tag: meta?.tag,
    thumbnailUrl: meta?.thumbnailUrl,
    factions,
    territories,
    rounds,
    estimatedDuration,
  };
}

const normalize = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Accent-insensitive, case-insensitive filter for prediction candidate factions (FR-807). */
export function filterChoices<T extends { readonly name: string }>(choices: readonly T[], query: string): readonly T[] {
  const needle = normalize(query.trim());
  if (needle === '') return choices;
  return choices.filter((choice) => normalize(choice.name).includes(needle));
}
