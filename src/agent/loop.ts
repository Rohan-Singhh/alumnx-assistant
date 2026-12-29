// The agent. The model may answer, use a tool, or ask one question back, in at most four steps.
// Whatever it decides to say then goes through the source check before anyone sees it.
import type { Content, Part } from '@google/genai';
import type { Block, Outcome, Profile, Reply } from '../contracts';
import type { Spender } from '../costs/budget';
import { cityOf } from '../jobs/fields';
import { matchSavedResume, searchJobs, type JobsContext, type JobsReply } from '../jobs/match';
import { normal } from '../jobs/read';
import { db } from '../platform/db';
import { log } from '../platform/log';
import { checkAgainst, checkClaim } from './check';
import { kbVersion } from './check/document';
import { describeJob, latestMessage, type Context } from './context';
import { isSafeQuestion, missingText, plainText, safeTopic, type Lang } from './fixed-text';
import { SYSTEM } from './prompt';
import { generate } from './provider';
import { Args, DECLARATIONS, Draft, isWork, type DraftBlock } from './tools';

const MAX_STEPS = 4;
type Turn = { turnId: string; text: string; context: Context; spender: Spender; signal: AbortSignal; onStage: JobsContext['onStage']; visitorId: string };

export async function runAgent(turn: Turn): Promise<Reply> {
  const { context } = turn;
  const contents: Content[] = [...context.history, latestMessage(turn.text, context)];
  const jobsContext: JobsContext = {
    visitorId: turn.visitorId, profile: context.profile, nextRef: context.nextRef, spender: turn.spender, signal: turn.signal, onStage: turn.onStage,
  };
  let jobs: JobsReply | undefined;
  let saved: Reply['savedPreference'];
  let retried = false;
  let best: Checked | undefined;

  for (let step = 1; step <= MAX_STEPS + 1; step++) {
    turn.onStage(retried ? 'checking' : 'thinking');
    const answer = await generate({
      stage: retried ? 'agent_retry' : 'agent', system: SYSTEM, contents, maxOutput: 3000, timeoutMs: 25_000, signal: turn.signal,
      tools: { declarations: DECLARATIONS, only: retried || step >= MAX_STEPS ? ['reply'] : undefined },
    }, turn.spender);

    if (!answer.calls.length) { // A safety stop, a length stop, or plain text.
      log('agent_no_call', { turn: turn.turnId, finish: answer.finish });
      if (retried) break;
      retried = true;
      contents.push({ role: 'user', parts: [{ text: 'Answer by calling the function "reply". Keep it short.' }] });
      continue;
    }
    contents.push(answer.content); // Unchanged, because it carries the model's thought signature.

    // Every function call needs exactly one response, matched by id.
    const responses: Part[] = [];
    const respond = (call: { name: string; id?: string }, response: Record<string, unknown>) =>
      responses.push({ functionResponse: { name: call.name, id: call.id, response } });
    const reply = answer.calls.find((c) => c.name === 'reply');
    let searched = false;
    let alsoAsked = !!saved;
    for (const call of answer.calls) {
      if (call === reply) continue;
      if (!isWork(call.name)) { respond(call, { error: 'there is no such function' }); continue; }
      const args = Args[call.name].safeParse(call.args);
      if (!args.success) { respond(call, { error: 'the arguments do not match' }); continue; }
      if (call.name === 'save_preference') {
        const wanted = args.data as { key: 'city' | 'work_mode' | 'target_role'; value: string };
        const done = await savePreference(turn.visitorId, wanted, `${context.said}\n${turn.text}`, context.profile);
        if (done) saved = done;
        alsoAsked = true;
        respond(call, { saved: !!done });
        continue;
      }
      if (jobs) { respond(call, { error: 'already searched for this message' }); continue; }
      const a = args.data as { keyword: string; city?: string; work_mode?: Profile['workMode']; role?: string; also_asked: boolean };
      const wanted = { city: a.city, mode: a.work_mode, role: a.role };
      jobs = call.name === 'search_jobs' ? await searchJobs({ ...wanted, keyword: a.keyword }, jobsContext) : await matchSavedResume(wanted, jobsContext);
      searched = true;
      alsoAsked ||= a.also_asked;
      respond(call, { summary: jobs.text, jobs: jobs.jobs.map(describeJob) });
    }
    // Nothing but jobs was asked, and code has already written that answer.
    if (jobs && searched && !alsoAsked) return jobsOnly(jobs, saved);
    if (reply && searched) { respond(reply, { ignored: 'Read the search results first, then reply.' }); contents.push({ role: 'user', parts: responses }); continue; }
    if (!reply) { contents.push({ role: 'user', parts: responses }); continue; }

    turn.onStage('checking');
    const result = checkDraft(reply.args, turn, jobs);
    if (!best || result.good.length >= best.good.length) best = result;
    if (!result.errors.length || retried) break;
    log('reply_rejected', { turn: turn.turnId, blocks: result.errors.length });
    retried = true;
    respond(reply, { rejected: result.errors, fix: 'Correct these blocks and send the whole reply again. If the document does not say it, use "missing".' });
    contents.push({ role: 'user', parts: responses });
  }
  return assemble(best, turn, jobs, saved);
}

type Checked = { good: Block[]; errors: { block: number; problems: string[] }[]; lang: Lang };

function checkDraft(args: Record<string, unknown>, turn: Turn, jobs: JobsReply | undefined): Checked {
  const draft = Draft.safeParse(args);
  if (!draft.success) return { good: [], errors: [{ block: 0, problems: ['the reply does not match the expected shape'] }], lang: 'en' };
  const lang: Lang = draft.data.lang === 'other' ? 'en' : draft.data.lang;
  const good: Block[] = [];
  const errors: Checked['errors'] = [];
  draft.data.blocks.forEach((b, i) => {
    const result = checkBlock(b, turn, jobs, lang);
    if ('source' in result) good.push(result);
    else errors.push({ block: i + 1, problems: result.problems });
  });
  return { good, errors, lang };
}

function checkBlock(b: DraftBlock, turn: Turn, jobs: JobsReply | undefined, lang: Lang): Block | { problems: string[] } {
  const { context } = turn;
  const said = `${context.said}\n${turn.text}`;
  const text = b.text?.trim() ?? '';
  if (b.source === 'missing') {
    const topic = safeTopic(b.topic ?? '');
    return { source: 'missing', topic, text: missingText(topic, lang, turn.turnId) };
  }
  if (b.source === 'plain') {
    if (b.plain_kind && b.plain_kind !== 'ask') return { source: 'plain', text: plainText(b.plain_kind, lang, turn.turnId) };
    return isSafeQuestion(text) ? { source: 'plain', text } : { problems: ['a "plain" block may only ask one short question, with no facts in it'] };
  }
  if (!text) return { problems: ['the text is empty'] };
  if (b.source === 'kb' || b.source === 'overview') {
    const result = checkClaim(text, b.quotes ?? [], b.source, said);
    return result.ok ? { source: b.source, text, cites: result.cites } : { problems: result.errors };
  }
  const resume = context.profile.resume;
  const aboutPerson = [said, context.profile.city, context.profile.targetRole, context.profile.workMode,
    resume && [...resume.titles, ...resume.skills, ...resume.education, resume.city, `${resume.years} years`].join('\n')].filter(Boolean).join('\n');
  if (b.source === 'profile') {
    const result = checkAgainst(text, aboutPerson);
    return result.ok ? { source: 'profile', text } : { problems: result.errors };
  }
  const known = [...context.shownJobs, ...(jobs?.jobs ?? [])];
  const refs = b.job_refs ?? [];
  const chosen = known.filter((j) => refs.includes(j.ref));
  if (!refs.length || chosen.length !== new Set(refs).size) return { problems: ['list the refs of jobs shown in this chat in job_refs'] };
  const result = checkAgainst(text, `${aboutPerson}\n${chosen.map(describeJob).join('\n')}\n${jobs?.text ?? ''}\n${chosen.length}`);
  return result.ok ? { source: 'job', text, jobRefs: refs } : { problems: result.errors };
}

function assemble(checked: Checked | undefined, turn: Turn, jobs: JobsReply | undefined, saved: Reply['savedPreference']): Reply {
  const blocks = [...(checked?.good ?? [])];
  const lang = checked?.lang ?? 'en';
  // Whatever failed the check twice is dropped, and the person is told there is a gap.
  const dropped = !checked || checked.errors.length > 0;
  if (jobs?.text && !blocks.some((b) => b.source === 'job')) blocks.push({ source: 'job', text: jobs.text, jobRefs: jobs.jobs.map((j) => j.ref) });
  if (dropped && !blocks.some((b) => b.source === 'missing')) {
    const topic = blocks.length ? 'the rest of that' : 'that';
    blocks.push({ source: 'missing', topic, text: missingText(topic, lang, turn.turnId) });
  }
  return {
    outcome: outcomeOf(blocks, jobs), blocks, jobs: jobs?.jobs ?? [], close: jobs?.close, removed: jobs?.removed, jobsSavedAt: jobs?.jobsSavedAt,
    askForResume: jobs?.askForResume, savedPreference: saved, showContact: blocks.some((b) => b.source === 'missing'), kbVersion,
  };
}
function outcomeOf(blocks: Block[], jobs?: JobsReply): Outcome {
  const has = (...s: Block['source'][]) => blocks.some((b) => s.includes(b.source));
  if (has('missing')) return has('kb', 'overview', 'profile', 'job') ? 'partial' : 'not_in_kb';
  if (jobs) return 'jobs';
  return has('kb', 'overview', 'profile', 'job') ? 'answered' : 'chat';
}
export function jobsOnly(jobs: JobsReply, saved?: Reply['savedPreference']): Reply {
  const { text, found: _, ...rest } = jobs;
  return { ...rest, outcome: 'jobs', blocks: [{ source: 'job', text, jobRefs: jobs.jobs.map((j) => j.ref) }], savedPreference: saved, showContact: false, kbVersion };
}

/** Saves only what the person really said, so a guess can never become a memory. */
async function savePreference(visitorId: string, p: { key: 'city' | 'work_mode' | 'target_role'; value: string }, said: string, profile: Profile): Promise<Reply['savedPreference'] | null> {
  let value: string | undefined;
  if (p.key === 'city') {
    value = cityOf(p.value) ?? (normal(said).includes(normal(p.value)) ? p.value : undefined);
    if (value && !said.toLowerCase().split('\n').some((line) => cityOf(line) === value || line.includes(p.value.toLowerCase()))) value = undefined;
  } else if (p.key === 'work_mode') {
    const mode = p.value.toLowerCase();
    const heard = { remote: /remote|work from home|wfh/i, office: /office|on-?site/i, hybrid: /hybrid/i, any: /any/i }[mode];
    value = heard?.test(said) ? mode : undefined;
  } else {
    value = p.value.toLowerCase().split(/\s+/).every((w) => said.toLowerCase().includes(w.replace(/s$/, ''))) ? p.value : undefined;
  }
  if (!value) return null;
  await db().query(
    `insert into profile (visitor_id, ${p.key}) values ($1, $2) on conflict (visitor_id) do update set ${p.key} = excluded.${p.key}, updated_at = now()`, [visitorId, value]);
  if (p.key === 'city') profile.city = value;
  else if (p.key === 'work_mode') profile.workMode = value as Profile['workMode'];
  else profile.targetRole = value;
  return { key: p.key, value };
}
