// Server settings read from the environment at start (spec 008 Definitions "Server settings", D23; plan 18.5).
// Only the values listed here exist: there is no setting, and no variable, that can set a round-seed source (FR-260).
// A problem names the variable, never its value (no credential is ever echoed). Pure: no clock, timer, random or I/O.

/** The public creation bounds and caps (spec 011 FR-370 to FR-375, plan 14.1). Public creation is off while `maps` is empty. */
export interface PublicCreation {
  /** Map ids a public creation may use, each one of `Settings.maps`; empty means public creation is off. */
  readonly maps: readonly string[];
  /** The shortest round interval, in seconds. It exceeds minPhase1 + minPhase2. */
  readonly minInterval: number;
  /** The shortest absorber window L1, in seconds. */
  readonly minPhase1: number;
  /** The shortest locked part L2, in seconds. */
  readonly minPhase2: number;
  /** The longest round interval, in seconds; not below minInterval. */
  readonly maxInterval: number;
  /** The cap of open lobbies (checked at creation). */
  readonly maxOpenLobbies: number;
  /** The cap of running public matches (checked at start). */
  readonly maxPublicRunning: number;
  /** Hours a lobby waits for its start before it expires. */
  readonly lobbyExpiryHours: number;
}

/**
 * Spec 052 (private user maps): the switch, the volume folder and every cap. Parsed and checked whether the switch is on or off (a bad
 * value stops the start either way), but nothing is created, listed or served while `enabled` is false (FR-954).
 */
export interface UserMapsSettings {
  /** `MBRG_USER_MAPS`: false by default; true needs sign-in. */
  readonly enabled: boolean;
  /** The folder of the user maps (`staging/` and `maps/` inside), or undefined for a `:memory:` database without `MBRG_USER_MAPS_DIR`. */
  readonly directory: string | undefined;
  /** The largest upload body, in bytes (FR-965: 16 MiB). */
  readonly uploadBytes: number;
  /** The largest image side, in pixels (4,096; the total is the square of it). */
  readonly maxSide: number;
  readonly maxTerritories: number;
  readonly maxFactions: number;
  /** Stored maps per account. */
  readonly mapsPerAccount: number;
  /** Bytes per account, counting active and pending versions (FR-965: 100 MiB). */
  readonly accountBytes: number;
  /** Accepted uploads per account per 24 hours. */
  readonly uploadsPerDay: number;
  /** Bytes of every stored version of every account (FR-965: 5 GiB). */
  readonly totalBytes: number;
  /** Validator child: heap in MiB, wall-clock seconds, and how many jobs may wait behind the one running. */
  readonly validatorHeapMb: number;
  readonly validatorTimeoutSeconds: number;
  readonly validatorQueue: number;
  /** Upload attempts per account and per source per minute (`MBRG_LIMIT_UPLOAD`). */
  readonly uploadsPerMinute: number;
}

/** The values the lifecycle service needs. */
export interface Settings {
  /** Spec 052: private user maps. Absent (hand-built settings of a test) means off, exactly as `enabled: false`. */
  readonly userMaps?: UserMapsSettings;
  /** Discord sign-in, sessions and admins (spec 048); the public config says whether sign-in is on (FR-818). */
  readonly accounts: AccountSettings;
  /** The operator credential in plain text, as the operator set it; the service keeps only its digest. */
  readonly operatorCredential: string;
  /** Map ids and their package folders (a folder holds map.json, ids.png and presentation.json). */
  readonly maps: Readonly<Record<string, string>>;
  /** The running-match limit (FR-232, D23). */
  readonly runningMatchLimit: number;
  /** The database file path, or ':memory:'. */
  readonly databasePath: string;
  /** The forced-absorber phase span F in seconds (spec 011 FR-388), whole number 1 to 3,600. */
  readonly forcedPhaseSeconds: number;
  /** The most players one match holds (spec 011 FR-380), whole number 1 to 10,000. */
  readonly maxPlayers: number;
  /** Public creation bounds, caps and lobby expiry. */
  readonly publicCreation: PublicCreation;
}

/** A client credential and the namespace of its player ids (FR-283). */
export interface ClientSetting {
  readonly namespace: string;
  /** The credential in plain text, as the operator set it. */
  readonly credential: string;
}

/** Per-minute rate limits (FR-299 (b), plan 18.5). The operator credential uses the client values (C4). */
export interface Limits {
  /** Commands per client (or operator) credential per minute. */
  readonly commands: number;
  /** Reads per client (or operator) credential per minute. */
  readonly reads: number;
  /** Submissions per player id per match per minute. */
  readonly submissions: number;
  /** Advances per host token per minute. */
  readonly advances: number;
  /** Requests per network address without a valid credential per minute. */
  readonly anonymous: number;
  /** Open event streams per client (or operator) credential (FR-299 (b)). */
  readonly streams: number;
  /** Open event streams per network address without a valid credential (FR-299 (b)). */
  readonly anonymousStreams: number;
  /** Public creations per source per minute (spec 011 FR-370). */
  readonly createSource: number;
  /** Public creations per minute across all sources (spec 011 FR-370). */
  readonly createAll: number;
  /** Joins per source per minute (spec 011 FR-381). */
  readonly joinSource: number;
  /** Joins per match per minute across all sources (spec 011 FR-381). */
  readonly joinMatch: number;
  /** Sign-in starts, and sign-in returns, per source per minute (spec 048 FR-834); each has its own count. */
  readonly signIn: number;
  /** Account deletions per source per minute (spec 048 FR-834). */
  readonly account: number;
}

/** The Discord sign-in settings, present only while sign-in is on (spec 048 FR-816, plan PD3). The secret is never logged or sent. */
export interface SignInSettings {
  /** The Discord application id (a snowflake). */
  readonly clientId: string;
  /** The Discord application secret, as the operator set it (NFR-231): the one value here that is a credential. */
  readonly clientSecret: string;
  /** The public address Discord returns the browser to, exactly as set; it ends with `/auth/callback`. */
  readonly redirectUri: string;
  /** The viewer's origin: where the browser goes back to and the only `Origin` a cookie-carrying write may have (FR-833). */
  readonly viewerOrigin: string;
  /** The path of the cookies: the redirect address's path before `/auth/callback`, or `/` (FR-823). */
  readonly cookiePath: string;
}

/** Spec 048: accounts. `signIn` is undefined while sign-in is off; the session length and the admin list are read either way. */
export interface AccountSettings {
  readonly signIn: SignInSettings | undefined;
  /** Days a session lasts from issue, whole number 1 to 90 (FR-824). */
  readonly sessionDays: number;
  /** Discord user ids of the admins (FR-817), without repeats, in the order given. */
  readonly adminIds: readonly string[];
}

/**
 * The daily off-site backup (docs/deployment.md "Backups"): present only when configured. Nothing here is ever logged or
 * echoed. The public key can write a backup and never open one.
 */
export interface BackupSettings {
  /** The S3 endpoint, `scheme://host[:port]` (Cloudflare R2). */
  readonly endpoint: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** The operator's X25519 public key, base64 of its DER form. */
  readonly publicKey: string;
  /** Where to report a finished upload, when given. */
  readonly pingUrl?: string;
}

/** The settings of the HTTP server: the service settings plus clients, origins, listener and limits. */
export interface ServerSettings extends Settings {
  readonly clients: readonly ClientSetting[];
  /** Origins allowed for credentialed cross-origin requests (FR-286), exactly as a browser sends them. */
  readonly allowedOrigins: readonly string[];
  readonly host: string;
  /** The listener port; 0 means any free port (tests). */
  readonly port: number;
  readonly limits: Limits;
  /** How many trusted reverse proxies sit in front of the listener, whole number 0 to 8 (spec 011 plan P12); 0 trusts no header. */
  readonly trustedProxyHops: number;
  /** Absent while backups are off. */
  readonly backup?: BackupSettings;
}

export const DEFAULT_RUNNING_MATCH_LIMIT = 20;
export const DEFAULT_DATABASE_PATH = 'mbrg.sqlite';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;
export const DEFAULT_FORCED_PHASE_SECONDS = 5;
const MAX_FORCED_PHASE_SECONDS = 3_600;
export const DEFAULT_MAX_PLAYERS = 200;
const MAX_MAX_PLAYERS = 10_000;
/**
 * The client namespace kept for the ids of players who join by name (`player:<local id>`, spec 011 plan P7). A client
 * credential with it is refused at start. A copy of the protocol constant (this module imports nothing; a test pins them equal).
 */
export const RESERVED_CLIENT_NAMESPACE = 'player';
export const DEFAULT_PUBLIC_CREATION: PublicCreation = Object.freeze({
  maps: Object.freeze([] as string[]),
  minInterval: 30,
  minPhase1: 10,
  minPhase2: 5,
  maxInterval: 3_600,
  maxOpenLobbies: 50,
  maxPublicRunning: 20,
  lobbyExpiryHours: 24,
});
const MAX_PUBLIC_SECONDS = 86_400;
const MAX_LOBBY_EXPIRY_HOURS = 720;
export const DEFAULT_LIMITS: Limits = Object.freeze({ commands: 600, reads: 1200, submissions: 30, advances: 30, anonymous: 120, streams: 50, anonymousStreams: 5, createSource: 5, createAll: 30, joinSource: 20, joinMatch: 120, signIn: 20, account: 5 });
export const DEFAULT_SESSION_DAYS = 30;
const MAX_SESSION_DAYS = 90;
export const DEFAULT_TRUSTED_PROXY_HOPS = 0;
const MAX_TRUSTED_PROXY_HOPS = 8;

const MIB = 1_048_576;
/** The defaults of spec 052 FR-965 and the validator measurements (tasks-M1): equal to what the spec approved. */
export const DEFAULT_USER_MAPS: Omit<UserMapsSettings, 'directory'> = Object.freeze({
  enabled: false,
  uploadBytes: 16 * MIB,
  maxSide: 4_096,
  maxTerritories: 10_000,
  maxFactions: 9_999,
  mapsPerAccount: 10,
  accountBytes: 100 * MIB,
  uploadsPerDay: 5,
  totalBytes: 5_120 * MIB,
  validatorHeapMb: 384,
  validatorTimeoutSeconds: 15,
  validatorQueue: 4,
  uploadsPerMinute: 6,
});
/** The upload folder name beside the database when `MBRG_USER_MAPS_DIR` is not set. */
export const USER_MAPS_FOLDER = 'user-maps';
/** An upload has this long in total (FR-967); the listener's request timeout is this plus 5 s. A fixed value, not a setting. */
export const UPLOAD_TIMEOUT_MS = 60_000;
/** A normal body (at most 4,096 bytes) has this long: the reader's own timer, since the listener's is longer for uploads (spec 052). */
export const BODY_TIMEOUT_MS = 30_000;
/** Staging files older than this are swept (FR-967); also fixed. */
export const STAGING_MAX_AGE_MS = 3_600_000;

/**
 * Connection hardening of the listener (plan PD21, C4): fixed values, not settings. Spec 052: `requestTimeout` is 65 s so an upload can
 * last 60 s; a normal body keeps its 30 s with the reader's own timer (`BODY_TIMEOUT_MS`), and the headers keep their 10 s.
 */
export const CONNECTION_OPTIONS = Object.freeze({ maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: UPLOAD_TIMEOUT_MS + 5_000, keepAliveTimeout: 5_000 });
/** How long a shutdown waits for requests in flight (plan 18.8, C4). */
export const SHUTDOWN_GRACE_MS = 5_000;

/** The environment variables read, in this order (problems are listed in this order too). */
export const SETTING_VARIABLES = [
  'MBRG_OPERATOR_CREDENTIAL',
  'MBRG_MAPS',
  'MBRG_MAX_RUNNING_MATCHES',
  'MBRG_DATABASE',
  'MBRG_CLIENTS',
  'MBRG_ALLOWED_ORIGINS',
  'MBRG_HOST',
  'MBRG_PORT',
  'MBRG_LIMIT_COMMANDS',
  'MBRG_LIMIT_READS',
  'MBRG_LIMIT_SUBMISSIONS',
  'MBRG_LIMIT_ADVANCES',
  'MBRG_LIMIT_ANONYMOUS',
  'MBRG_LIMIT_STREAMS',
  'MBRG_LIMIT_ANONYMOUS_STREAMS',
  'MBRG_FORCED_PHASE_SECONDS',
  'MBRG_PUBLIC_MAPS',
  'MBRG_PUBLIC_MIN_INTERVAL',
  'MBRG_PUBLIC_MIN_PHASE1',
  'MBRG_PUBLIC_MIN_PHASE2',
  'MBRG_PUBLIC_MAX_INTERVAL',
  'MBRG_MAX_OPEN_LOBBIES',
  'MBRG_MAX_PUBLIC_RUNNING',
  'MBRG_LOBBY_EXPIRY_HOURS',
  'MBRG_MAX_PLAYERS',
  'MBRG_LIMIT_CREATE_SOURCE',
  'MBRG_LIMIT_CREATE_ALL',
  'MBRG_LIMIT_JOIN_SOURCE',
  'MBRG_LIMIT_JOIN_MATCH',
  'MBRG_TRUSTED_PROXY_HOPS',
  'MBRG_DISCORD_CLIENT_ID',
  'MBRG_DISCORD_CLIENT_SECRET',
  'MBRG_DISCORD_REDIRECT_URI',
  'MBRG_VIEWER_ORIGIN',
  'MBRG_SESSION_DAYS',
  'MBRG_ADMIN_IDS',
  'MBRG_LIMIT_SIGNIN',
  'MBRG_LIMIT_ACCOUNT',
  // Spec 052: private user maps (all optional; the switch is off by default).
  'MBRG_USER_MAPS',
  'MBRG_USER_MAPS_DIR',
  'MBRG_USER_MAPS_MAX_UPLOAD_MB',
  'MBRG_USER_MAPS_MAX_SIDE',
  'MBRG_USER_MAPS_MAX_TERRITORIES',
  'MBRG_USER_MAPS_MAX_FACTIONS',
  'MBRG_USER_MAPS_PER_ACCOUNT',
  'MBRG_USER_MAPS_ACCOUNT_MB',
  'MBRG_USER_MAPS_UPLOADS_PER_DAY',
  'MBRG_USER_MAPS_TOTAL_MB',
  'MBRG_VALIDATOR_HEAP_MB',
  'MBRG_VALIDATOR_TIMEOUT_SECONDS',
  'MBRG_VALIDATOR_QUEUE',
  'MBRG_LIMIT_UPLOAD',
  // Off-site backups (all absent: off; the first five go together, the ping address is optional).
  'MBRG_BACKUP_ENDPOINT',
  'MBRG_BACKUP_BUCKET',
  'MBRG_BACKUP_ACCESS_KEY_ID',
  'MBRG_BACKUP_SECRET_ACCESS_KEY',
  'MBRG_BACKUP_PUBLIC_KEY',
  'MBRG_BACKUP_PING_URL',
] as const;

/** The four variables that together turn sign-in on (spec 048 FR-816, plan PD3): all present, or all absent. */
export const SIGN_IN_VARIABLES = ['MBRG_DISCORD_CLIENT_ID', 'MBRG_DISCORD_CLIENT_SECRET', 'MBRG_DISCORD_REDIRECT_URI', 'MBRG_VIEWER_ORIGIN'] as const;

export type SettingsResult = { readonly ok: true; readonly settings: ServerSettings } | { readonly ok: false; readonly problems: readonly string[] };

const MAP_ID = /^[a-z0-9-]{1,64}$/;
/** The shape of a private user map id (spec 052): `u-` and 26 characters. A predefined id may not have it, so the two never collide. */
const USER_MAP_SHAPE = /^u-[a-z0-9]{26}$/;
const WHOLE = /^[0-9]{1,9}$/;
/** The credential character set and length (FR-283): base64url, 22 (128 bits) to 256 characters. */
const CREDENTIAL = /^[A-Za-z0-9_-]{22,256}$/;
const NAMESPACE = /^[a-z0-9]{1,16}$/;
/** A serialised origin: lower-case scheme and host, optional port 1..65535 without leading zero, nothing after. */
const ORIGIN = /^https?:\/\/(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::([1-9][0-9]{0,4}))?$/;
const PORT = /^(?:0|[1-9][0-9]{0,4})$/;
const LIMIT = /^[1-9][0-9]{0,6}$/;
const MAX_LIMIT = 1_000_000;
const MAX_PORT = 65_535;

const mapsOf = (text: string | undefined): Record<string, string> | undefined => {
  if (text === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const out: Record<string, string> = {};
  for (const [id, folder] of Object.entries(parsed as Record<string, unknown>)) {
    if (!MAP_ID.test(id) || USER_MAP_SHAPE.test(id) || typeof folder !== 'string' || folder.length === 0) return undefined;
    out[id] = folder;
  }
  return Object.keys(out).length === 0 ? undefined : out;
};

/** A text made only of hexadecimal digits, either case. */
const HEX_ONLY = /^[0-9A-Fa-f]+$/;
/** Hexadecimal digits carry 4 bits each: an all-hex credential needs 32 characters for 128 bits (FR-283). */
const MIN_HEX_CREDENTIAL = 32;

/**
 * The credential rule of FR-283: the character set and length, and at least 128 bits. A credential made only of hexadecimal
 * digits is read as hexadecimal (coordinator decision, M3a: a random base64url text of 22 or more characters is all hex
 * with negligible probability), so it needs at least 32 characters.
 */
const isCredential = (value: unknown): value is string =>
  typeof value === 'string' && CREDENTIAL.test(value) && !(HEX_ONLY.test(value) && value.length < MIN_HEX_CREDENTIAL);

/** The clients of `MBRG_CLIENTS` (absent or empty: none), or undefined when refused. */
const clientsOf = (text: string | undefined, operator: string | undefined): ClientSetting[] | undefined => {
  if (text === undefined || text.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const out: ClientSetting[] = [];
  const namespaces = new Set<string>();
  const credentials = new Set<string>();
  for (const element of parsed as unknown[]) {
    if (typeof element !== 'object' || element === null || Array.isArray(element)) return undefined;
    const keys = Object.keys(element).sort();
    if (keys.length !== 2 || keys[0] !== 'credential' || keys[1] !== 'namespace') return undefined;
    const { namespace, credential } = element as Record<string, unknown>;
    if (typeof namespace !== 'string' || !NAMESPACE.test(namespace) || namespace === RESERVED_CLIENT_NAMESPACE || !isCredential(credential)) return undefined;
    if (namespaces.has(namespace) || credentials.has(credential) || credential === operator) return undefined;
    namespaces.add(namespace);
    credentials.add(credential);
    out.push({ namespace, credential });
  }
  return out;
};

const originsOf = (text: string | undefined): string[] | undefined => {
  if (text === undefined || text.length === 0) return [];
  const out: string[] = [];
  for (const item of text.split(',')) {
    const match = ORIGIN.exec(item);
    if (match === null) return undefined;
    if (match[1] !== undefined && Number(match[1]) > MAX_PORT) return undefined;
    out.push(item);
  }
  return out;
};

const hostOf = (text: string | undefined): string | undefined => {
  if (text === undefined) return DEFAULT_HOST;
  return text.length === 0 || /\s/.test(text) ? undefined : text;
};

const portOf = (text: string | undefined): number | undefined => {
  if (text === undefined) return DEFAULT_PORT;
  return PORT.test(text) && Number(text) <= MAX_PORT ? Number(text) : undefined;
};

const limitOf = (text: string | undefined, fallback: number): number | undefined => {
  if (text === undefined) return fallback;
  return LIMIT.test(text) && Number(text) <= MAX_LIMIT ? Number(text) : undefined;
};

const HOPS = /^[0-8]$/;

const hopsOf = (text: string | undefined): number | undefined => {
  if (text === undefined) return DEFAULT_TRUSTED_PROXY_HOPS;
  return HOPS.test(text) && Number(text) <= MAX_TRUSTED_PROXY_HOPS ? Number(text) : undefined;
};

const forcedSecondsOf = (text: string | undefined): number | undefined => {
  if (text === undefined) return DEFAULT_FORCED_PHASE_SECONDS;
  return LIMIT.test(text) && Number(text) <= MAX_FORCED_PHASE_SECONDS ? Number(text) : undefined;
};

/** A whole number 1 to `max` (no sign, no leading zero), or the fallback when the variable is absent; undefined when refused. */
const boundedOf = (text: string | undefined, fallback: number, max: number): number | undefined => {
  if (text === undefined) return fallback;
  return LIMIT.test(text) && Number(text) <= max ? Number(text) : undefined;
};

/** The public map list: map ids separated by commas, each configured, none repeated; absent or empty means none. */
const publicMapsOf = (text: string | undefined, maps: Readonly<Record<string, string>> | undefined): string[] | undefined => {
  if (text === undefined || text.length === 0) return [];
  const out: string[] = [];
  for (const id of text.split(',')) {
    if (!MAP_ID.test(id) || out.includes(id) || maps === undefined || !Object.prototype.hasOwnProperty.call(maps, id)) return undefined;
    out.push(id);
  }
  return out;
};

/** A variable of spec 048: an empty value (a blank field of a deployment panel) counts as absent. */
const given = (text: string | undefined): string | undefined => (text === undefined || text.length === 0 ? undefined : text);

/** A Discord snowflake: 17 to 20 decimal digits, no sign, no space. */
const SNOWFLAKE = /^[0-9]{17,20}$/;
/** The application secret: printable ASCII without a space, 16 to 256 characters (the text is never echoed). */
const SECRET = /^[\x21-\x7e]{16,256}$/;
/** Hosts where plain HTTP is allowed (local development). */
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
const HTTPS_HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;
/** `scheme://host[:port]` and the rest of an address. */
const ADDRESS = /^(https?):\/\/([^/:?#@]+|\[[^\]]*\])(?::([0-9]+))?(\/.*)?$/;
/** The server route a redirect address ends with; what comes before it is the path prefix. */
const CALLBACK_SUFFIX = '/auth/callback';
const PREFIX_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;

/** Whether scheme, host and port form an allowed public address: HTTPS, or HTTP on a local host; lower-case host, port 1..65535. */
const allowedHost = (scheme: string, host: string, port: string | undefined): boolean => {
  if (port !== undefined && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > MAX_PORT)) return false;
  return scheme === 'https' ? HTTPS_HOST.test(host) : LOCAL_HOST.test(host);
};

/** The viewer origin: an exact origin over HTTPS, or HTTP on a local host. */
const viewerOriginOf = (text: string): string | undefined => {
  const match = ADDRESS.exec(text);
  if (match === null || match[4] !== undefined) return undefined;
  return allowedHost(match[1] as string, match[2] as string, match[3]) ? text : undefined;
};

/** The cookie path of a redirect address (its path before `/auth/callback`, or `/`), or undefined when the address is refused. */
const cookiePathOf = (text: string): string | undefined => {
  const match = ADDRESS.exec(text);
  if (match === null || !allowedHost(match[1] as string, match[2] as string, match[3])) return undefined;
  const path = match[4];
  if (path === undefined || !path.endsWith(CALLBACK_SUFFIX)) return undefined;
  const prefix = path.slice(0, path.length - CALLBACK_SUFFIX.length);
  if (prefix === '') return '/';
  const segments = prefix.slice(1).split('/');
  return segments.every((segment) => PREFIX_SEGMENT.test(segment) && segment !== '.' && segment !== '..') && prefix.startsWith('/') ? prefix : undefined;
};

/** The admin list: Discord ids separated by commas, none blank; a repeat is kept once. Undefined when an entry is refused. */
const adminIdsOf = (text: string | undefined): string[] | undefined => {
  const list = given(text);
  if (list === undefined) return [];
  const out: string[] = [];
  for (const id of list.split(',')) {
    if (!SNOWFLAKE.test(id)) return undefined;
    if (!out.includes(id)) out.push(id);
  }
  return out;
};

/** The sign-in settings, or undefined while all four variables are absent; problems are pushed in variable order (PD3). */
const signInOf = (values: readonly (string | undefined)[], problems: string[]): { readonly on: SignInSettings | undefined; readonly ok: boolean } => {
  const [id, secret, redirect, origin] = values.map(given);
  if (id === undefined && secret === undefined && redirect === undefined && origin === undefined) return { on: undefined, ok: true };
  const cookiePath = redirect === undefined ? undefined : cookiePathOf(redirect);
  const viewerOrigin = origin === undefined ? undefined : viewerOriginOf(origin);
  const valid = [id !== undefined && SNOWFLAKE.test(id), secret !== undefined && SECRET.test(secret), cookiePath !== undefined, viewerOrigin !== undefined];
  SIGN_IN_VARIABLES.forEach((name, i) => {
    if (!valid[i]) problems.push(name);
  });
  if (id === undefined || secret === undefined || redirect === undefined || viewerOrigin === undefined || cookiePath === undefined || !valid.every(Boolean)) return { on: undefined, ok: false };
  return { on: { clientId: id, clientSecret: secret, redirectUri: redirect, viewerOrigin, cookiePath }, ok: true };
};

/** `MBRG_USER_MAPS`: `0` or `1`; absent or empty is off. Undefined when refused. */
const switchOf = (text: string | undefined): boolean | undefined => {
  const value = given(text);
  if (value === undefined || value === '0') return false;
  return value === '1' ? true : undefined;
};

/** The folder beside the database file (`<dir of the database>/user-maps`); undefined for `:memory:`. Plain text work: no I/O here. */
const defaultUserMapsDir = (databasePath: string): string | undefined => {
  if (databasePath === ':memory:') return undefined;
  const cut = Math.max(databasePath.lastIndexOf('/'), databasePath.lastIndexOf('\\'));
  return `${databasePath.slice(0, cut + 1)}${USER_MAPS_FOLDER}`;
};

/** The user-maps settings; problems are pushed in variable order. */
const userMapsOf = (env: Readonly<Record<string, string | undefined>>, databasePath: string, signedIn: boolean, problems: string[]): UserMapsSettings | undefined => {
  const d = DEFAULT_USER_MAPS;
  const before = problems.length;
  const enabled = switchOf(env.MBRG_USER_MAPS);
  if (enabled === undefined) problems.push('MBRG_USER_MAPS');
  const dirText = given(env.MBRG_USER_MAPS_DIR);
  const directory = dirText ?? defaultUserMapsDir(databasePath);
  // On needs sign-in (accounts own the maps) and a folder (a memory database has no folder to sit beside).
  if (enabled === true && !signedIn) problems.push('MBRG_USER_MAPS');
  if (enabled === true && directory === undefined) problems.push('MBRG_USER_MAPS_DIR');
  const mb = (name: string, text: string | undefined, fallback: number, max: number): number | undefined => {
    const value = boundedOf(given(text), fallback / MIB, max);
    if (value === undefined) problems.push(name);
    return value === undefined ? undefined : value * MIB;
  };
  const count = (name: string, text: string | undefined, fallback: number, max: number, min = 1): number | undefined => {
    const value = boundedOf(given(text), fallback, max);
    if (value === undefined || value < min) {
      problems.push(name);
      return undefined;
    }
    return value;
  };
  const uploadBytes = mb('MBRG_USER_MAPS_MAX_UPLOAD_MB', env.MBRG_USER_MAPS_MAX_UPLOAD_MB, d.uploadBytes, 256);
  const maxSide = count('MBRG_USER_MAPS_MAX_SIDE', env.MBRG_USER_MAPS_MAX_SIDE, d.maxSide, 4_096, 64);
  const maxTerritories = count('MBRG_USER_MAPS_MAX_TERRITORIES', env.MBRG_USER_MAPS_MAX_TERRITORIES, d.maxTerritories, 65_535);
  const maxFactions = count('MBRG_USER_MAPS_MAX_FACTIONS', env.MBRG_USER_MAPS_MAX_FACTIONS, d.maxFactions, 9_999);
  const mapsPerAccount = count('MBRG_USER_MAPS_PER_ACCOUNT', env.MBRG_USER_MAPS_PER_ACCOUNT, d.mapsPerAccount, 1_000);
  const accountBytes = mb('MBRG_USER_MAPS_ACCOUNT_MB', env.MBRG_USER_MAPS_ACCOUNT_MB, d.accountBytes, 100_000);
  const uploadsPerDay = count('MBRG_USER_MAPS_UPLOADS_PER_DAY', env.MBRG_USER_MAPS_UPLOADS_PER_DAY, d.uploadsPerDay, 1_000);
  const totalBytes = mb('MBRG_USER_MAPS_TOTAL_MB', env.MBRG_USER_MAPS_TOTAL_MB, d.totalBytes, 1_000_000);
  const validatorHeapMb = count('MBRG_VALIDATOR_HEAP_MB', env.MBRG_VALIDATOR_HEAP_MB, d.validatorHeapMb, 4_096, 64);
  const validatorTimeoutSeconds = count('MBRG_VALIDATOR_TIMEOUT_SECONDS', env.MBRG_VALIDATOR_TIMEOUT_SECONDS, d.validatorTimeoutSeconds, 300);
  // The queue may be 0 (no job waits): the one variable here that accepts 0.
  const queueText = given(env.MBRG_VALIDATOR_QUEUE);
  const validatorQueue = queueText === '0' ? 0 : boundedOf(queueText, d.validatorQueue, 64);
  if (validatorQueue === undefined) problems.push('MBRG_VALIDATOR_QUEUE');
  const uploadsPerMinute = limitOf(given(env.MBRG_LIMIT_UPLOAD), d.uploadsPerMinute);
  if (uploadsPerMinute === undefined) problems.push('MBRG_LIMIT_UPLOAD');
  if (problems.length > before) return undefined;
  if (enabled === undefined || uploadBytes === undefined || maxSide === undefined || maxTerritories === undefined || maxFactions === undefined || mapsPerAccount === undefined || accountBytes === undefined || uploadsPerDay === undefined || totalBytes === undefined || validatorHeapMb === undefined || validatorTimeoutSeconds === undefined || validatorQueue === undefined || uploadsPerMinute === undefined) return undefined;
  return { enabled, directory, uploadBytes, maxSide, maxTerritories, maxFactions, mapsPerAccount, accountBytes, uploadsPerDay, totalBytes, validatorHeapMb, validatorTimeoutSeconds, validatorQueue, uploadsPerMinute };
};

/** A bucket name of S3 and R2. */
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const ACCESS_KEY_ID = /^[A-Za-z0-9]{16,128}$/;
/** An X25519 public key as base64 of its 44 DER bytes; a private key is longer and never passes. */
const BACKUP_PUBLIC_KEY = /^MCowBQYDK2VuAyEA[A-Za-z0-9+/]{43}=$/;

/** An endpoint: scheme, host and port alone, over HTTPS (HTTP on a local host). */
const isEndpoint = (text: string): boolean => viewerOriginOf(text) !== undefined;
/** A ping address: an HTTPS address (HTTP on a local host) of printable characters. */
const isPingUrl = (text: string): boolean => {
  const match = ADDRESS.exec(text);
  return match !== null && /^[\x21-\x7e]{1,512}$/.test(text) && allowedHost(match[1] as string, match[2] as string, match[3]);
};

/** The backup settings, or undefined while every variable is absent; problems are pushed in variable order. */
const backupOf = (env: Readonly<Record<string, string | undefined>>, databasePath: string, problems: string[]): BackupSettings | undefined => {
  const endpoint = given(env.MBRG_BACKUP_ENDPOINT);
  const bucket = given(env.MBRG_BACKUP_BUCKET);
  const accessKeyId = given(env.MBRG_BACKUP_ACCESS_KEY_ID);
  const secretAccessKey = given(env.MBRG_BACKUP_SECRET_ACCESS_KEY);
  const publicKey = given(env.MBRG_BACKUP_PUBLIC_KEY);
  const pingUrl = given(env.MBRG_BACKUP_PING_URL);
  if ([endpoint, bucket, accessKeyId, secretAccessKey, publicKey, pingUrl].every((v) => v === undefined)) return undefined;
  // A database in memory has no file to copy and no folder to keep the copy in.
  if (databasePath === ':memory:') problems.push('MBRG_DATABASE');
  if (endpoint === undefined || !isEndpoint(endpoint)) problems.push('MBRG_BACKUP_ENDPOINT');
  if (bucket === undefined || !BUCKET.test(bucket)) problems.push('MBRG_BACKUP_BUCKET');
  if (accessKeyId === undefined || !ACCESS_KEY_ID.test(accessKeyId)) problems.push('MBRG_BACKUP_ACCESS_KEY_ID');
  if (secretAccessKey === undefined || !SECRET.test(secretAccessKey)) problems.push('MBRG_BACKUP_SECRET_ACCESS_KEY');
  if (publicKey === undefined || !BACKUP_PUBLIC_KEY.test(publicKey)) problems.push('MBRG_BACKUP_PUBLIC_KEY');
  if (pingUrl !== undefined && !isPingUrl(pingUrl)) problems.push('MBRG_BACKUP_PING_URL');
  if (endpoint === undefined || bucket === undefined || accessKeyId === undefined || secretAccessKey === undefined || publicKey === undefined) return undefined;
  return { endpoint, bucket, accessKeyId, secretAccessKey, publicKey, ...(pingUrl === undefined ? {} : { pingUrl }) };
};

/** Reads the settings from an environment object. Variables that are not in `SETTING_VARIABLES` are ignored. */
export function readSettings(env: Readonly<Record<string, string | undefined>>): SettingsResult {
  const problems: string[] = [];
  const credential = env.MBRG_OPERATOR_CREDENTIAL;
  if (!isCredential(credential)) problems.push('MBRG_OPERATOR_CREDENTIAL');
  const maps = mapsOf(env.MBRG_MAPS);
  if (maps === undefined) problems.push('MBRG_MAPS');
  let runningMatchLimit = DEFAULT_RUNNING_MATCH_LIMIT;
  const limitText = env.MBRG_MAX_RUNNING_MATCHES;
  if (limitText !== undefined) {
    if (WHOLE.test(limitText) && Number(limitText) >= 1) runningMatchLimit = Number(limitText);
    else problems.push('MBRG_MAX_RUNNING_MATCHES');
  }
  const databasePath = env.MBRG_DATABASE === undefined || env.MBRG_DATABASE.length === 0 ? DEFAULT_DATABASE_PATH : env.MBRG_DATABASE;
  const clients = clientsOf(env.MBRG_CLIENTS, credential);
  if (clients === undefined) problems.push('MBRG_CLIENTS');
  const allowedOrigins = originsOf(env.MBRG_ALLOWED_ORIGINS);
  if (allowedOrigins === undefined) problems.push('MBRG_ALLOWED_ORIGINS');
  const host = hostOf(env.MBRG_HOST);
  if (host === undefined) problems.push('MBRG_HOST');
  const port = portOf(env.MBRG_PORT);
  if (port === undefined) problems.push('MBRG_PORT');
  const commands = limitOf(env.MBRG_LIMIT_COMMANDS, DEFAULT_LIMITS.commands);
  if (commands === undefined) problems.push('MBRG_LIMIT_COMMANDS');
  const reads = limitOf(env.MBRG_LIMIT_READS, DEFAULT_LIMITS.reads);
  if (reads === undefined) problems.push('MBRG_LIMIT_READS');
  const submissions = limitOf(env.MBRG_LIMIT_SUBMISSIONS, DEFAULT_LIMITS.submissions);
  if (submissions === undefined) problems.push('MBRG_LIMIT_SUBMISSIONS');
  const advances = limitOf(env.MBRG_LIMIT_ADVANCES, DEFAULT_LIMITS.advances);
  if (advances === undefined) problems.push('MBRG_LIMIT_ADVANCES');
  const anonymous = limitOf(env.MBRG_LIMIT_ANONYMOUS, DEFAULT_LIMITS.anonymous);
  if (anonymous === undefined) problems.push('MBRG_LIMIT_ANONYMOUS');
  const streams = limitOf(env.MBRG_LIMIT_STREAMS, DEFAULT_LIMITS.streams);
  if (streams === undefined) problems.push('MBRG_LIMIT_STREAMS');
  const anonymousStreams = limitOf(env.MBRG_LIMIT_ANONYMOUS_STREAMS, DEFAULT_LIMITS.anonymousStreams);
  if (anonymousStreams === undefined) problems.push('MBRG_LIMIT_ANONYMOUS_STREAMS');
  const forcedPhaseSeconds = forcedSecondsOf(env.MBRG_FORCED_PHASE_SECONDS);
  if (forcedPhaseSeconds === undefined) problems.push('MBRG_FORCED_PHASE_SECONDS');
  const publicMaps = publicMapsOf(env.MBRG_PUBLIC_MAPS, maps);
  if (publicMaps === undefined) problems.push('MBRG_PUBLIC_MAPS');
  const d = DEFAULT_PUBLIC_CREATION;
  const minInterval = boundedOf(env.MBRG_PUBLIC_MIN_INTERVAL, d.minInterval, MAX_PUBLIC_SECONDS);
  const minPhase1 = boundedOf(env.MBRG_PUBLIC_MIN_PHASE1, d.minPhase1, MAX_PUBLIC_SECONDS);
  const minPhase2 = boundedOf(env.MBRG_PUBLIC_MIN_PHASE2, d.minPhase2, MAX_PUBLIC_SECONDS);
  const maxInterval = boundedOf(env.MBRG_PUBLIC_MAX_INTERVAL, d.maxInterval, MAX_PUBLIC_SECONDS);
  // A bound set is consistent: minInterval > minPhase1 + minPhase2 and minInterval <= maxInterval (only for values that parsed).
  const intervalBad = minInterval === undefined || (minPhase1 !== undefined && minPhase2 !== undefined && minInterval <= minPhase1 + minPhase2);
  if (intervalBad) problems.push('MBRG_PUBLIC_MIN_INTERVAL');
  if (minPhase1 === undefined) problems.push('MBRG_PUBLIC_MIN_PHASE1');
  if (minPhase2 === undefined) problems.push('MBRG_PUBLIC_MIN_PHASE2');
  if (maxInterval === undefined || (minInterval !== undefined && maxInterval < minInterval)) problems.push('MBRG_PUBLIC_MAX_INTERVAL');
  const maxOpenLobbies = boundedOf(env.MBRG_MAX_OPEN_LOBBIES, d.maxOpenLobbies, MAX_LIMIT);
  if (maxOpenLobbies === undefined) problems.push('MBRG_MAX_OPEN_LOBBIES');
  const maxPublicRunning = boundedOf(env.MBRG_MAX_PUBLIC_RUNNING, d.maxPublicRunning, MAX_LIMIT);
  if (maxPublicRunning === undefined) problems.push('MBRG_MAX_PUBLIC_RUNNING');
  const lobbyExpiryHours = boundedOf(env.MBRG_LOBBY_EXPIRY_HOURS, d.lobbyExpiryHours, MAX_LOBBY_EXPIRY_HOURS);
  if (lobbyExpiryHours === undefined) problems.push('MBRG_LOBBY_EXPIRY_HOURS');
  const maxPlayers = boundedOf(env.MBRG_MAX_PLAYERS, DEFAULT_MAX_PLAYERS, MAX_MAX_PLAYERS);
  if (maxPlayers === undefined) problems.push('MBRG_MAX_PLAYERS');
  const createSource = limitOf(env.MBRG_LIMIT_CREATE_SOURCE, DEFAULT_LIMITS.createSource);
  if (createSource === undefined) problems.push('MBRG_LIMIT_CREATE_SOURCE');
  const createAll = limitOf(env.MBRG_LIMIT_CREATE_ALL, DEFAULT_LIMITS.createAll);
  if (createAll === undefined) problems.push('MBRG_LIMIT_CREATE_ALL');
  const joinSource = limitOf(env.MBRG_LIMIT_JOIN_SOURCE, DEFAULT_LIMITS.joinSource);
  if (joinSource === undefined) problems.push('MBRG_LIMIT_JOIN_SOURCE');
  const joinMatch = limitOf(env.MBRG_LIMIT_JOIN_MATCH, DEFAULT_LIMITS.joinMatch);
  if (joinMatch === undefined) problems.push('MBRG_LIMIT_JOIN_MATCH');
  const trustedProxyHops = hopsOf(env.MBRG_TRUSTED_PROXY_HOPS);
  if (trustedProxyHops === undefined) problems.push('MBRG_TRUSTED_PROXY_HOPS');
  const signIn = signInOf([env.MBRG_DISCORD_CLIENT_ID, env.MBRG_DISCORD_CLIENT_SECRET, env.MBRG_DISCORD_REDIRECT_URI, env.MBRG_VIEWER_ORIGIN], problems);
  const sessionDays = boundedOf(given(env.MBRG_SESSION_DAYS), DEFAULT_SESSION_DAYS, MAX_SESSION_DAYS);
  if (sessionDays === undefined) problems.push('MBRG_SESSION_DAYS');
  const adminIds = adminIdsOf(env.MBRG_ADMIN_IDS);
  if (adminIds === undefined) problems.push('MBRG_ADMIN_IDS');
  const signInLimit = limitOf(given(env.MBRG_LIMIT_SIGNIN), DEFAULT_LIMITS.signIn);
  if (signInLimit === undefined) problems.push('MBRG_LIMIT_SIGNIN');
  const accountLimit = limitOf(given(env.MBRG_LIMIT_ACCOUNT), DEFAULT_LIMITS.account);
  if (accountLimit === undefined) problems.push('MBRG_LIMIT_ACCOUNT');
  const userMaps = userMapsOf(env, databasePath, signIn.on !== undefined, problems);
  const backup = backupOf(env, databasePath, problems);
  if (
    problems.length > 0 ||
    !signIn.ok ||
    sessionDays === undefined ||
    adminIds === undefined ||
    signInLimit === undefined ||
    accountLimit === undefined ||
    userMaps === undefined ||
    !isCredential(credential) ||
    maps === undefined ||
    clients === undefined ||
    allowedOrigins === undefined ||
    host === undefined ||
    port === undefined ||
    commands === undefined ||
    reads === undefined ||
    submissions === undefined ||
    advances === undefined ||
    anonymous === undefined ||
    streams === undefined ||
    anonymousStreams === undefined ||
    forcedPhaseSeconds === undefined ||
    publicMaps === undefined ||
    minInterval === undefined ||
    minPhase1 === undefined ||
    minPhase2 === undefined ||
    maxInterval === undefined ||
    maxOpenLobbies === undefined ||
    maxPublicRunning === undefined ||
    lobbyExpiryHours === undefined ||
    maxPlayers === undefined ||
    createSource === undefined ||
    createAll === undefined ||
    joinSource === undefined ||
    joinMatch === undefined ||
    trustedProxyHops === undefined
  ) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    settings: {
      operatorCredential: credential,
      maps,
      runningMatchLimit,
      databasePath,
      forcedPhaseSeconds,
      maxPlayers,
      publicCreation: { maps: publicMaps, minInterval, minPhase1, minPhase2, maxInterval, maxOpenLobbies, maxPublicRunning, lobbyExpiryHours },
      clients,
      allowedOrigins,
      host,
      port,
      limits: { commands, reads, submissions, advances, anonymous, streams, anonymousStreams, createSource, createAll, joinSource, joinMatch, signIn: signInLimit, account: accountLimit },
      trustedProxyHops,
      accounts: { signIn: signIn.on, sessionDays, adminIds },
      userMaps,
      ...(backup === undefined ? {} : { backup }),
    },
  };
}
