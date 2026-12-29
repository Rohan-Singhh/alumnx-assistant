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
  const [counts, topics, human, ai, agreement, cost, daily, missing, conversations] = await Promise.all([
    loadCounts(since),
    select<{ topic: Topic; n: number }>(`
      select l.topic, count(*)::int as n
      from ai_label l join turn t on t.id = l.turn_id
      where t.created_at >= ${since} group by 1`),
    select<{ mood: Mood; n: number }>(`
      select r.value as mood, count(*)::int as n
      from rating r join turn t on t.id = r.turn_id
      where t.created_at >= ${since} group by 1`),
    // Only replies nobody rated, so the human and AI groups never overlap.
    select<{ mood: Mood; n: number }>(`
      select l.sentiment as mood, count(*)::int as n
      from ai_label l join turn t on t.id = l.turn_id left join rating r on r.turn_id = t.id
      where t.created_at >= ${since} and r.turn_id is null group by 1`),
    select<Dashboard['agreement']>(`
      select count(*) filter (where r.value = l.sentiment)::int as same, count(*)::int as "both"
      from rating r join ai_label l using (turn_id) join turn t on t.id = r.turn_id
      where t.created_at >= ${since}`),
    select<Dashboard['cost'][number]>(`
      select stage, count(*)::int as calls, ${TOKENS_IN} as input, ${TOKENS_OUT} as output, ${COST} as nano
      from model_call where created_at >= ${since} group by 1 order by nano desc`),
    select<Dashboard['daily'][number]>(`
      select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
        ${TOKENS_IN} + ${TOKENS_OUT} as tokens, ${COST} as nano
      from model_call where created_at >= ${since} group by 1 order by 1 desc limit 14`),
    select<{ topic: string }>(`
      select unnest(missing_topics) as topic from turn where created_at >= ${since}`),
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
  const [row] = await select<Record<string, number>>(`
    select
      (select count(*) from conversation where last_message_at >= ${since} and origin = 'visitor') as visitors,
      (select count(*) from conversation where last_message_at >= ${since} and origin = 'test') as tests,
      (select count(*) from turn where created_at >= ${since} and status = 'done') as questions,
      (select count(*) from label_job j join turn t on t.id = j.turn_id
        where t.created_at >= ${since} and j.status in ('queued', 'running')) as waiting,
      (select count(*) from label_job j join turn t on t.id = j.turn_id
        where t.created_at >= ${since} and j.status = 'dead') as failed,
      (select count(*) from job_card j join turn t on t.id = j.turn_id where t.created_at >= ${since}) as shown,
      (select count(opened_at) from job_card j join turn t on t.id = j.turn_id where t.created_at >= ${since}) as opened`);
  return {
    chats: { visitor: row.visitors, test: row.tests },
    questions: row.questions,
    labelsWaiting: row.waiting,
    notLabelled: row.failed,
    jobsShown: row.shown,
    jobsOpened: row.opened,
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
    `select c.id, c.visitor_id = $1 as is_mine, c.origin = 'test' as is_test, c.title, c.last_message_at as at,
       (select count(*)::int from turn t where t.conversation_id = c.id) as turns,
       -- what most of its questions were about
       (select l.topic from ai_label l join turn t on t.id = l.turn_id
         where t.conversation_id = c.id group by 1 order by count(*) desc limit 1) as topic,
       -- the latest rating
       (select r.value from rating r join turn t on t.id = r.turn_id
         where t.conversation_id = c.id order by r.updated_at desc limit 1) as human,
       -- the latest AI label, preferring one that saw how the person reacted
       (select l.sentiment from ai_label l join turn t on t.id = l.turn_id
         where t.conversation_id = c.id order by (l.evidence = 'next_message') desc, t.created_at desc limit 1) as ai,
       m.input, m.output, m.nano
     from conversation c
     cross join lateral (select ${TOKENS_IN} as input, ${TOKENS_OUT} as output, ${COST} as nano
       from model_call where conversation_id = c.id) m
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
