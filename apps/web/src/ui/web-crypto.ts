// The platform digest function of the live viewer (D30): the ONLY module that names the platform `crypto`. It hashes the bytes of
// the map files and the text of a state (FR-308, FR-303). It fails closed: with no digest function (an insecure origin has no
// `crypto.subtle`) nothing is hashed and the caller shows `insecure-origin` before any request.

/** The part of the platform object this module uses; a test passes its own. */
export interface DigestPlatform {
  readonly subtle?: { digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer> };
}

/** True when the platform can hash. */
export function digestAvailable(platform: DigestPlatform | undefined = globalThis.crypto): boolean {
  return typeof platform?.subtle?.digest === 'function';
}

async function digestHex(algorithm: 'SHA-1' | 'SHA-256', bytes: Uint8Array, platform: DigestPlatform | undefined): Promise<string> {
  if (!digestAvailable(platform)) throw new Error('no digest function');
  const view = new Uint8Array(bytes.byteLength);
  view.set(bytes);
  const hash = new Uint8Array(await (platform as Required<DigestPlatform>).subtle.digest(algorithm, view));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The SHA-256 of exactly the bytes of `bytes`, as lower case hex. Rejects when there is no digest function. */
export async function sha256Hex(bytes: Uint8Array, platform: DigestPlatform | undefined = globalThis.crypto): Promise<string> {
  return digestHex('SHA-256', bytes, platform);
}

/** The SHA-1 of exactly the bytes of `bytes`, as lower case hex (the original-file hash of Commons flags). */
export async function sha1Hex(bytes: Uint8Array, platform: DigestPlatform | undefined = globalThis.crypto): Promise<string> {
  return digestHex('SHA-1', bytes, platform);
}

/** The part of the platform object `requestId` uses. */
export interface RandomPlatform {
  getRandomValues(array: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>;
}

/**
 * A client request id for one submission (FR-282): 128 random bits as 32 lower case hex digits, which is a valid local id
 * (FR-297). The web test client draws one per submission and reuses it on a retry. Throws when there is no random source.
 */
export function requestId(platform: RandomPlatform | undefined = globalThis.crypto): string {
  if (typeof platform?.getRandomValues !== 'function') throw new Error('no random source');
  const bytes = platform.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A 32-bit unsigned integer from the platform random source (used for invented maps). */
export function randomUint32(platform: RandomPlatform | undefined = globalThis.crypto): number {
  if (typeof platform?.getRandomValues !== 'function') throw new Error('no random source');
  const bytes = platform.getRandomValues(new Uint8Array(new ArrayBuffer(4)));
  return ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
}
