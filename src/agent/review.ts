// Turns the model's draft into blocks that may be sent, or into a list of what is wrong with it.
import type { Block, JobCard } from '../contracts';
import type { JobsResult } from '../jobs/match';
import { checkClaim, checkUnquoted, isSafeQuestion } from './check';
import { describeJob, type Context } from './context';
import { missingText, plainText, safeTopic, type Lang } from './fixed-text';
import { Draft, type AgentTurn, type DraftBlock } from './tools';

export type Review = { good: Block[]; problems: { block: number; errors: string[] }[]; lang: Lang };

export function reviewDraft(args: unknown, turn: AgentTurn, jobs: JobsResult | undefined): Review {
  const draft = Draft.safeParse(args);
  if (!draft.success) {
    return {
      good: [],
      problems: [{ block: 0, errors: ['the reply does not match the expected shape'] }],
      lang: 'en',
    };
  }
  const review: Review = {
    good: [],
    problems: [],
    lang: draft.data.lang === 'other' ? 'en' : draft.data.lang,
  };
  draft.data.blocks.forEach((block, i) => {
    const result = reviewBlock(block, turn, jobs, review.lang);
    if (Array.isArray(result)) review.problems.push({ block: i + 1, errors: result });
    else review.good.push(result);
  });
  return review;
}

/** A finished block, or the reasons it was refused. */
function reviewBlock(
  draft: DraftBlock,
  turn: AgentTurn,
  jobs: JobsResult | undefined,
  lang: Lang,
): Block | string[] {
  const text = draft.text?.trim() ?? '';
  if (draft.source === 'missing') {
    const topic = safeTopic(draft.topic ?? '');
    return { source: 'missing', topic, text: missingText(topic, lang, turn.turnId) };
  }
  if (draft.source === 'plain') {
    const kind = draft.plain_kind ?? 'ask';
    if (kind !== 'ask') return { source: 'plain', text: plainText(kind, lang, turn.turnId) };
    return isSafeQuestion(text)
      ? { source: 'plain', text }
      : ['a "plain" block may only ask one short question, with no facts in it'];
  }
  if (!text) return ['the text is empty'];

  const said = `${turn.context.said}\n${turn.text}`;
  if (draft.source === 'kb' || draft.source === 'overview') {
    const check = checkClaim(text, draft.quotes ?? [], draft.source, said);
    return check.ok ? { source: draft.source, text, cites: check.cites } : check.errors;
  }
  const resume = describePerson(turn.context);
  if (draft.source === 'profile') {
    const check = checkUnquoted(text, { data: resume, said });
    return check.ok ? { source: 'profile', text } : check.errors;
  }
  const refs = [...new Set(draft.job_refs ?? [])];
  const shown = new Map<string, JobCard>(
    [...turn.context.shownJobs, ...(jobs?.jobs ?? [])].map((job) => [job.ref, job]),
  );
  if (!refs.length || !refs.every((ref) => shown.has(ref)))
    return ['list the refs of jobs shown in this chat in job_refs'];
  const data = [
    resume,
    jobs?.text,
    `${refs.length}`,
    ...refs.map((ref) => describeJob(shown.get(ref)!)),
  ].join('\n');
  const check = checkUnquoted(text, { data, said });
  return check.ok ? { source: 'job', text, jobRefs: refs } : check.errors;
}

function describePerson({ profile }: Context): string {
  const { resume } = profile;
  const facts = [profile.city, profile.targetRole, profile.workMode];
  if (resume)
    facts.push(...resume.titles, ...resume.skills, ...resume.education, resume.city, `${resume.years} years`);
  return facts.filter(Boolean).join('\n');
}
