// Turns the two Alumnx documents into numbered JSON files the assistant answers from.
// Usage: npm run kb:build            reads the live documents and reports whether they changed
//        npm run kb:build -- --write writes the result to kb/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { load } from 'cheerio';

const DOCS = {
  kb: '12lz4L7rbOod86ouZ_ir5pd_uwySbnuw6uUKwNaZcd84',
  overview: '1XV5_rqBboCG7tc4SBrIL7GI1VSVTtpEV2TO4MlVrtyk',
};
const clean = (text) => text.replace(/[\u00a0\s]+/g, ' ').trim();

function parse(html) {
  const $ = load(html);
  $('script, style').remove();
  const sections = [{ id: '0', title: 'Cover and contact', lines: [] }];
  let chapter = '0';
  const push = (text, kind = 'p') => {
    const value = clean(text);
    if (value) sections.at(-1).lines.push({ kind, text: value });
  };
  const heading = (text, tag) => {
    const current = Number(chapter.split('.')[0]);
    const top = text.match(/^(\d+)\.\s+(.*)$/);
    const sub = text.match(/^(\d+\.\d+)\s+(.*)$/);
    const match =
      top && Number(top[1]) === current + 1 && tag !== 'h3'
        ? top
        : sub?.[1].startsWith(`${current}.`)
          ? sub
          : null;
    if (match) {
      chapter = match[1];
      sections.push({ id: match[1], title: match[2], lines: [] });
    }
    push(text, 'h');
  };
  const cell = (el) => {
    const parts = $(el).find('p, li');
    return clean(
      parts.length
        ? parts
            .map((_, p) => $(p).text())
            .get()
            .join(' ')
        : $(el).text(),
    );
  };
  const table = (el) => {
    const rows = $(el)
      .find('tr')
      .map((_, r) => [
        $(r)
          .children('td, th')
          .map((_, d) => cell(d))
          .get(),
      ])
      .get()
      .filter((r) => r.some(Boolean));
    const isMatrix = rows.length > 1 && rows[0][0] === '';
    rows.forEach((row, i) => {
      const cells = isMatrix && i ? row.map((c, j) => (j ? `${rows[0][j]}: ${c}` : c)) : row;
      push(`| ${cells.join(' | ')} |`, 'row');
    });
  };
  const walk = (el) =>
    $(el)
      .children()
      .each((_, child) => {
        const tag = child.tagName;
        if (/^h[1-6]$/.test(tag)) heading(clean($(child).text()), tag);
        else if (tag === 'table') table(child);
        else if (tag === 'li') push(`- ${$(child).text()}`, 'li');
        else if (tag === 'p') push($(child).text());
        else walk(child);
      });
  walk($('body'));
  return sections;
}

const kbDir = path.join(import.meta.dirname, '../kb');
const local = process.argv.find((a) => a.startsWith('--from='))?.slice(7);
for (const [name, id] of Object.entries(DOCS)) {
  const html = local
    ? fs.readFileSync(path.join(local, `${name}.html`), 'utf8')
    : await fetch(`https://docs.google.com/document/d/${id}/mobilebasic`).then((r) =>
        r.ok ? r.text() : Promise.reject(new Error(`${name}: ${r.status}`)),
      );
  let sections = parse(html);
  // The overview repeats the Knowledge Base. Only its Talent Hunt chapter is newer.
  if (name === 'overview') sections = sections.filter((s) => s.id === '6' || s.id.startsWith('6.'));
  if (!sections.length) throw new Error(`${name}: no sections found, the layout has changed`);
  const hash = crypto.createHash('sha256').update(JSON.stringify(sections)).digest('hex').slice(0, 12);
  const file = path.join(kbDir, `${name}.json`);
  const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 0, hash: '' };
  if (old.hash === hash) {
    console.log(`${name}: unchanged, version ${old.version}`);
    continue;
  }
  console.log(`${name}: changed since version ${old.version}`);
  if (process.argv.includes('--write')) {
    fs.writeFileSync(file, `${JSON.stringify({ version: old.version + 1, hash, sections }, null, 1)}\n`);
    console.log(`${name}: wrote version ${old.version + 1}. Run the 40 questions before you deploy it.`);
  }
}
