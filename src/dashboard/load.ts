// Everything the dashboard shows. One query per panel, all for the same period.
import {
  TOPICS,
  type Dashboard,
  type DashboardChat,
  type Mood,
  type MoodCount,
  type Topic,
} from '../contracts';
import { db } from '../platform/db';
import { countGaps } from './gaps';

const SINCE = {
  today: `date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`,
  week: `now() - interval '7 days'`,
  all: `'2000-01-01'::timestamptz`,
};

/**
 * Totals are for everyone. Words are not: other people's chat titles are replaced here, on the server,
 * and unanswered topics are shown only by a name from our own list.
 */
export async function loadDashboard(range: Dashboard['range'], visitorId: string | null): Promise<Dashboard> {
  const since = SINCE[range];
  const inRange = `created_at >= ${since}`;
  const [counts, topics, human, ai, agreement, cost, daily, missing, conversations] = await Promise.all([
    loadCounts(since),
    select<{ topic: Topic; n: number }>(
      `select ai_topic as topic, count(*)::int as n from turn where ${inRange} and ai_topic is not null group by 1`,
    ),
    select<{ mood: Mood; n: number }>(
      `select rating as mood, count(*)::int as n from turn where ${inRange} and rating is not null group by 1`,
    ),
    // Only replies nobody rated, so the human and AI groups never overlap.
    select<{ mood: Mood; n: number }>(
      `select ai_mood as mood, count(*)::int as n from turn where ${inRange} and ai_mood is not null and rating is null group by 1`,
    ),
    select<Dashboard['agreement']>(
      `select count(*) filter (where rating = ai_mood)::int as same, count(*)::int as "both"
       from turn where ${inRange} and rating is not null and ai_mood is not null`,
    ),
    select<Dashboard['cost'][number]>(
      `select stage, count(*)::int as calls, ${TOKENS_IN} as input, ${TOKENS_OUT} as output, ${COST} as nano
       from model_call where ${inRange} group by 1 order by nano desc`,
    ),
    select<Dashboard['daily'][number]>(
      `select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
         ${TOKENS_IN} + ${TOKENS_OUT} as tokens, ${COST} as nano
       from model_call where ${inRange} group by 1 order by 1 desc limit 14`,
    ),
    select<{ topic: string }>(`select unnest(missing_topics) as topic from turn where ${inRange}`),
    loadConversations(since, visitorId),
  ]);
  return {
    range,
    ...counts,
    topics: Object.fromEntries(
      TOPICS.map((t) => [t, topics.find((row) => row.topic === t)?.n ?? 0]),
    ) as Dashboard['topics'],
    human: moodCount(human),
    ai: moodCount(ai),
    agreement: agreement[0],
    cost,
    daily: daily.reverse(),
    notAnswered: countGaps(missing.map((row) => row.topic)),
    conversations,
  };
}

const TOKENS_IN = 'coalesce(sum(input_tokens), 0)::bigint';
const TOKENS_OUT = 'coalesce(sum(output_tokens + thinking_tokens), 0)::bigint';
const COST = 'coalesce(sum(cost), 0)::bigint';

const select = async <T>(sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows as T[];

const moodCount = (rows: { mood: Mood; n: number }[]): MoodCount => {
  const count = (mood: Mood) => rows.find((row) => row.mood === mood)?.n ?? 0;
  return { happy: count('happy'), neutral: count('neutral'), not_happy: count('not_happy') };
};

async function loadCounts(since: string) {
  const [[chats], [turns], [jobs]] = await Promise.all([
    select<{ visitor: number; test: number }>(
      `select count(*) filter (where not is_test) as visitor, count(*) filter (where is_test) as test
       from conversation where last_message_at >= ${since}`,
    ),
    select<{ questions: number; waiting: number; failed: number }>(
      `select count(*) as questions,
         count(*) filter (where labelled_at is null and label_tries < 3) as waiting,
         count(*) filter (where labelled_at is null and label_tries >= 3) as failed
       from turn where created_at >= ${since} and status = 'done'`,
    ),
    select<{ shown: number; opened: number }>(
      `select count(*) as shown, count(opened_at) as opened
       from job_card j join turn t on t.id = j.turn_id where t.created_at >= ${since}`,
    ),
  ]);
  return {
    chats,
    questions: turns.questions,
    labelsWaiting: turns.waiting,
    notLabelled: turns.failed,
    jobsShown: jobs.shown,
    jobsOpened: jobs.opened,
  };
}

type ConversationRow = {
  id: string;
  is_mine: boolean | null;
  is_test: boolean;
  title: string;
  at: Date;
  turns: number;
  topic: Topic | null;
  human: Mood | null;
  ai: Mood | null;
  input: number;
  output: number;
  nano: number;
};

async function loadConversations(since: string, visitorId: string | null): Promise<DashboardChat[]> {
  const rows = await select<ConversationRow>(
    `select c.id, c.visitor_id = $1 as is_mine, c.is_test, c.title, c.last_message_at as at,
       t.turns, t.topic, t.human, t.ai, m.input, m.output, m.nano
     from conversation c
     cross join lateral (
       select count(*)::int as turns,
         mode() within group (order by ai_topic) as topic,
         (array_agg(rating order by created_at desc) filter (where rating is not null))[1] as human,
         -- the latest guess, preferring one that saw how the person reacted
         (array_agg(ai_mood order by ai_saw_reaction desc, created_at desc) filter (where ai_mood is not null))[1] as ai
       from turn where conversation_id = c.id) t
     cross join lateral (
       select ${TOKENS_IN} as input, ${TOKENS_OUT} as output, ${COST} as nano from model_call where conversation_id = c.id) m
     where c.last_message_at >= ${since} order by c.last_message_at desc limit 40`,
    [visitorId],
  );
  return rows.map(({ is_mine, is_test, title, at, topic, human, ai, ...rest }) => ({
    ...rest,
    mine: !!is_mine,
    test: is_test,
    title: is_mine || is_test ? title : 'Private chat',
    at: at.toISOString(),
    topic: topic ?? undefined,
    human: human ?? undefined,
    ai: ai ?? undefined,
  }));
}
