// Prints the test files a documentation-only change can affect, or nothing, which means the full suite.
// Every doubt (no base commit, a git error, any other file) ends in the full suite.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DOC = /^(?:docs|specs)\/|^[^/]+\.md$/;
/** What a test that reads documentation has in its source. Matching too much only runs more tests. */
const READS_DOCS = '(docs|specs)[\'"`/]|\\.md([^a-zA-Z]|$)';

export function isDocsOnly(files: readonly string[]): boolean {
  return files.length > 0 && files.every((file) => DOC.test(file));
}

/** `readers`: every test-side file that mentions documentation. */
export function testsToRun(readers: readonly string[]): string[] {
  // A helper that reads documentation can feed any test.
  return readers.every((file) => file.endsWith('.test.ts')) ? [...readers] : [];
}

const git = (args: string[]): string[] => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // --no-renames: a file moved out of the code still counts as a code change.
    if (isDocsOnly(git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']))) {
      console.log(testsToRun(git(['grep', '-lE', READS_DOCS, '--', 'packages/*/test/**', 'tools/*/test/**', 'apps/*/test/**'])).join(' '));
    }
  } catch (error) {
    console.error('full suite:', error instanceof Error ? error.message : error);
  }
}
