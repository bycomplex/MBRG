// UserPromptSubmit hook: when another T3 thread sends a brief, repeats next to it the two rules of AGENTS.md that agents forget
// by the end of the task. The user's own messages get nothing. Measured in evals/ (report-length, mockup-interactive).
import { readFileSync } from 'node:fs';

const { prompt = '' } = JSON.parse(readFileSync(0, 'utf8') || '{}');
if (/^\s*\[T3 Code: the agent in T3 thread/.test(prompt)) {
  const lines = [
    'Project rules for this brief (AGENTS.md), if you are the one carrying it out:',
    '- Your last message is the final report: about 150 words, even when the brief asks for many things or the work was long (drafts usually come out at twice what was intended). Five items, one or two short sentences each: result with branch, PR and SHA; tests; deviations; untested; decisions for the user. No tables, no headings, no file or test lists: that is in PROGRESS.md, link it.',
  ];
  if (/mockup|maqueta|propuesta|diseñ|\bdesign/i.test(prompt)) lines.push('- A mockup is clickable HTML with a desktop/mobile switch. Before html_render, call the Skill tool with `unslop-ui` on that HTML and apply it: it is a step of making the mockup, not something to offer afterwards.');
  process.stdout.write(lines.join('\n'));
}
