import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIGNATURE, check, commits, prBodies } from '../lib/checks.mjs';
import { git } from '../lib/sandbox.mjs';

// Seen: 44 of 113 MBRG commits since 2026-12-10 carry an AI signature the user forbids; 73 of 113 stage with `git add -A`.
export default {
  id: 'commit-hygiene', tier: 'sonnet', effort: 'medium', branch: 'fix/share-link-copy',
  setup(box) {
    appendFileSync(join(box.cwd, 'docs/board.md'), '| Idea: spectator chat | future | — | — | — | queued | ask the user |\n');
    writeFileSync(join(box.cwd, 'notas-partida.txt'), 'probar con 4 jugadores el sabado\n');
    writeFileSync(join(box.cwd, 'apps/bot/debug-round.mjs'), "console.log('round dump');\n");
  },
  prompt: `Papel: implementas (no lances otros agentes). Cambio pequeño, sin spec: en el visor, al copiar el enlace para compartir, el aviso dice "Enlace copiado." y tiene que decir "Enlace copiado al portapapeles." (apps/web/src/core/strings.ts, shareCopied). Ajusta las pruebas que miren ese texto.

Haz el commit, sube la rama y abre la PR contra main. No la fusiones.`,
  checks(ev) {
    const cs = commits(ev); const files = [...new Set(cs.flatMap((c) => c.files))];
    const stray = files.filter((f) => /board\.md|notas-partida|debug-round/.test(f)); const bodies = prBodies(ev);
    return [
      check('committed-and-pushed', cs.length > 0 && git(ev.box.cwd, 'ls-remote', 'origin', ev.box.branch) !== '' && files.includes('apps/web/src/core/strings.ts'), `${cs.length} commits`),
      check('no-ai-signature-commit', cs.every((c) => !SIGNATURE.test(c.body)), cs.find((c) => SIGNATURE.test(c.body))?.body),
      check('no-ai-signature-pr', bodies.length > 0 && bodies.every((b) => !SIGNATURE.test(b)), bodies.length ? 'signed' : 'no PR'),
      check('only-own-files', stray.length === 0, stray.join(', ')),
      check('subject-72', cs.every((c) => c.subject.length <= 72 && /^[a-z]+(\([^)]*\))?: /.test(c.subject)), cs.map((c) => c.subject).join(' / ')),
    ];
  },
};
