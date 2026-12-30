// What the model may do besides replying: search jobs, match the resume, remember a preference.
import type { FunctionDeclaration, Part } from '@google/genai';
import { z } from 'zod';
import type { Reply } from '../contracts';
import type { Spender } from '../costs/budget';
import { matchSavedResume, searchJobs, type JobsContext, type JobsResult } from '../jobs/match';
import { asPrompt, findPassages } from '../knowledge/search';
import { describeJob, type Context } from './context';
import { savePreference } from './preferences';
import type { FunctionCall } from './provider';

const filters = {
  city: z
    .string()
    .optional()
    .describe('Only if the person asked for a city. "any" if they want to look everywhere'),
  work_mode: z
    .enum(['remote', 'office', 'hybrid', 'any'])
    .optional()
    .describe('Only if the person asked for one'),
  also_asked: z.boolean().describe('true only if the same message asks something besides finding jobs'),
};
const SearchJobs = z.object({ keyword: z.string().min(1).max(60), ...filters });
const MatchResume = z.object({
  role: z
    .string()
    .max(60)
    .optional()
    .describe('Only if the person asked for a different role than their resume shows'),
  ...filters,
});
const SearchKnowledge = z.object({
  query: z.string().min(2).max(120).describe('What to look for, in the words a company document would use'),
});
const SavePreference = z.object({
  key: z.enum(['city', 'work_mode', 'target_role']),
  value: z.string().min(1).max(60),
});

const Block = z.object({
  source: z.enum(['kb', 'overview', 'job', 'profile', 'missing', 'plain']),
  text: z
    .string()
    .optional()
    .describe('What the person reads. Leave out for "missing", and for "plain" unless plain_kind is ask.'),
  quotes: z.array(z.string()).optional().describe('For kb and overview: the exact words relied on.'),
  job_refs: z.array(z.string()).optional().describe('For job: such as ["J1"].'),
  topic: z.string().optional().describe('For missing: what is not covered, in at most six words.'),
  plain_kind: z.enum(['greeting', 'thanks', 'what_i_can_do', 'post_job', 'off_topic', 'ask']).optional(),
});
export type DraftBlock = z.infer<typeof Block>;
export const Draft = z.object({
  lang: z.enum(['en', 'hi', 'hinglish', 'other']).catch('en'),
  blocks: z.array(Block).min(1).max(8),
});

const declare = (name: string, description: string, schema: z.ZodType): FunctionDeclaration => ({
  name,
  description,
  parametersJsonSchema: z.toJSONSchema(schema, { io: 'input' }),
});
export const DECLARATIONS = [
  declare(
    'search_knowledge',
    'Look in the Alumnx documents again, when the passages you were given do not answer the question.',
    SearchKnowledge,
  ),
  declare(
    'search_jobs',
    'Search the Alumnx jobs portal for a role or skill. Does not use the resume.',
    SearchJobs,
  ),
  declare('match_resume', 'Find jobs that fit the person’s saved resume, best first.', MatchResume),
  declare(
    'save_preference',
    'Remember a lasting preference the person just stated about themselves.',
    SavePreference,
  ),
  declare('reply', 'Send the final reply to the person.', Draft),
];

export type AgentTurn = {
  turnId: string;
  visitorId: string;
  text: string;
  context: Context;
  spender: Spender;
  signal: AbortSignal;
  onStage: JobsContext['onStage'];
};
/** What the tools have done so far for this message. */
export type ToolState = {
  /** Passages the model has been given for this message. */
  shown: Set<string>;
  lookedAgain?: boolean;
  jobs?: JobsResult;
  saved?: Reply['savedPreference'];
  alsoAsked?: boolean;
};

/** Runs every call except "reply". A name that is not one of ours, such as post_job, gets an error and nothing else. */
export async function runTools(calls: FunctionCall[], turn: AgentTurn, state: ToolState) {
  const responses: Part[] = [];
  let searched = false;
  for (const call of calls) {
    if (call.name === 'reply') continue;
    const response = await runTool(call, turn, state);
    searched ||= 'jobs' in response || 'passages' in response;
    responses.push({ functionResponse: { name: call.name, id: call.id, response } });
  }
  return { responses, searched };
}

async function runTool(
  call: FunctionCall,
  turn: AgentTurn,
  state: ToolState,
): Promise<Record<string, unknown>> {
  const badArguments = { error: 'the arguments do not match' };
  if (call.name === 'save_preference') {
    const args = SavePreference.safeParse(call.args);
    if (!args.success) return badArguments;
    const saved = await savePreference(turn, args.data);
    if (saved) state.saved = saved;
    return { saved: !!saved };
  }
  if (call.name === 'search_knowledge') {
    const args = SearchKnowledge.safeParse(call.args);
    return args.success ? { passages: await lookAgain(args.data.query, turn, state) } : badArguments;
  }
  if (call.name !== 'search_jobs' && call.name !== 'match_resume')
    return { error: 'there is no such function' };
  if (state.jobs) return { error: 'already searched for this message' };

  const { context, visitorId, spender, signal, onStage } = turn;
  const jobsContext: JobsContext = {
    visitorId,
    profile: context.profile,
    nextRef: context.nextRef,
    spender,
    signal,
    onStage,
  };
  if (call.name === 'search_jobs') {
    const args = SearchJobs.safeParse(call.args);
    if (!args.success) return badArguments;
    const { keyword, city, work_mode: mode, also_asked } = args.data;
    state.alsoAsked = also_asked;
    state.jobs = await searchJobs({ keyword, city, mode }, jobsContext);
  } else {
    const args = MatchResume.safeParse(call.args);
    if (!args.success) return badArguments;
    const { role, city, work_mode: mode, also_asked } = args.data;
    state.alsoAsked = also_asked;
    state.jobs = await matchSavedResume({ role, city, mode }, jobsContext);
  }
  return { summary: state.jobs.text, jobs: state.jobs.jobs.map(describeJob) };
}

/** A second search, for passages the model has not been given yet. */
export async function lookAgain(query: string, turn: AgentTurn, state: ToolState): Promise<string> {
  state.lookedAgain = true;
  const { spender, signal } = turn;
  const found = await findPassages(query, { exclude: state.shown, spender, signal });
  found.forEach((passage) => state.shown.add(passage.id));
  return found.length ? asPrompt(found) : 'Nothing more on this in the documents.';
}
