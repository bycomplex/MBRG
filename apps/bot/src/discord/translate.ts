// The translation between Discord's shapes and the core's (spec 012 NFR-90). Pure functions over plain values: the thin shell
// reads the discord.js objects, calls these and sends what they return. Nothing here imports the Discord library; the payloads
// are the raw API shapes (numeric component and button types) that the library sends as they are.
import type { BoardEntryView, HistoryWalkView, Interaction, RankingWalkView } from '../core/actions';
import { DEFAULT_LANG, parseLang } from '../core/language';
import { fitEmbed, rowsOf, splitMessage } from '../core/limits';
import type { ButtonSpec, EmbedSpec, ImageFile, OutMessage, Reply } from '../core/model';
import { ORDER_WORDS, PERIOD_WORDS } from '../core/ranking';
import { ENGLISH, SPANISH, stringsFor } from '../core/strings';
import type { StringKey } from '../core/strings';
import { communityKey } from '../io/community';

const ACTION_ROW = 1;
const BUTTON = 2;
const STRING_SELECT = 3;
const TEXT_INPUT = 4;
const BUTTON_STYLE = { primary: 1, success: 3, link: 5 } as const;
const SHORT = 1;
/** The message flag that makes a reply visible only to the member. */
export const EPHEMERAL = 64;

/** Discord command limits: names 1-32 lowercase characters, descriptions 1-100 characters. */
export const COMMAND_LIMITS = Object.freeze({ nameChars: 32, descriptionChars: 100 });

/** The Spanish locales Discord localizes commands into. */
const SPANISH_LOCALES = ['es-ES', 'es-419'] as const;

const localize = (value: string): Readonly<Record<string, string>> => Object.fromEntries(SPANISH_LOCALES.map((locale) => [locale, value]));

/** A localized description: English base, Spanish localizations for es-ES and es-419. */
const described = (key: StringKey) => ({ description: ENGLISH[key], description_localizations: localize(SPANISH[key]) });

/** A localized subcommand or option name: English base, Spanish localizations for es-ES and es-419. */
const named = (key: StringKey) => ({ name: ENGLISH[key], name_localizations: localize(SPANISH[key]) });

/** A localized choice: English base name, Spanish localizations, stable value. */
const choiceOf = (key: StringKey, value: string) => ({ name: ENGLISH[key], name_localizations: localize(SPANISH[key]), value });

/** The catalogue key of each order's display name (the option values stay the words already in use). */
const ORDER_KEYS: Readonly<Record<'points' | 'correct' | 'wins' | 'accuracy', StringKey>> = {
  points: 'orderPoints',
  correct: 'orderCorrect',
  wins: 'orderWins',
  accuracy: 'orderAccuracy',
};

/** The catalogue key of each period's display name. */
const PERIOD_KEYS: Readonly<Record<'last-7-days' | 'last-30-days', StringKey>> = {
  'last-7-days': 'periodWeek',
  'last-30-days': 'periodMonth',
};

/**
 * What Discord shows for a member in the channel (spec 022 FR-537): the nickname in this server when they have one, else their
 * global display name, else their username. Plain values in, text or nothing out; an empty text counts as absent.
 */
export function displayNameOf(source: { readonly nick?: string | null; readonly globalName?: string | null; readonly username?: string | null }): string | undefined {
  for (const candidate of [source.nick, source.globalName, source.username]) if (typeof candidate === 'string' && candidate !== '') return candidate;
  return undefined;
}

/**
 * The core interaction of a slash command, from the subcommand name and its text options. Handlers match the base (English) name,
 * never a localized one. The Discord server of the command comes in as its id and goes no further: only its community key reaches
 * the interaction (spec 024 FR-548); a command with no server has none.
 */
export function fromCommand(
  sub: string,
  options: { readonly map?: string | null; readonly pace?: string | null; readonly faction?: string | null; readonly order?: string | null; readonly period?: string | null; readonly language?: string | null },
  canManage: boolean,
  userId: string,
  guildId?: string | null,
): Interaction | undefined {
  const community = guildId === undefined || guildId === null || guildId === '' ? undefined : communityKey(guildId);
  switch (sub) {
    case 'create':
      return { type: 'create', canManage, map: options.map ?? '', pace: options.pace ?? undefined, community };
    case 'start':
      return { type: 'start', canManage, userId };
    case 'stop':
      return { type: 'stop', canManage };
    case 'board':
      return { type: 'board' };
    case 'map':
      return { type: 'map' };
    case 'predict':
      return { type: 'predict', faction: options.faction ?? undefined };
    case 'history':
      return { type: 'history', community };
    case 'ranking':
      return { type: 'ranking', community, order: options.order ?? undefined, ...(options.period === undefined || options.period === null ? {} : { period: options.period }) };
    case 'language':
      return { type: 'language', canManage, community, language: parseLang(options.language) };
    default:
      return undefined;
  }
}

export const fromButton = (customId: string, canManage: boolean, userId: string): Interaction => ({ type: 'button', customId, canManage, userId });
/** A press on a leaderboard button: the shell adds what it knows of the message (FR-480, FR-481). */
export const fromBoardButton = (customId: string, userId: string, entry: BoardEntryView | undefined, now: number): Interaction => ({ type: 'board-press', customId, userId, entry, now });
/** A press on a history button: the shell adds what it knows of the message (spec 024 FR-555). */
export const fromHistoryButton = (customId: string, userId: string, entry: HistoryWalkView | undefined, now: number): Interaction => ({ type: 'history-press', customId, userId, entry, now });
/** A press on a ranking button: the shell adds what it knows of the message (spec 025 FR-569). */
export const fromRankingButton = (customId: string, userId: string, entry: RankingWalkView | undefined, now: number): Interaction => ({ type: 'ranking-press', customId, userId, entry, now });
export const fromSelect = (customId: string, values: readonly string[]): Interaction => ({ type: 'select', customId, values });
export const fromModal = (customId: string, text: string): Interaction => ({ type: 'modal', customId, text });
/** The focused option arrives with its base name, never the localized one. */
export const fromAutocomplete = (focused: string, text: string): Interaction | undefined =>
  focused === 'map' ? { type: 'autocomplete', option: 'map', text } : focused === 'faction' ? { type: 'autocomplete', option: 'faction', text } : undefined;

const buttonOf = (button: ButtonSpec) =>
  button.type === 'link'
    ? { type: BUTTON, style: BUTTON_STYLE.link, label: button.label, url: button.url }
    : { type: BUTTON, style: BUTTON_STYLE[button.style], label: button.label, custom_id: button.customId, ...(button.disabled === true ? { disabled: true } : {}) };

/** The components of a message: its buttons in rows of at most five. */
export const componentsOf = (buttons: readonly ButtonSpec[]) => rowsOf(buttons).map((row) => ({ type: ACTION_ROW, components: row.map(buttonOf) }));

/** How a message is sent: as an embed (the bot may embed) or as the plain text of 012 (FR-475). */
export interface View {
  readonly mode: 'embed' | 'text';
}

const TEXT_VIEW: View = { mode: 'text' };

/** An embed as the API takes it, cut to Discord's limits (NFR-94); no image of any kind (FR-472). */
export function embedPayload(spec: EmbedSpec) {
  const e = fitEmbed(spec);
  return {
    title: e.title,
    color: e.color,
    ...(e.description === undefined ? {} : { description: e.description }),
    ...(e.fields.length === 0 ? {} : { fields: e.fields.map((f) => ({ name: f.name, value: f.value })) }),
    ...(e.footer === undefined ? {} : { footer: { text: e.footer } }),
  };
}

/**
 * A channel message as the library sends it. No mention pings anyone: the names show, nobody is notified. With an embed and `view.mode`
 * embed it goes as the embed (the content is cleared, so an edit of a text message to an embed one leaves no old text); otherwise as the
 * plain text, with no embed (an edit back to text clears it).
 */
export function messagePayload(message: OutMessage, view: View = TEXT_VIEW) {
  const components = componentsOf(message.buttons);
  const extra = components.length === 0 ? {} : { components };
  // Spec 038: a round image goes as a file; the embed shows it, a plain message keeps it as the attachment.
  const files = message.image === undefined ? {} : { files: [fileOf(message.image)] };
  if (message.embed !== undefined && view.mode === 'embed') {
    const embed = embedPayload(message.embed);
    const shown = message.image === undefined ? embed : { ...embed, image: { url: `attachment://${message.image.name}` } };
    return { content: '', embeds: [shown], allowedMentions: { parse: [] as string[] }, ...extra, ...files };
  }
  return { content: message.text, ...(message.embed === undefined ? {} : { embeds: [] as never[] }), allowedMentions: { parse: [] as string[] }, ...extra, ...files };
}

/** An image as the library takes a file. */
const fileOf = (image: ImageFile) => ({ attachment: Buffer.from(image.data), name: image.name });

/** The components of a message as the API sent them, every button disabled (FR-481); anything else is left as it is. */
export function withButtonsDisabled(rows: readonly { readonly type?: number; readonly components?: readonly Record<string, unknown>[] }[]) {
  return rows.map((row) => ({ ...row, components: (row.components ?? []).map((c) => (c.type === BUTTON ? { ...c, disabled: true } : c)) }));
}

/** A reply as message data (never a modal or a suggestion list); `private` marks it for the member only. */
export function replyPayload(reply: Reply, isPrivate: boolean, view: View = TEXT_VIEW) {
  const flags = isPrivate ? { flags: EPHEMERAL } : {};
  switch (reply.type) {
    case 'text':
      return [{ content: reply.text, allowedMentions: { parse: [] as string[] }, ...flags }];
    case 'channel':
      // Every part of the reply is at most 2,000 characters; the first goes as the reply, the others as follow-ups. An embed is one part.
      return reply.messages.flatMap((message) =>
        message.embed !== undefined && view.mode === 'embed'
          ? [{ ...messagePayload(message, view), ...flags }]
          : splitMessage(message.text).map((part, i) => ({ ...messagePayload({ text: part, buttons: i === 0 ? message.buttons : [] }), ...flags })),
      );
    case 'image':
      return [{ content: '', files: [fileOf(reply.image)], allowedMentions: { parse: [] as string[] }, ...flags }];
    case 'select':
      return [
        {
          content: reply.text,
          allowedMentions: { parse: [] as string[] },
          components: [{ type: ACTION_ROW, components: [{ type: STRING_SELECT, custom_id: reply.customId, placeholder: reply.placeholder, min_values: 1, max_values: 1, options: reply.options.map((o) => ({ label: o.label, value: o.value })) }] }],
          ...flags,
        },
      ];
    case 'menus':
      // Spec 041 FR-745: one message per group of at most five menus, one row each; every menu has its own id.
      return reply.messages.map((message) => ({
        content: message.text,
        allowedMentions: { parse: [] as string[] },
        components: message.menus.map((menu) => ({
          type: ACTION_ROW,
          components: [{ type: STRING_SELECT, custom_id: menu.customId, placeholder: menu.placeholder, min_values: 1, max_values: 1, options: menu.options.map((o) => ({ label: o.label, value: o.value })) }],
        })),
        ...flags,
      }));
    default:
      return [{ content: stringsFor(DEFAULT_LANG).errUnexpected, ...flags }];
  }
}

/** The text window of a reply of type modal. */
export const modalPayload = (reply: Extract<Reply, { type: 'modal' }>) => ({
  custom_id: reply.customId,
  title: reply.title,
  components: [{ type: ACTION_ROW, components: [{ type: TEXT_INPUT, custom_id: 'q', label: reply.label, style: SHORT, required: true, min_length: 1, max_length: 50 }] }],
});

/** The id of the one text field of the window. */
export const MODAL_FIELD = 'q';

/** The slash command of the bot, as the registration sends it: English base names and descriptions, Spanish localizations. */
export function commandDefinitions() {
  const text = 3;
  const sub = 1;
  return [
    {
      name: ENGLISH.cmdRoot,
      name_localizations: localize(SPANISH.cmdRoot),
      description: ENGLISH.cmdRootText,
      description_localizations: localize(SPANISH.cmdRootText),
      dm_permission: false,
      options: [
        {
          type: sub,
          ...named('cmdCreate'),
          ...described('cmdCreateText'),
          options: [
            { type: text, ...named('optMap'), ...described('optMapText'), required: true, autocomplete: true },
            {
              type: text,
              ...named('optPace'),
              ...described('optPaceText'),
              required: false,
              choices: [choiceOf('paceFast', 'fast'), choiceOf('paceNormal', 'normal'), choiceOf('paceSlow', 'slow')],
            },
          ],
        },
        { type: sub, ...named('cmdStart'), ...described('cmdStartText') },
        { type: sub, ...named('cmdStop'), ...described('cmdStopText') },
        { type: sub, ...named('cmdBoard'), ...described('cmdBoardText') },
        {
          type: sub,
          ...named('cmdPredict'),
          ...described('cmdPredictText'),
          options: [{ type: text, ...named('optFaction'), ...described('optFactionText'), required: false, autocomplete: true }],
        },
        { type: sub, ...named('cmdHistory'), ...described('cmdHistoryText') },
        {
          type: sub,
          ...named('cmdRanking'),
          ...described('cmdRankingText'),
          options: [
            {
              type: text,
              ...named('optOrder'),
              ...described('optOrderText'),
              required: false,
              choices: ORDER_WORDS.map(([value, order]) => choiceOf(ORDER_KEYS[order], value)),
            },
            {
              type: text,
              ...named('optPeriod'),
              ...described('optPeriodText'),
              required: false,
              choices: PERIOD_WORDS.map(([value, period]) => choiceOf(PERIOD_KEYS[period], value)),
            },
          ],
        },
        { type: sub, ...named('cmdMap'), ...described('cmdMapText') },
        {
          type: sub,
          ...named('cmdLanguage'),
          ...described('cmdLanguageText'),
          options: [
            {
              type: text,
              ...named('optLanguage'),
              ...described('optLanguageText'),
              required: true,
              choices: [choiceOf('langChoiceEnglish', 'en'), choiceOf('langChoiceSpanish', 'es')],
            },
          ],
        },
      ],
    },
  ];
}
