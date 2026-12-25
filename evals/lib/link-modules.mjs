// node link-modules.mjs <from> <repo>: gives <repo> its own node_modules, hard-linked file by file from a cached `npm ci`.
// Workspace links are recreated towards <repo>, never copied, so nothing points outside the sandbox.
import { linkSync, lstatSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

const [from, repo] = process.argv.slice(2);
const WORKSPACES = ['packages', 'apps', 'tools'];
(function walk(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith('.vite')) continue;
    if (e.isSymbolicLink() || lstatSync(join(src, e.name)).isSymbolicLink()) {
      const target = WORKSPACES.map((w) => join(repo, w, e.name)).find((p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } });
      if (target) symlinkSync(target, join(dst, e.name), 'junction');
    } else if (e.isDirectory()) walk(join(src, e.name), join(dst, e.name));
    else linkSync(join(src, e.name), join(dst, e.name));
  }
})(join(from, 'node_modules'), join(repo, 'node_modules'));
