import type { FunctionDeclaration } from '@google/genai';
import { z } from 'zod';

const filters = {
  city: z.string().optional().describe('Only if the person asked for a city'),
  work_mode: z.enum(['remote', 'office', 'hybrid', 'any']).optional().describe('Only if the person asked for one'),
};
const also_asked = z.boolean().describe('true only if the same message asks something besides finding jobs');

export const Args = {
  search_jobs: z.object({ keyword: z.string().min(1).max(60), ...filters, also_asked }),
  match_resume: z.object({ ...filters, role: z.string().max(60).optional().describe('Only if the person asked for a different role than their resume shows'), also_asked }),
  save_preference: z.object({ key: z.enum(['city', 'work_mode', 'target_role']), value: z.string().min(1).max(60) }),
};

const Block = z.object({
  source: z.enum(['kb', 'overview', 'job', 'profile', 'missing', 'plain']),
  text: z.string().optional().describe('What the person reads. Leave out for "missing", and for "plain" unless plain_kind is ask.'),
  quotes: z.array(z.string()).optional().describe('For kb and overview: the exact words relied on.'),
  job_refs: z.array(z.string()).optional().describe('For job: such as ["J1"].'),
  topic: z.string().optional().describe('For missing: what is not covered, in at most six words.'),
  plain_kind: z.enum(['greeting', 'thanks', 'what_i_can_do', 'off_topic', 'ask']).optional(),
});
export const Draft = z.object({ lang: z.enum(['en', 'hi', 'hinglish', 'other']).catch('en'), blocks: z.array(Block).min(1).max(8) });
export type DraftBlock = z.infer<typeof Block>;

const declare = (name: string, description: string, schema: z.ZodType): FunctionDeclaration =>
  ({ name, description, parametersJsonSchema: z.toJSONSchema(schema, { io: 'input' }) });

export const DECLARATIONS = [
  declare('search_jobs', 'Search the Alumnx jobs portal for a role or skill. Does not use the resume.', Args.search_jobs),
  declare('match_resume', 'Find jobs that fit the person’s saved resume, best first.', Args.match_resume),
  declare('save_preference', 'Remember a lasting preference the person just stated about themselves.', Args.save_preference),
  declare('reply', 'Send the final reply to the person.', Draft),
];
export const isWork = (name: string): name is keyof typeof Args => Object.hasOwn(Args, name);
