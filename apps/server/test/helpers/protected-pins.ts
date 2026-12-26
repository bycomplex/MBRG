import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** SHA-256 of a repository file; text is hashed with LF endings. */
const binary = (name: string): boolean => /\.(png|bin)$/.test(name);
export const hashOf = (name: string): string => {
  const bytes = readFileSync(join(ROOT, name));
  const body = binary(name) ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha256').update(body).digest('hex');
};
