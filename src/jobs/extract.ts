// Gets the text out of a resume. No model is involved, so a bad file costs nothing.
import zlib from 'node:zlib';
import mammoth from 'mammoth';
import { getDocumentProxy } from 'unpdf';
import WordExtractor from 'word-extractor';
import type { FileKind } from '../contracts';
import { AppError } from '../platform/errors';

const MAX_PAGES = 8;
const MAX_CHARS = 20_000;
const MAX_UNPACKED = 30_000_000;

/** Goes by the file's own bytes. A name or a declared type can lie. */
function fileKind(bytes: Uint8Array): 'pdf' | 'docx' | 'doc' | null {
  const starts = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'pdf';
  if (starts(0x50, 0x4b, 0x03, 0x04)) return 'docx';
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) return 'doc';
  return null;
}
export const asFileKind = (bytes: Uint8Array): FileKind | null => {
  const kind = fileKind(bytes);
  return kind === null ? null : kind === 'pdf' ? 'pdf' : 'word';
};

export async function extractText(bytes: Uint8Array): Promise<string> {
  const kind = fileKind(bytes);
  if (!kind) throw new AppError('bad_file', 'That file isn’t a PDF or a Word document.');
  let text: string;
  try {
    text =
      kind === 'pdf'
        ? await readPdf(bytes)
        : kind === 'docx'
          ? await readDocx(Buffer.from(bytes))
          : await readDoc(Buffer.from(bytes));
  } catch (error) {
    if (error instanceof AppError) throw error;
    const locked = error instanceof Error && /password/i.test(`${error.name} ${error.message}`);
    throw new AppError(
      'bad_file',
      locked
        ? 'That file is locked with a password. Please send an unlocked copy.'
        : 'I couldn’t open that file. It may be damaged.',
    );
  }
  const clean = text
    .replace(/\u0000/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);
  if (clean.replace(/\s/g, '').length < 60) {
    throw new AppError(
      'bad_file',
      'I can’t find any text in that file. It may be a scan. Please send a Word file or a PDF with selectable text.',
    );
  }
  return clean;
}

async function readPdf(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  let text = '';
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES) && text.length < MAX_CHARS; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    text +=
      content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join('') +
      '\n';
  }
  return text;
}

async function readDocx(file: Buffer): Promise<string> {
  assertUnpacksSmall(file);
  return (await mammoth.extractRawText({ buffer: file })).value;
}
const readDoc = async (file: Buffer) => (await new WordExtractor().extract(file)).getBody();

/**
 * A Word file is a zip, and a small zip can unpack to gigabytes. The size it declares can be forged,
 * so this really unpacks each part, with a hard stop.
 */
function assertUnpacksSmall(zip: Buffer): void {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  let at = zip.readUInt32LE(end + 16);
  let total = 0;
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (method === 0) total += packed;
    else total += inflatedSize(zip.subarray(start, start + packed), MAX_UNPACKED - total);
    if (total > MAX_UNPACKED) throw tooBig();
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
}
const tooBig = () =>
  new AppError('bad_file', 'That Word file is too large to open safely. Please send a PDF.');
function inflatedSize(data: Buffer, room: number): number {
  try {
    return zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, room) }).length;
  } catch (error) {
    throw (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? tooBig() : error;
  }
}
