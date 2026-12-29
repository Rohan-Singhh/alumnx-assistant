import { documents, kbVersion } from '@/src/agent/check/document';
import { json, notFound } from '@/src/platform/http';

/** One section of an Alumnx document, so a person can read the words around a quote. */
export async function GET(_: Request, { params }: { params: Promise<{ doc: string; section: string }> }) {
  const { doc, section } = await params;
  const found = doc === 'kb' || doc === 'overview' ? documents[doc].find((s) => s.id === section) : undefined;
  return found
    ? json({ version: kbVersion, id: found.id, title: found.title, lines: found.lines })
    : notFound();
}
