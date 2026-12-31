// Restores a backup object downloaded from the bucket, on the operator's own machine:
//   node --import tsx scripts/backup-restore.ts <backup file> <private key file> <empty folder>
// Use absolute paths (npm runs the workspace from apps/server). Then follow docs/deployment.md "Restoring a backup".
import { readFileSync } from 'node:fs';
import { restoreBackup } from '../src/service/backup-restore';

const [file, keyFile, target] = process.argv.slice(2);
if (file === undefined || keyFile === undefined || target === undefined) {
  console.error('usage: node --import tsx scripts/backup-restore.ts <backup file> <private key file> <empty folder>');
  process.exit(1);
}
try {
  const restored = await restoreBackup({ file, privateKey: readFileSync(keyFile, 'utf8'), target });
  console.log(`restored ${restored.files} files`);
  if (restored.missing.length > 0) {
    console.error(`WARNING: ${restored.missing.length} private map version(s) named by the database are not in the backup: ${restored.missing.join(', ')}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`not restored: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
}
