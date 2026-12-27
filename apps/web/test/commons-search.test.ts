import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  commonsContinuationOf,
  commonsPlainText,
  commonsProvenanceFor,
  commonsSourceUrl,
  commonsTitleRank,
  interpretCommonsFile,
  parseCommonsSearch,
  type CommonsFileInfo,
  type CommonsSearchItem,
} from '../src/core/commons-search';
import { checkFlagProvenanceFields } from '../src/core/flag-provenance-fields';
import { ownFileFlagProvenance, ownWorkFlagProvenance, webFlagProvenance } from '../src/core/own-file-provenance';

// Spec 052 FR-979, FR-980: pure interpretation of Commons replies, provenance validation and own-file provenance.

const SHA = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);

const image = (over: Record<string, unknown> = {}) => ({
  url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Galicia.svg',
  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Flag_of_Galicia.svg/120px-Flag_of_Galicia.svg.png',
  sha1: SHA,
  extmetadata: {
    LicenseShortName: { value: 'Public domain' },
    Artist: { value: '<a href="/wiki/User:Ana">Ana</a> &amp; <b>Luis</b>' },
  },
  ...over,
});

const searchPayload = (pages: Record<string, unknown>) => ({ batchcomplete: true, query: { pages } });

describe('spec 052 parseCommonsSearch: search reply as plain data', () => {
  it('keeps SVG, PNG and WebP, ranks flag titles first, coats/maps/logos after and strips HTML from text', () => {
    const result = parseCommonsSearch(
      searchPayload({
        '1': { pageid: 1, index: 1, title: 'File:Coat of arms of Galicia.svg', imageinfo: [image()] },
        '2': { pageid: 2, index: 2, title: 'File:Flag of Galicia.svg', imageinfo: [image()] },
        '3': { pageid: 3, index: 3, title: 'File:Map of Galicia.png', imageinfo: [image({ sha1: 'c'.repeat(40) })] },
        '4': { pageid: 4, index: 4, title: 'File:Logo of Galicia.png', imageinfo: [image({ sha1: 'd'.repeat(40) })] },
        '5': { pageid: 5, index: 5, title: 'File:Galicia banner.webp', imageinfo: [image({ sha1: 'e'.repeat(40) })] },
        '6': { pageid: 6, index: 6, title: 'File:Galicia photo.jpg', imageinfo: [image({ sha1: 'f'.repeat(40) })] },
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const items: readonly CommonsSearchItem[] = result.value;
    expect(items.map((item) => item.title)).toStrictEqual([
      'File:Flag of Galicia.svg',
      'File:Galicia banner.webp',
      'File:Coat of arms of Galicia.svg',
      'File:Map of Galicia.png',
      'File:Logo of Galicia.png',
    ]);
    expect(items[0]).toMatchObject({
      name: 'Flag of Galicia',
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flag_of_Galicia.svg',
      sha1: SHA,
      licenceSummary: 'Public domain',
      author: 'Ana & Luis',
    });
    for (const item of items) {
      expect(item.name).not.toMatch(/<|>|&amp;|&nbsp;/);
      expect(item.author ?? '').not.toMatch(/<|>/);
    }
    expect(commonsTitleRank('File:Flag of Galicia.svg')).toBe(0);
    expect(commonsTitleRank('File:Coat of arms of Galicia.svg')).toBe(2);
    expect(commonsTitleRank('File:Galicia banner.webp')).toBe(1);
  });

  it('returns closed errors for empty results, rate limit and malformed payloads', () => {
    expect(parseCommonsSearch(searchPayload({}))).toStrictEqual({ ok: false, errors: [{ kind: 'commons-empty' }] });
    expect(parseCommonsSearch({ batchcomplete: true })).toStrictEqual({ ok: false, errors: [{ kind: 'commons-empty' }] });
    expect(parseCommonsSearch({ error: { code: 'ratelimited', info: 'slow down' } })).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-rate-limited' }],
    });
    expect(parseCommonsSearch({ error: { code: 'badquery' } })).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(parseCommonsSearch('not an object')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    // Only unsupported formats or missing sha1: no usable result.
    expect(parseCommonsSearch(searchPayload({ '1': { title: 'File:X.jpg', imageinfo: [image()] } }))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-empty' }],
    });
    expect(parseCommonsSearch(searchPayload({ '1': { title: 'File:X.svg', imageinfo: [image({ sha1: 'nope' })] } }))).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-empty' }],
    });
  });
});

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as unknown;

describe('spec 052 real Wikimedia replies (recorded 2026-12-28)', () => {
  it('keeps thumbnails from thumb.wikimedia.org and refuses other thumbnail hosts and a thumb. original', () => {
    const result = parseCommonsSearch(fixture('commons-search-asturias.json'));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.value.map((item) => item.title)).toStrictEqual([
      'File:Flag of Asturias.svg',
      'File:Flag of Asturias (indoor).svg',
      'File:Flag of Asturias (gala).svg',
    ]);
    for (const item of result.value) {
      expect(item.url.startsWith('https://upload.wikimedia.org/')).toBe(true);
      expect(item.thumbUrl?.startsWith('https://thumb.wikimedia.org/')).toBe(true);
    }
    expect(result.value[0]!.sha1).toBe('caefb74c9ba07d45bc1548887a6d38c5625d0634');
    expect(result.value[0]!.licenceSummary).toBe('Public domain');
    expect(result.value[0]!.author).toBe('Banderas');

    const withThumb = (thumburl: string) => {
      const payload = structuredClone(fixture('commons-search-asturias.json')) as { query: { pages: Record<string, { imageinfo: Array<Record<string, unknown>> }> } };
      for (const page of Object.values(payload.query.pages)) page.imageinfo[0]!.thumburl = thumburl;
      return parseCommonsSearch(payload);
    };
    const kept = withThumb('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.svg/120px.png');
    if (!kept.ok) throw new Error(JSON.stringify(kept.errors));
    expect(kept.value[0]!.thumbUrl).toBe('https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.svg/120px.png');
    for (const bad of [
      'https://evil.example/thumb.png',
      'http://thumb.wikimedia.org/thumb.png',
      'https://thumb.wikimedia.org:8443/thumb.png',
      'https://user:pass@thumb.wikimedia.org/thumb.png',
    ]) {
      const refused = withThumb(bad);
      if (!refused.ok) throw new Error(JSON.stringify(refused.errors));
      expect(refused.value[0]!.thumbUrl).toBeUndefined();
    }

    const originalFromThumb = structuredClone(fixture('commons-search-asturias.json')) as { query: { pages: Record<string, { imageinfo: Array<Record<string, unknown>> }> } };
    for (const page of Object.values(originalFromThumb.query.pages)) {
      page.imageinfo[0]!.url = 'https://thumb.wikimedia.org/wikipedia/commons/3/3e/Flag_of_Asturias.svg';
    }
    expect(parseCommonsSearch(originalFromThumb)).toStrictEqual({ ok: false, errors: [{ kind: 'commons-empty' }] });
  });

  it('accepts the real file-info reply with its categories and templates', () => {
    const info = interpretCommonsFile('File:Flag of Asturias.svg', [fixture('commons-fileinfo-asturias.json')]);
    expect(info).toStrictEqual({
      ok: true,
      value: {
        title: 'File:Flag of Asturias.svg',
        sha1: 'caefb74c9ba07d45bc1548887a6d38c5625d0634',
        licence: 'PD',
        licenceSummary: 'Public domain',
        author: 'Banderas',
      },
    });
  });

  it('maps the real busy error and other transient API errors to commons-no-response', () => {
    expect(parseCommonsSearch(fixture('commons-search-busy.json'))).toStrictEqual({ ok: false, errors: [{ kind: 'commons-no-response' }] });
    for (const code of ['maxlag', 'readonly', 'internal_api_error_DBQueryError']) {
      expect(parseCommonsSearch({ error: { code } })).toStrictEqual({ ok: false, errors: [{ kind: 'commons-no-response' }] });
    }
  });
});

describe('spec 052 Commons text is plain text, never HTML', () => {
  it('strips tags and decodes entities, including tags exposed by decoding entities', () => {
    expect(commonsPlainText('<div><a href="https://x">Ana</a><br/>Luis &amp; <b>Co</b>&nbsp;</div>')).toBe('Ana Luis & Co');
    expect(commonsPlainText('<span class="x">CC&#48; 1.0</span>')).toBe('CC0 1.0');
    expect(commonsPlainText('by &lt;img src=x onerror=alert(1)&gt;')).toBe('by');
    expect(commonsPlainText('x &lt;b&gt;hidden&lt;/b&gt; y')).toBe('x hidden y');
    expect(commonsPlainText('&amp;lt;b&amp;gt;nested&amp;lt;/b&amp;gt;')).toBe('nested');
    expect(commonsPlainText(undefined)).toBe('');
  });
});

describe('spec 052 continuation and file-page interpretation', () => {
  const page = (over: Record<string, unknown> = {}) => ({
    title: 'File:Flag of Galicia.svg',
    ns: 6,
    imageinfo: [image()],
    categories: [{ title: 'Category:Flags of Galicia' }],
    templates: [{ title: 'Template:PD-old' }],
    ...over,
  });
  const payload = (over: Record<string, unknown> = {}, cont?: Record<string, string>) => ({
    ...(cont === undefined ? { batchcomplete: true } : { continue: cont }),
    query: { pages: [page(over)] },
  });

  it('reads continuation parameters and refuses malformed or partial continuations', () => {
    expect(commonsContinuationOf({ batchcomplete: true })).toStrictEqual({ ok: true, value: null });
    expect(commonsContinuationOf({ continue: { clcontinue: 'abc', continue: 'categories' } })).toStrictEqual({
      ok: true,
      value: { clcontinue: 'abc', continue: 'categories' },
    });
    expect(commonsContinuationOf({ continue: { iistart: 'x', continue: 'categories|templates' } })).toStrictEqual({
      ok: true,
      value: null,
    });
    expect(commonsContinuationOf({})).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(commonsContinuationOf({ continue: { other: 'x' } })).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(commonsContinuationOf({ continue: { iistart: 'x', continue: 'categories' } })).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
  });

  it('accepts a whole page with PD or CC0, gathers categories and templates and returns plain text', () => {
    const pd = interpretCommonsFile('File:Flag of Galicia.svg', [payload()]);
    expect(pd).toStrictEqual({
      ok: true,
      value: { title: 'File:Flag of Galicia.svg', sha1: SHA, licence: 'PD', licenceSummary: 'Public domain', author: 'Ana & Luis' },
    });
    const cc0 = interpretCommonsFile('File:Flag of Galicia.svg', [
      payload({
        imageinfo: [
          image({
            extmetadata: {
              LicenseShortName: { value: '  CC0  ' },
              Artist: { value: '<span>Author</span>' },
            },
          }),
        ],
      }),
    ]);
    if (!cc0.ok) throw new Error(JSON.stringify(cc0.errors));
    expect(cc0.value.licence).toBe('CC0');
    expect(cc0.value.licenceSummary).toBe('CC0');
    expect(cc0.value.author).toBe('Author');
  });

  it('refuses a dual PD-old + CC BY-SA file and CC BY, whatever the summary says', () => {
    const dual = interpretCommonsFile('File:Flag of Galicia.svg', [
      payload({ templates: [{ title: 'Template:PD-old' }, { title: 'Template:CC-BY-SA-4.0' }] }),
    ]);
    expect(dual).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    const ccby = interpretCommonsFile('File:Flag of Galicia.svg', [
      payload({
        imageinfo: [
          image({
            extmetadata: {
              LicenseShortName: { value: 'CC BY 4.0' },
              Artist: { value: 'Someone' },
            },
          }),
        ],
      }),
    ]);
    expect(ccby).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
  });

  it('decides the licence from the raw summary and raw tags (like the server), cleaning only for display', () => {
    // Cleaning would turn this into "Public domain" and accept it; the raw value is refused as on the server.
    expect(
      interpretCommonsFile('File:Flag of Galicia.svg', [
        payload({
          imageinfo: [
            image({
              extmetadata: {
                LicenseShortName: { value: '<span>Public domain</span>' },
                Artist: { value: 'Ana' },
              },
            }),
          ],
        }),
      ]),
    ).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });

    // Raw tags with an entity that would become a forbidden CC BY-SA marker only after decoding are read raw.
    const rawTags = interpretCommonsFile('File:Flag of Galicia.svg', [
      payload({
        imageinfo: [
          image({
            extmetadata: {
              LicenseShortName: { value: '  Public domain  ' },
              Artist: { value: '<a href="/wiki/User:Ana">Ana</a> &amp; <b>Luis</b>' },
            },
          }),
        ],
        categories: [{ title: 'Category:Flags of Galicia' }],
        templates: [{ title: 'Template:CC&#45;BY-SA-4.0' }],
      }),
    ]);
    expect(rawTags).toStrictEqual({
      ok: true,
      value: {
        title: 'File:Flag of Galicia.svg',
        sha1: SHA,
        licence: 'PD',
        licenceSummary: 'Public domain',
        author: 'Ana & Luis',
      },
    });

    // Raw forbidden tag without entities is still refused.
    expect(
      interpretCommonsFile('File:Flag of Galicia.svg', [
        payload({
          categories: [{ title: 'Category:CC-BY-SA-4.0' }],
        }),
      ]),
    ).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
  });

  it('treats a partial or malformed reply as not valid, never as valid', () => {
    const cont = { clcontinue: 'abc', continue: 'categories' };
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [payload({}, cont)])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    // Complete first reply, but the second reply repeats/never finishes the continuation.
    expect(
      interpretCommonsFile('File:Flag of Galicia.svg', [payload({}, cont), payload({}, cont)]),
    ).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    // Whole page without the categories and templates lists cannot be verified.
    expect(
      interpretCommonsFile('File:Flag of Galicia.svg', [
        { batchcomplete: true, query: { pages: [page({ categories: undefined, templates: undefined })] } },
      ]),
    ).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [{ query: { pages: [page()] } }])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [payload({ redirect: true })])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [payload({ ns: 14 })])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [payload({ imageinfo: [] })])).toStrictEqual({
      ok: false,
      errors: [{ kind: 'commons-unusable' }],
    });
    expect(interpretCommonsFile('File:Flag of Galicia.svg', [])).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
  });
});

describe('spec 052 Commons provenance fields pass the shared check', () => {
  it('builds a wikimedia-commons entry with the Commons link and SHA-1 that checkFlagProvenance accepts', () => {
    const info: CommonsFileInfo = { title: 'File:Flag of Galicia.svg', sha1: SHA, licence: 'PD', licenceSummary: 'Public domain', author: 'Ana' };
    const url = commonsSourceUrl(info.title);
    expect(url).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
    const fields = commonsProvenanceFor(info, SHA256);
    if (!fields.ok) throw new Error(JSON.stringify(fields.errors));
    expect(fields.value).toMatchObject({
      origin: 'wikimedia-commons',
      licence: 'PD',
      sourceUrl: url,
      sourceSha1: SHA,
      author: 'Ana',
    });
    expect(checkFlagProvenanceFields(fields.value, SHA256)).toBe(true);
    expect(commonsProvenanceFor(info, 'bad-cell')).toStrictEqual({ ok: false, errors: [{ kind: 'commons-unusable' }] });
    expect(commonsSourceUrl('Not a file title')).toBeUndefined();
  });
});

describe('spec 052 own-file provenance', () => {
  it('own work is CC0 with the account as author, and web is external-url PD when free use is declared', () => {
    const own = ownFileFlagProvenance({ kind: 'own-work', author: '  Ana  ' });
    if (!own.ok) throw new Error(JSON.stringify(own.errors));
    expect(own.value).toMatchObject({ origin: 'own-work', licence: 'CC0', author: 'Ana' });
    expect(checkFlagProvenanceFields(own.value, SHA256)).toBe(true);

    const web = ownFileFlagProvenance({ kind: 'web', url: 'https://example.org/bandera.png', freeUse: true });
    if (!web.ok) throw new Error(JSON.stringify(web.errors));
    expect(web.value).toStrictEqual({ origin: 'external-url', licence: 'PD', sourceUrl: 'https://example.org/bandera.png' });
    expect(checkFlagProvenanceFields(web.value, SHA256)).toBe(true);
  });

  it('refuses missing author, non-free use, non-https or invalid URLs and routes Wikimedia/Wikipedia links to search', () => {
    expect(ownWorkFlagProvenance('')).toStrictEqual({ ok: false, errors: [{ kind: 'own-flag-invalid-author' }] });
    expect(ownWorkFlagProvenance('Ana\u0000')).toStrictEqual({ ok: false, errors: [{ kind: 'own-flag-invalid-author' }] });
    expect(webFlagProvenance('https://example.org/bandera.png', false)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'own-flag-not-free' }],
    });
    expect(webFlagProvenance('http://example.org/bandera.png', true)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'own-flag-invalid-url' }],
    });
    expect(webFlagProvenance('not a url', true)).toStrictEqual({ ok: false, errors: [{ kind: 'own-flag-invalid-url' }] });
    expect(webFlagProvenance('https://commons.wikimedia.org/wiki/File:Flag_of_Spain.svg', true)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'own-flag-commons-link', url: 'https://commons.wikimedia.org/wiki/File:Flag_of_Spain.svg', title: 'File:Flag of Spain.svg' }],
    });
    expect(webFlagProvenance('https://es.wikipedia.org/wiki/Flag_of_Spain', true)).toStrictEqual({
      ok: false,
      errors: [{ kind: 'own-flag-commons-link', url: 'https://es.wikipedia.org/wiki/Flag_of_Spain' }],
    });
  });
});
