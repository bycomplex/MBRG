// Spec 052 FR-979 (D8): pure scan of an SVG root tag for its intrinsic size and a copy of the SVG with the missing
// width/height/viewBox written in. Never parses the DOM and never runs scripts: only the opening svg tag is read.
import type { Result } from '@mbrg/shared';

export type SvgScanError =
  | { readonly kind: 'flag-bad-format' }
  | { readonly kind: 'flag-svg-no-size' };

export interface SvgRootSize {
  readonly width: number;
  readonly height: number;
  readonly from: 'attributes' | 'viewBox';
}

export interface PreparedSvg {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

interface Attribute {
  readonly name: string;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly rawValue: string;
}

interface ParsedRoot {
  readonly attrs: readonly Attribute[];
  readonly insertAt: number;
  readonly size: SvgRootSize;
  readonly widthAttr: number | undefined;
  readonly heightAttr: number | undefined;
  readonly viewBox: readonly [number, number, number, number] | undefined;
}

const fail = (kind: SvgScanError['kind']): { ok: false; errors: SvgScanError[] } => ({ ok: false, errors: [{ kind }] });
const isWs = (c: string): boolean => c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f';

function decodeSvgText(bytes: Uint8Array): string | undefined {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (whole, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function parseLength(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const value = decodeEntities(raw).trim();
  if (!/^\+?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:px)?$/.test(value)) return undefined;
  const number = Number(value.replace(/px$/, ''));
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function parseViewBox(raw: string | undefined): readonly [number, number, number, number] | undefined {
  if (raw === undefined) return undefined;
  const text = decodeEntities(raw).trim();
  if (text === '') return undefined;
  const parts = text.split(/[\s,]+/);
  if (parts.length !== 4) return undefined;
  const values = parts.map(Number);
  if (!values.every((value) => Number.isFinite(value))) return undefined;
  const [x, y, width, height] = values as [number, number, number, number];
  if (!(width > 0) || !(height > 0)) return undefined;
  return [x, y, width, height];
}

function skipProlog(text: string): number | undefined {
  let i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  for (;;) {
    while (i < text.length && isWs(text[i]!)) i++;
    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end < 0) return undefined;
      i = end + 2;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) return undefined;
      i = end + 3;
      continue;
    }
    if (text.slice(i, i + 9).toUpperCase() === '<!DOCTYPE') {
      let depth = 0;
      let quote: string | undefined;
      let closed = false;
      i += 9;
      for (; i < text.length; i++) {
        const c = text[i]!;
        if (quote !== undefined) {
          if (c === quote) quote = undefined;
          continue;
        }
        if (c === '"' || c === "'") {
          quote = c;
          continue;
        }
        if (c === '[') {
          depth++;
          continue;
        }
        if (c === ']') {
          depth--;
          continue;
        }
        if (c === '>' && depth <= 0) {
          i++;
          closed = true;
          break;
        }
      }
      if (!closed) return undefined;
      continue;
    }
    break;
  }
  return i;
}

function parseRoot(text: string): { readonly ok: true; readonly root: ParsedRoot } | { readonly ok: false; readonly errors: SvgScanError[] } {
  const start = skipProlog(text);
  if (start === undefined || text[start] !== '<') return fail('flag-bad-format');
  let nameEnd = start + 1;
  while (nameEnd < text.length && !isWs(text[nameEnd]!) && text[nameEnd] !== '>' && text[nameEnd] !== '/') nameEnd++;
  const name = text.slice(start + 1, nameEnd);
  // Unprefixed `<svg>` or a prefixed root such as `<svg:svg>`; the local name must be svg.
  if (name !== 'svg' && !/^[A-Za-z_][A-Za-z0-9._-]*:svg$/.test(name)) return fail('flag-bad-format');

  const attrs: Attribute[] = [];
  let pos = nameEnd;
  let insertAt = -1;
  for (;;) {
    while (pos < text.length && isWs(text[pos]!)) pos++;
    if (pos >= text.length) return fail('flag-bad-format');
    const c = text[pos]!;
    if (c === '>') {
      insertAt = pos;
      break;
    }
    if (c === '/') {
      if (text[pos + 1] !== '>') return fail('flag-bad-format');
      insertAt = pos;
      break;
    }
    const nameStart = pos;
    while (pos < text.length && !isWs(text[pos]!) && text[pos] !== '=' && text[pos] !== '>' && text[pos] !== '/') pos++;
    if (pos === nameStart) return fail('flag-bad-format');
    const name = text.slice(nameStart, pos);
    while (pos < text.length && isWs(text[pos]!)) pos++;
    if (text[pos] !== '=') return fail('flag-bad-format');
    pos++;
    while (pos < text.length && isWs(text[pos]!)) pos++;
    const quote = text[pos];
    if (quote !== '"' && quote !== "'") return fail('flag-bad-format');
    pos++;
    const valueStart = pos;
    while (pos < text.length && text[pos] !== quote) pos++;
    if (pos >= text.length) return fail('flag-bad-format');
    const valueEnd = pos;
    pos++;
    attrs.push({ name, valueStart, valueEnd, rawValue: text.slice(valueStart, valueEnd) });
  }

  const first = (name: string): Attribute | undefined => attrs.find((attr) => attr.name === name);
  const widthAttr = parseLength(first('width')?.rawValue);
  const heightAttr = parseLength(first('height')?.rawValue);
  const viewBox = parseViewBox(first('viewBox')?.rawValue);
  let size: SvgRootSize | undefined;
  if (widthAttr !== undefined && heightAttr !== undefined) {
    size = { width: widthAttr, height: heightAttr, from: 'attributes' };
  } else if (viewBox !== undefined) {
    size = { width: viewBox[2], height: viewBox[3], from: 'viewBox' };
  }
  if (size === undefined) return fail('flag-svg-no-size');
  return { ok: true, root: { attrs, insertAt, size, widthAttr, heightAttr, viewBox } };
}

/** FR-979: intrinsic size of an SVG from its root width/height or viewBox. Pure; never turns XML into DOM nodes. */
export function svgRootSize(bytes: Uint8Array): Result<SvgRootSize, SvgScanError> {
  const text = decodeSvgText(bytes);
  if (text === undefined) return fail('flag-bad-format');
  const parsed = parseRoot(text);
  if (!parsed.ok) return parsed;
  return { ok: true, value: parsed.root.size };
}

/**
 * FR-979 (D8): a copy of the SVG with width/height from viewBox written in when missing (Firefox draws nothing without
 * one) and a viewBox from width/height when missing. Returns the original bytes unchanged when nothing is missing.
 */
export function prepareSvgForImage(bytes: Uint8Array): Result<PreparedSvg, SvgScanError> {
  const text = decodeSvgText(bytes);
  if (text === undefined) return fail('flag-bad-format');
  const parsed = parseRoot(text);
  if (!parsed.ok) return parsed;
  const { root } = parsed;
  const edits: { start: number; end: number; text: string }[] = [];
  let insert = '';
  const first = (name: string): Attribute | undefined => root.attrs.find((attr) => attr.name === name);

  const width = first('width');
  if (width === undefined) insert += ` width="${root.size.width}"`;
  else if (root.widthAttr !== root.size.width) edits.push({ start: width.valueStart, end: width.valueEnd, text: String(root.size.width) });

  const height = first('height');
  if (height === undefined) insert += ` height="${root.size.height}"`;
  else if (root.heightAttr !== root.size.height) edits.push({ start: height.valueStart, end: height.valueEnd, text: String(root.size.height) });

  const viewBoxText = `0 0 ${root.size.width} ${root.size.height}`;
  const viewBox = first('viewBox');
  if (viewBox === undefined) insert += ` viewBox="${viewBoxText}"`;
  else if (root.viewBox === undefined) edits.push({ start: viewBox.valueStart, end: viewBox.valueEnd, text: viewBoxText });

  if (insert !== '') edits.push({ start: root.insertAt, end: root.insertAt, text: insert });
  if (edits.length === 0) return { ok: true, value: { bytes, width: root.size.width, height: root.size.height } };
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return {
    ok: true,
    value: { bytes: new TextEncoder().encode(out), width: root.size.width, height: root.size.height },
  };
}
