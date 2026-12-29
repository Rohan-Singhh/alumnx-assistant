import type { CallStage, Dashboard, DashboardChat, Mood, MoodCount, Topic } from '../contracts';
import { db } from '../platform/db';

const START = {
  today: `date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`,
  week: `now() - interval '7 days'`,
  all: `'2000-01-01'::timestamptz`,
};
const TOPICS: Topic[] = [
  'fees_plans',
  'schedule_curriculum',
  'eligibility',
  'career_advice',
  'jobs_resume',
  'talent_hunt',
  'company_founder',
  'other',
];
const moods = (rows: { value: Mood; n: number }[]): MoodCount => ({
  happy: 0,
  neutral: 0,
  not_happy: 0,
  ...Object.fromEntries(rows.map((r) => [r.value, r.n])),
});

/**
 * Totals for everyone, and conversations with their text only for the person looking.
 * Other people's titles are replaced here, on the server, so they never reach the browser.
 */
export async function loadDashboard(range: Dashboard['range'], visitorId: string | null): Promise<Dashboard> {
  const since = START[range];
  const q = async <T>(sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows as T[];
  const [chats, questions, topics, human, ai, labels, agreement, cost, daily, jobs, notAnswered, list] =
    await Promise.all([
      q<{ origin: 'visitor' | 'test'; n: number }>(
        `select origin, count(*)::int n from conversation where last_message_at >= ${since} group by 1`,
      ),
      q<{ n: number }>(`select count(*)::int n from turn where created_at >= ${since} and status = 'done'`),
      q<{ topic: Topic; n: number }>(
        `select topic, count(*)::int n from ai_label l join turn t on t.id = l.turn_id where t.created_at >= ${since} group by 1`,
      ),
      q<{ value: Mood; n: number }>(
        `select value, count(*)::int n from rating r join turn t on t.id = r.turn_id where t.created_at >= ${since} group by 1`,
      ),
      // AI evaluated: only replies nobody rated, so the two groups never overlap.
      q<{
        value: Mood;
        n: number;
      }>(`select l.sentiment as value, count(*)::int n from ai_label l join turn t on t.id = l.turn_id
      where t.created_at >= ${since} and not exists (select 1 from rating r where r.turn_id = t.id) group by 1`),
      q<{ status: string; n: number }>(
        `select j.status, count(*)::int n from label_job j join turn t on t.id = j.turn_id where t.created_at >= ${since} group by 1`,
      ),
      q<{
        same: number;
        both: number;
      }>(`select count(*) filter (where r.value = l.sentiment)::int same, count(*)::int "both"
      from rating r join ai_label l using (turn_id) join turn t on t.id = r.turn_id where t.created_at >= ${since}`),
      q<{
        stage: CallStage;
        calls: number;
        input: number;
        output: number;
        nano: number;
      }>(`select stage, count(*)::int calls, coalesce(sum(input_tokens), 0)::bigint input,
      coalesce(sum(output_tokens + thinking_tokens), 0)::bigint output, coalesce(sum(cost), 0)::bigint nano from model_call where created_at >= ${since} group by 1 order by nano desc`),
      q<{
        day: string;
        tokens: number;
        nano: number;
      }>(`select to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as day,
      coalesce(sum(input_tokens + output_tokens + thinking_tokens), 0)::bigint tokens, coalesce(sum(cost), 0)::bigint nano
      from model_call where created_at >= ${since} group by 1 order by 1 desc limit 14`),
      q<{ shown: number; opened: number }>(
        `select count(*)::int shown, count(opened_at)::int opened from job_card j join turn t on t.id = j.turn_id where t.created_at >= ${since}`,
      ),
      q<{
        topic: string;
        count: number;
      }>(`select lower(topic) topic, count(*)::int count from turn, unnest(missing_topics) topic
      where created_at >= ${since} and lower(topic) not in ('that', 'the rest of that') group by 1 order by 2 desc, 1 limit 12`),
      q<Row>(
        `select c.id, c.visitor_id = $1 as mine, c.origin = 'test' as test, c.title, c.last_message_at as at,
        (select count(*)::int from turn t where t.conversation_id = c.id) as turns,
        (select l.topic from ai_label l join turn t on t.id = l.turn_id where t.conversation_id = c.id group by 1 order by count(*) desc limit 1) as topic,
        (select r.value from rating r join turn t on t.id = r.turn_id where t.conversation_id = c.id order by r.updated_at desc limit 1) as human,
        (select l.sentiment from ai_label l join turn t on t.id = l.turn_id where t.conversation_id = c.id order by (l.evidence = 'next_message') desc, t.created_at desc limit 1) as ai,
        m.input, m.output, m.nano
      from conversation c left join lateral (select coalesce(sum(input_tokens), 0)::bigint input, coalesce(sum(output_tokens + thinking_tokens), 0)::bigint output,
        coalesce(sum(cost), 0)::bigint nano from model_call m where m.conversation_id = c.id) m on true
      where c.last_message_at >= ${since} order by c.last_message_at desc limit 40`,
        [visitorId],
      ),
    ]);
  const of = (status: string[]) =>
    labels.filter((l) => status.includes(l.status)).reduce((n, l) => n + l.n, 0);
  const chatCount = (origin: string) => chats.find((c) => c.origin === origin)?.n ?? 0;
  return {
    range,
    chats: { visitor: chatCount('visitor'), test: chatCount('test') },
    questions: questions[0].n,
    topics: Object.fromEntries(TOPICS.map((t) => [t, topics.find((r) => r.topic === t)?.n ?? 0])) as Record<
      Topic,
      number
    >,
    human: moods(human),
    ai: moods(ai),
    labelsWaiting: of(['queued', 'running']),
    notLabelled: of(['dead']),
    agreement: agreement[0],
    cost,
    daily: daily.reverse(),
    jobsShown: jobs[0].shown,
    jobsOpened: jobs[0].opened,
    notAnswered,
    conversations: list.map(({ mine, test, title, ...c }): DashboardChat => ({
      ...c,
      mine: !!mine,
      test,
      at: c.at.toISOString(),
      topic: c.topic ?? undefined,
      human: c.human ?? undefined,
      ai: c.ai ?? undefined,
      title: mine || test ? title : 'Private chat',
    })),
  };
}
type Row = Omit<DashboardChat, 'at' | 'topic' | 'human' | 'ai' | 'mine'> & {
  mine: boolean | null;
  at: Date;
  topic: Topic | null;
  human: Mood | null;
  ai: Mood | null;
};
