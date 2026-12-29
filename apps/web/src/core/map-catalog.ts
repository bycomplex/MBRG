// Pure map catalog presentation and candidate filter helpers (spec 046 FR-796, FR-807).
// No DOM, no I/O, no ambient time or randomness.
import { isUserMapId } from '@mbrg/protocol';
import { STRINGS, currentLanguage, fillTemplate } from './strings';

export interface MapCounts {
  readonly factions: number;
  readonly territories: number;
}

export interface MapCardView {
  readonly id: string;
  readonly name: string;
  readonly thumbnailUrl: string | undefined;
  readonly factions: number | undefined;
  readonly territories: number | undefined;
  readonly rounds: number | undefined;
  readonly estimatedDuration: string | undefined;
}

interface OfficialMeta {
  readonly name: string;
  /** Only set when a dedicated pre-rendered asset of this exact map exists in /public/atlas. */
  readonly thumbnailUrl?: string;
}

function officialMeta(id: string): OfficialMeta | undefined {
  switch (id) {
    case 'spain-provinces':
      return { name: STRINGS.createMapSpainProvinces };
    case 'world-countries':
      return { name: STRINGS.createMapWorldCountries };
    case 'world-1815':
      return { name: STRINGS.createMapWorld1815 };
    case 'spain-municipios':
      return { name: STRINGS.createMapSpainMunicipios };
    case 'dev':
      return {
        name: STRINGS.landingMapDev,
        thumbnailUrl: currentLanguage() === 'en' ? '/atlas/dev-s101-r1-en.webp' : '/atlas/dev-s101-r1.webp',
      };
    default:
      return undefined;
  }
}

/** Readable display name for known official maps in the active language, falling back to the raw map id; the id of a private map is never shown (spec 052). */
export function mapDisplayName(id: string): string {
  return officialMeta(id)?.name ?? (isUserMapId(id) ? STRINGS.mapPrivate : id);
}

/** Formats an estimated match duration in minutes/hours from round count and seconds per round. */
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
  if (!Array.isArray(record.territories) || record.territories.length < 1) return undefined;
  if (Array.isArray(record.factions)) {
    const factions = record.factions.length;
    const territories = record.territories.length;
    if (factions < 1 || territories < 1) return undefined;
    return { factions, territories };
  }
  const owners = new Set<number>();
  let landCount = 0;
  for (const item of record.territories) {
    if (typeof item !== 'object' || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (entry.kind === 'sea') continue;
    if (typeof entry.owner === 'number' && Number.isInteger(entry.owner)) {
      owners.add(entry.owner);
      landCount++;
    }
  }
  if (owners.size < 1) return undefined;
  return { factions: owners.size, territories: landCount > 0 ? landCount : record.territories.length };
}

/** Builds the card presentation for one public map id with optional live counts and round interval. */
export function mapCatalogCard(id: string, counts?: MapCounts, intervalSec?: number): MapCardView {
  const meta = officialMeta(id);
  const factions = counts?.factions;
  const territories = counts?.territories;
  const rounds = factions !== undefined ? Math.max(0, factions - 1) : undefined;
  const estimatedDuration =
    rounds !== undefined && intervalSec !== undefined && intervalSec > 0
      ? formatEstimatedDuration(rounds, intervalSec)
      : undefined;
  return {
    id,
    name: mapDisplayName(id),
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
