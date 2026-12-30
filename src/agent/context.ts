import type { Content } from '@google/genai';
import type { JobCard, Profile, WorkMode } from '../contracts';
import type { Chunk } from '../knowledge/chunks';
import { asPrompt } from '../knowledge/search';
import { db } from '../platform/db';

export type Context = {
  history: Content[];
  profile: Profile;
  /** The person's own words, here and in their last three chats. */
  said: string;
  earlier: string[];
  /** What they asked just before, so "and the other plan?" can be searched. */
  previousMessage: string;
  shownJobs: JobCard[];
  nextRef: number;
};

export async function loadProfile(visitorId: string): Promise<Profile> {
  const {
    rows: [p],
  } = await db().query('select city, work_mode, target_role, resume from profile where visitor_id = $1', [
    visitorId,
  ]);
  if (!p) return {};
  return {
    city: p.city ?? undefined,
    workMode: (p.work_mode as WorkMode) ?? undefined,
    targetRole: p.target_role ?? undefined,
    resume: p.resume ?? undefined,
  };
}

export async function loadContext(
  visitorId: string,
  conversationId: string,
  turnId: string,
): Promise<Context> {
  const [profile, turns, earlier, jobs] = await Promise.all([
    loadProfile(visitorId),
    db().query(
      `select user_text, user_file, reply_text from turn where conversation_id = $1 and id <> $2 and status = 'done'
       order by created_at desc limit 15`,
      [conversationId, turnId],
    ),
    db().query(
      `select t.user_text from turn t where t.user_text <> '' and t.status = 'done' and t.conversation_id in
         (select id from conversation where visitor_id = $1 and id <> $2 order by last_message_at desc limit 3)
       order by t.created_at desc limit 10`,
      [visitorId, conversationId],
    ),
    db().query('select card from job_card where conversation_id = $1', [conversationId]),
  ]);
  const past = turns.rows.reverse();
  const shownJobs = jobs.rows.map((r) => r.card as JobCard);
  const before = earlier.rows.reverse().map((r) => String(r.user_text).slice(0, 300));
  return {
    profile,
    shownJobs,
    earlier: before,
    previousMessage: past.at(-1)?.user_text ?? '',
    nextRef: Math.max(0, ...shownJobs.map((j) => Number(j.ref.slice(1)))) + 1,
    said: [...before, ...past.map((t) => t.user_text)].join('\n'),
    history: past.flatMap((t) => [
      { role: 'user', parts: [{ text: t.user_text || '[sent a resume]' }] },
      { role: 'model', parts: [{ text: (t.reply_text || '…').slice(0, 3000) }] },
    ]),
  };
}

/** The newest message, with the passages found for it and what we know about the person. */
export function latestMessage(text: string, passages: Chunk[], c: Context): Content {
  const known = {
    today: new Date().toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }),
    profile: c.profile,
    said_in_earlier_chats: c.earlier,
  };
  return {
    role: 'user',
    parts: [
      {
        text: [
          `<passages>\n${asPrompt(passages)}\n</passages>`,
          `<about_this_person>${JSON.stringify(known)}</about_this_person>`,
          `<message>${text}</message>`,
        ].join('\n'),
      },
    ],
  };
}

export const describeJob = (j: JobCard) =>
  `${j.ref}: ${[j.title, j.company, j.place, j.level].filter(Boolean).join(', ')}. ${j.reasons.join('. ')}.` +
  (j.matched.length ? ` Has: ${j.matched.join(', ')}.` : '') +
  (j.missing.length ? ` Missing: ${j.missing.join(', ')}.` : '');
