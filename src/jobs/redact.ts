import { findPhoneNumbersInText } from 'libphonenumber-js/max';

/** Removes phone numbers and emails where it can find them, before any model or portal sees the text. */
export function redact(input: string): string {
  let text = input.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  // Year ranges look like phone numbers to a phone parser, so set them aside first.
  const years: string[] = [];
  text = text.replace(
    /\b(?:\d{1,2}[/.-])?(?:19|20)\d{2}\s*(?:-|–|—|to)\s*(?:\d{1,2}[/.-])?(?:19|20)\d{2}\b/g,
    (m) => {
      years.push(m);
      return `\u0001${String.fromCharCode(0xe000 + years.length - 1)}\u0001`;
    },
  );
  text = text
    .replace(/(?:[a-z\d._%+-] ){3,}@ (?:[a-z\d.-] ?){4,}/gi, '[email removed] ')
    .replace(
      /[\p{L}\d._%+-]+\s*(?:@|\[at\]|\(at\))\s*[\p{L}\d-]+(?:\s*(?:\.|\[dot\]|\(dot\))\s*[\p{L}\d-]+)+/giu,
      '[email removed]',
    )
    .replace(/[\p{L}\d._%+-]+ (?:AT|at) [\p{L}\d-]+(?: (?:DOT|dot) [\p{L}\d-]+)+/gu, '[email removed]');
  for (const found of [...findPhoneNumbersInText(text, 'IN')].reverse()) {
    text = `${text.slice(0, found.startsAt)}[phone removed]${text.slice(found.endsAt)}`;
  }
  return text
    .replace(/(?<![\d.])(?:\+?91[\s-]*)?0?[6-9]\d(?:[\s.-]*\d){8}(?!\d)/g, '[phone removed]')
    .replace(/\u0001(.)\u0001/g, (_, c: string) => years[c.charCodeAt(0) - 0xe000]);
}
