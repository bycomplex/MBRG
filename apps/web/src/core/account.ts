// The web side of the accounts of spec 048 (FR-835..FR-839), pure: what the header control shows for the answer of `/me`, the
// avatar address, the sign-in link, and the message of a failed sign-in (`?signin=<code>`, FR-838). No request is made here.
import { SIGN_IN_CODES, isAvatarRef, isDiscordId, isDiscordPlayerId, localPartOf } from '@mbrg/protocol';
import type { Me } from '@mbrg/protocol';
import { STRINGS, currentLanguage } from './strings';

/** What the header control shows: nothing (sign-in is off), the sign-in link, or the account. */
export type AccountState =
  | { readonly state: 'off' }
  | { readonly state: 'out' }
  | { readonly state: 'in'; readonly name: string; readonly avatar: string | undefined; readonly initial: string };

/** The sizes the viewer asks of the Discord CDN: 64 for badges and rows, 128 for the profile header (spec 049 FR-848). */
export type AvatarSize = 64 | 128;

/** The Discord CDN address of an avatar, or none when the user has no avatar or the values are not what the server stores. */
export function avatarUrl(discordId: string, avatar: string | null, size: AvatarSize = 64): string | undefined {
  if (avatar === null || !isDiscordId(discordId) || !isAvatarRef(avatar)) return undefined;
  return `https://cdn.discordapp.com/avatars/${discordId}/${avatar}.png?size=${size}`;
}

/** The Discord user id of a player id `discord:<id>`, or none for any other id (an anonymous player has no avatar, FR-851). */
export const discordIdOf = (playerId: string): string | undefined => (isDiscordPlayerId(playerId) ? localPartOf(playerId) : undefined);

/** FR-847, FR-848: the CDN address of a player's avatar from the player id and the reference the server sent; none for anybody else. */
export function playerAvatarUrl(playerId: string, avatar: string | null | undefined, size: AvatarSize = 64): string | undefined {
  const discordId = discordIdOf(playerId);
  return discordId === undefined || avatar === undefined ? undefined : avatarUrl(discordId, avatar, size);
}

/** The first letter of a name, upper case (shown when there is no avatar). */
export const initialOf = (name: string): string => (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase(currentLanguage());

/** What an avatar slot shows: the image address when the player has a valid one, and always the initial (the fallback under it). */
export interface AvatarSpec {
  readonly url: string | undefined;
  readonly initial: string;
}

/** The avatar slot of a player: the image when the id and the reference are valid (FR-847), else the initial badge. */
export const avatarSpecOf = (playerId: string, avatar: string | null | undefined, name: string, size: AvatarSize = 64): AvatarSpec => ({ url: playerAvatarUrl(playerId, avatar, size), initial: initialOf(name) });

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
