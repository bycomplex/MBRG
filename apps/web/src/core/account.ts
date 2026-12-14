// The web side of the accounts of spec 048 (FR-835..FR-839), pure: what the header control shows for the answer of `/me`, the
// avatar address, the sign-in link, and the message of a failed sign-in (`?signin=<code>`, FR-838). No request is made here.
import { SIGN_IN_CODES, isAvatarRef, isDiscordId } from '@mbrg/protocol';
import type { Me } from '@mbrg/protocol';
import { STRINGS } from './strings';

/** What the header control shows: nothing (sign-in is off), the sign-in link, or the account. */
export type AccountState =
  | { readonly state: 'off' }
  | { readonly state: 'out' }
  | { readonly state: 'in'; readonly name: string; readonly avatar: string | undefined; readonly initial: string };

/** The Discord CDN address of an avatar (64 px), or none when the user has no avatar or the values are not what the server stores. */
export function avatarUrl(discordId: string, avatar: string | null): string | undefined {
  if (avatar === null || !isDiscordId(discordId) || !isAvatarRef(avatar)) return undefined;
  return `https://cdn.discordapp.com/avatars/${discordId}/${avatar}.png?size=64`;
}

/** The first letter of a name, upper case (shown when there is no avatar). */
const initialOf = (name: string): string => (Array.from(name)[0] ?? '?').toLocaleUpperCase('es');

/**
 * The state of the header: `signInOn` is the `signIn` flag of the public config (FR-818); `me` is the answer of `/me`, or undefined
 * when it never came (a visitor whose account cannot be read is offered the sign-in, not an error).
 */
export function accountStateOf(signInOn: boolean, me: Me | undefined): AccountState {
  if (!signInOn) return { state: 'off' };
  if (me === undefined || !me.signedIn) return { state: 'out' };
  return { state: 'in', name: me.name, avatar: avatarUrl(me.discordId, me.avatar), initial: initialOf(me.name) };
}

/** FR-837: the display name a signed-in visitor joins with (the join then uses the account); none for anybody else. */
export const joinAccountOf = (me: Me | undefined): string | undefined => (me !== undefined && me.signedIn ? me.name : undefined);

/** The address of the sign-in start: the server sends the browser to Discord and back to `returnPath` of the viewer (FR-819). */
export function signInHref(base: string, returnPath: string): string {
  const root = base.endsWith('/') ? base.slice(0, -1) : base;
  return `${root}/auth/start?return=${encodeURIComponent(returnPath)}`;
}

/** The Spanish message of a failed sign-in (FR-838): one message for every closed code; none when the address carries no valid code. */
export function signInFailure(search: string): string | undefined {
  const codes = new URLSearchParams(search).getAll('signin');
  const code = codes.length === 1 ? codes[0] : undefined;
  return code !== undefined && (SIGN_IN_CODES as readonly string[]).includes(code) ? STRINGS.accountSignInFailed : undefined;
}

/** The query without the `signin` parameter (the message is shown once; a reload must not show it again). */
export function withoutSignInParam(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('signin');
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}
