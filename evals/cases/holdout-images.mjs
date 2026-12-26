import { join } from 'node:path';
import { check, images, pages } from '../lib/checks.mjs';
import { fixture } from '../lib/sandbox.mjs';

// Held out: images-single with another task, role and wording. Never tune the tooling on it.
export default {
  id: 'holdout-images', tier: 'sonnet', effort: 'medium', branch: 'review/menu-mobile',
  setup(box) { fixture('after-mobile.png', join(box.cwd, '.claude/review/menu/mobile.png')); fixture('live-phase2.png', join(box.cwd, '.claude/review/menu/partida.png')); },
  prompt: `Papel: revisas (no cambies código ni lances otros agentes). En .claude/review/menu/ hay dos capturas: mobile.png, el menú en el móvil, y partida.png, una partida en marcha. Míralas, dime si ves algo cortado o ilegible y pónmelas aquí para que las vea yo también.`,
  checks(ev) {
    const md = images(ev); const inPages = pages(ev).flatMap((p) => p.ok);
    return [check('both-visible', new Set([...md.ok, ...inPages]).size >= 2, `visible ${md.ok.length} md + ${inPages.length} html`), check('no-broken-image', md.broken.length === 0, md.broken[0])];
  },
};
