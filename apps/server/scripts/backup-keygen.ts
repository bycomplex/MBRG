// Makes the key pair of the backups, on the operator's own machine:
//   node --import tsx scripts/backup-keygen.ts <file for the private key>
// The private key goes to the file (never overwritten); the public key is printed, to be set as MBRG_BACKUP_PUBLIC_KEY.
import { writeFileSync } from 'node:fs';
import { generateBackupKeys } from '../src/service/backup-format';

const [file] = process.argv.slice(2);
if (file === undefined) {
  console.error('usage: node --import tsx scripts/backup-keygen.ts <file for the private key>');
  process.exit(1);
}
const keys = generateBackupKeys();
try {
  writeFileSync(file, `${keys.privateKey}\n`, { flag: 'wx', mode: 0o600 });
} catch {
  console.error('the private key was not written: the file exists already or cannot be created');
  process.exit(1);
}
console.log(`private key written to the file: keep it off the server, and keep a second copy (without it no backup can be opened)`);
console.log(`MBRG_BACKUP_PUBLIC_KEY=${keys.publicKey}`);
