// Where the files of a match's map are read from (spec 052 FR-977). A private map is reachable only through the link of the match that
// plays it; every other map keeps its public address. Pure.
import { isUserMapId } from '@mbrg/protocol';

export type MapSource = { readonly mapId: string } | { readonly matchId: string };

export const mapSourceOf = (match: { readonly matchId: string; readonly mapId: string }): MapSource =>
  isUserMapId(match.mapId) ? { matchId: match.matchId } : { mapId: match.mapId };
