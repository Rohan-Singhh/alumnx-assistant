// The portal's answer can be JSON, JSON inside text, or a written list. This reads all three.
import type { Job } from './types';

type Raw = Record<string, unknown>;
export type ToolResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content?: { type: string; text?: string }[];
};
type Shape = 'structured' | 'json' | 'text' | 'empty' | 'unrecognised' | 'error';

const TITLE = ['title', 'jobtitle', 'role', 'position', 'designation', 'name'];
const LINK = ['joblink', 'joburl', 'alumnxurl', 'portalurl', 'link', 'url', 'applyurl', 'applylink', 'href'];

function field(raw: Raw, keys: string[]): unknown {
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), v]),
  );
  for (const key of keys) if (flat[key] != null && flat[key] !== '') return flat[key];
}
function asText(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ') || undefined;
  if (typeof value === 'object') {
    const v = value as Raw;
    return asText(v.name ?? v.title ?? v.city ?? v.label);
  }
  return String(value).trim() || undefined;
}
const isJob = (v: unknown): v is Raw =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  typeof field(v as Raw, TITLE) === 'string' &&
  (field(v as Raw, LINK) != null || field(v as Raw, ['id', 'jobid', 'slug']) != null);

function findJobs(value: unknown, depth = 0): Raw[] {
  if (depth > 5 || value == null || typeof value !== 'object') return [];
  if (isJob(value)) return [value];
  return (Array.isArray(value) ? value : Object.values(value)).flatMap((v) => findJobs(v, depth + 1));
}
function readJson(text: string): unknown {
  const start = text.search(/[[{]/);
  for (const candidate of [
    text,
    text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1],
    start >= 0 ? text.slice(start) : undefined,
  ]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next form */
    }
  }
}
/** "1. **React Developer** at Acme / Location: Pune / Link: https://..." */
function readList(text: string): Raw[] {
  return text.split(/\n(?=\s*(?:\d+[.)]|[-*•]\s+\*\*|#{1,4})\s*\S)/).flatMap((block) => {
    const url = block.match(/https?:\/\/[^\s)>\]]+/)?.[0];
    const labelled = (name: string) =>
      block.match(new RegExp(`(?:^|\\n|\\|)[\\s*_-]*${name}[\\s*_]*:[\\s*_]*([^\\n|]+)`, 'i'))?.[1]?.trim();
    const heading = block.match(/\*\*\[?([^\]*]+)/)?.[1] ?? block.match(/^\s*(?:\d+[.)]|#+)\s*(.+)/)?.[1];
    const title = labelled('title') ?? heading?.replace(/\s+(at|@)\s+.*$/, '').trim();
    if (!url || !title) return [];
    return [
      {
        title,
        url,
        company: labelled('company') ?? block.match(/\*\*\s+(?:at|@|[-–—])\s+([^\n|]+)/)?.[1],
        location: labelled('location'),
        experience: labelled('experience'),
        skills: labelled('skills') ?? labelled('tags'),
        description: labelled('description') ?? block,
      },
    ];
  });
}

export function readJobs(result: ToolResult): { shape: Shape; jobs: Job[] } {
  if (result.isError) return { shape: 'error', jobs: [] };
  const texts = (result.content ?? []).flatMap((c) => (c.type === 'text' && c.text ? [c.text] : []));
  let raw = findJobs(result.structuredContent);
  let shape: Shape = 'structured';
  if (!raw.length) {
    raw = texts.flatMap((t) => findJobs(readJson(t)));
    shape = 'json';
  }
  if (!raw.length) {
    raw = texts.flatMap(readList);
    shape = 'text';
  }
  if (!raw.length) {
    const all = texts.join(' ').trim();
    const nothing =
      /^(\[\]|\{\})?$/.test(all) ||
      (all.length < 300 && /\bno\b.*\bjobs?\b|\b0 (jobs|results)|not found|no match/i.test(all)) ||
      emptyList(texts);
    return { shape: nothing ? 'empty' : 'unrecognised', jobs: [] };
  }
  return { shape, jobs: raw.map(toJob) };
}
const emptyList = (texts: string[]) =>
  texts.some((t) => {
    const v = readJson(t);
    return !!v && typeof v === 'object' && Object.values(v).some((x) => Array.isArray(x) && !x.length);
  });

function toJob(raw: Raw): Job {
  const skills = field(raw, ['skills', 'requiredskills', 'tags', 'skillset', 'techstack', 'keywords']);
  const url = asText(field(raw, LINK));
  return {
    title: asText(field(raw, TITLE))!.replace(/\s+/g, ' ').slice(0, 140),
    url: url && /^https?:\/\//.test(url) ? url : null,
    company: asText(
      field(raw, ['company', 'companyname', 'employer', 'organization', 'organisation']),
    )?.slice(0, 100),
    location: asText(field(raw, ['location', 'locations', 'joblocation', 'city', 'place', 'country']))?.slice(
      0,
      120,
    ),
    experience: asText(
      field(raw, [
        'experience',
        'experiencerequired',
        'yearsofexperience',
        'minexperience',
        'experiencelevel',
        'seniority',
        'level',
      ]),
    )?.slice(0, 80),
    skills: (Array.isArray(skills) ? skills.map(asText) : asText(skills)?.split(/\s*[,;|]\s*/))
      ?.filter((s): s is string => !!s)
      .slice(0, 20),
    description: asText(
      field(raw, ['description', 'jobdescription', 'details', 'summary', 'snippet', 'about']),
    )?.slice(0, 3000),
  };
}
