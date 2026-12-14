// Text rules of identifiers (FR-297, FR-283, FR-284). Anchored on both ends; `$` never matches before a final newline in JS.
const LOCAL_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const MAP_ID = /^[a-z0-9-]{1,64}$/;
const NAMESPACE = /^[a-z0-9]{1,16}$/;
const CREDENTIAL = /^[A-Za-z0-9_-]{22,256}$/;

const COMMUNITY_KEY = /^[0-9a-f]{64}$/;

/** The community key of a Discord server (spec 024 FR-546): exactly 64 lowercase hexadecimal characters. */
export function isCommunityKey(value: unknown): value is string {
  return typeof value === 'string' && COMMUNITY_KEY.test(value);
}

/** The credential namespace of players who joined a match by name (FR-377); no client credential may use it. */
export const PLAYER_NAMESPACE = 'player';

/** Separator between the namespace and the local id of a player id; never allowed inside either. */
export const NAMESPACE_SEPARATOR = ':';

/** A local player id or a client request id: 1 to 64 characters of `A-Z a-z 0-9 _ - .` (FR-297). */
export function isLocalId(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ID.test(value);
}

/** A map id: 1 to 64 characters of `a-z 0-9 -`. */
export function isMapId(value: unknown): value is string {
  return typeof value === 'string' && MAP_ID.test(value);
}

/** A credential namespace: 1 to 16 characters of `a-z 0-9` (FR-283). */
export function isNamespace(value: unknown): value is string {
  return typeof value === 'string' && NAMESPACE.test(value);
}

/**
 * A namespaced player id as stored and served: `<namespace>:<local id>` with exactly one separator (FR-283 namespace,
 * FR-297 local id; neither part may hold the separator).
 */
export function isPlayerId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const at = value.indexOf(NAMESPACE_SEPARATOR);
  return at > 0 && isNamespace(value.slice(0, at)) && isLocalId(value.slice(at + 1));
}

/** The credential namespace of Discord players: the bot's client namespace, and the web players who joined with a session (spec 048 FR-829). */
export const DISCORD_NAMESPACE = 'discord';

const DISCORD_PLAYER_ID = /^discord:[0-9]{17,20}$/;

/** The id of a player who joined with a Discord session: `discord:<snowflake>`, the snowflake being 17 to 20 digits (spec 048 FR-829). */
export function isDiscordPlayerId(value: unknown): value is string {
  return typeof value === 'string' && DISCORD_PLAYER_ID.test(value);
}

/** The id of a player who holds a match token: joined by name (`player:<local id>`) or with a Discord session (`discord:<snowflake>`). */
export function isTokenPlayerId(value: unknown): value is string {
  return isJoinedPlayerId(value) || isDiscordPlayerId(value);
}

/** The namespace of a namespaced player id (the text before the separator). */
export const namespaceOf = (playerId: string): string => playerId.slice(0, playerId.indexOf(NAMESPACE_SEPARATOR));

/** The local part of a namespaced player id (the text after the separator). */
export const localPartOf = (playerId: string): string => playerId.slice(playerId.indexOf(NAMESPACE_SEPARATOR) + 1);

/** The id of a player who joined by name: `player:<local id>` (FR-377). */
export function isJoinedPlayerId(value: unknown): value is string {
  return isPlayerId(value) && value.startsWith(`${PLAYER_NAMESPACE}${NAMESPACE_SEPARATOR}`);
}

/** The text of a credential as the server issues it: 22 to 256 characters of `A-Z a-z 0-9 _ -` (the bearer set). */
export function isCredentialText(value: unknown): value is string {
  return typeof value === 'string' && CREDENTIAL.test(value);
}

/** The player id of a credential's namespace and an already checked local id (FR-284). */
export function playerIdOf(namespace: string, localId: string): string {
  if (!isNamespace(namespace)) throw new RangeError('invalid namespace');
  if (!isLocalId(localId)) throw new RangeError('invalid local player id');
  return `${namespace}${NAMESPACE_SEPARATOR}${localId}`;
}
