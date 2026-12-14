// Spec 048 FR-835, FR-836, FR-838, FR-839 (web UI): the header control of Landing and Create Match, the delete confirmation and the
// failed sign-in message. The page has no DOM in these tests: the wording, the stylesheet and the wiring are checked, and the
// screens themselves are reviewed in screenshots (.claude/review/048/).
import { describe, expect, it } from 'vitest';
import { STRINGS } from '../src/core/strings';
import { ACCOUNT_CSS } from '../src/ui/account-style';
import controlSource from '../src/ui/account-control.ts?raw';
import startShell from '../src/ui/live-start.ts?raw';
import { codeOnly, languageViolations, stripComments } from './helpers/scan';

describe('FR-835 FR-836 FR-838 FR-839 the wording', () => {
  it('FR-835 the control and the menu say what the spec says', () => {
    expect(STRINGS.accountSignIn).toBe('Entrar con Discord');
    expect(STRINGS.accountSignOut).toBe('Cerrar sesión');
    expect(STRINGS.accountDelete).toBe('Borrar cuenta');
  });

  it('FR-836 the confirmation says what is deleted and what stays, and offers a way back', () => {
    const text = STRINGS.accountDeleteText.toLowerCase();
    expect(text).toContain('se borran');
    expect(text).toContain('se conservan');
    expect(STRINGS.accountDeleteTitle.trim()).not.toBe('');
    expect(STRINGS.accountDeleteConfirm).not.toBe(STRINGS.accountDeleteCancel);
    expect(STRINGS.accountDeleteCancel).toBe('Cancelar');
  });

  it('FR-838 FR-839 every account string is non-empty copy of the single strings module', () => {
    const keys = Object.keys(STRINGS).filter((key) => key.startsWith('account'));
    expect(keys.length).toBeGreaterThanOrEqual(10);
    for (const key of keys) expect(STRINGS[key as keyof typeof STRINGS].trim().length, key).toBeGreaterThan(0);
  });
});

describe('FR-835 the stylesheet', () => {
  it('FR-835 uses only --hud-* tokens, data-layout (no width media queries) and 44 px phone targets', () => {
    expect(ACCOUNT_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    for (const m of ACCOUNT_CSS.matchAll(/rgba?\([^)]*\)/g)) expect(m[0], m[0]).toMatch(/^rgba\(0, 0, 0, /);
    expect(ACCOUNT_CSS).not.toMatch(/@media[^{]*(?:min|max)-width/);
    expect(ACCOUNT_CSS).toContain('[data-layout="phone"]');
    expect(ACCOUNT_CSS).toMatch(/min-height:\s*44px/);
    expect(ACCOUNT_CSS).not.toMatch(/outline:\s*(?:none|0)\b/);
  });
});

describe('FR-835 FR-836 FR-838 the wiring', () => {
  const code = stripComments(controlSource);
  const bare = codeOnly(controlSource);

  it('FR-835 the sign-in is a link to the server start route; the menu is a labelled popup closed by Escape', () => {
    expect(code).toContain('signInHref(');
    expect(code).toContain('STRINGS.accountSignIn');
    expect(code).toContain('STRINGS.accountSignOut');
    expect(code).toContain('STRINGS.accountDelete');
    expect(code).toContain("'aria-haspopup'");
    expect(code).toContain("'aria-expanded'");
    expect(code).toContain("'Escape'");
  });

  it('FR-835 every way of closing the menu removes the document listeners: only closeMenu() closes it', () => {
    expect(code.match(/setOpen\(false\)/g)?.length).toBe(1);
    expect(code.match(/closeMenu\(\)/g)?.length).toBeGreaterThanOrEqual(5);
  });

  it('FR-836 the delete asks first in an alert dialog and only the confirm button calls the server', () => {
    expect(code).toContain("'alertdialog'");
    expect(code).toContain('STRINGS.accountDeleteText');
    expect(code.match(/\.deleteAccount\(/g)?.length).toBe(1);
    expect(code.match(/\.signOut\(/g)?.length).toBe(1);
  });

  it('FR-838 a failed sign-in shows its message once and leaves the address without the parameter', () => {
    expect(code).toContain('signInFailure(');
    expect(code).toContain('withoutSignInParam(');
    expect(code).toContain("'alert'");
  });

  it('FR-835 the control builds its nodes with text content only, loads the avatar without a referrer, and makes no request itself', () => {
    expect(bare).not.toMatch(/\binnerHTML\b|\binsertAdjacentHTML\b/);
    expect(bare).not.toMatch(/\bfetch\s*\(/);
    expect(code).toContain('no-referrer');
    expect(languageViolations(controlSource)).toStrictEqual([]);
  });

  it('FR-835 Landing and Create Match both mount the control, and the control asks only when the config says sign-in is on', () => {
    expect(codeOnly(startShell).match(/mountAccount\(/g)?.length).toBe(2);
    expect(code).toContain('.signIn');
    expect(code).toContain('.me()');
  });
});
