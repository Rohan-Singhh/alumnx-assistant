import type {
  CallCost,
  CallStage,
  ConversationSummary,
  CostDetail,
  ErrorCode,
  JobCard,
  Mood,
  Turn,
} from '../contracts';
import { db } from './db';
import { isRetryable } from './errors';

const TURN = `
  select t.id, t.client_message_id, t.status, t.created_at, t.user_text, t.user_file, t.reply, t.error_code, t.lease_until < now() as stale, r.value as rating,
    coalesce((select sum(cost) from model_call m where m.turn_id = t.id), 0)::bigint as cost
  from turn t join conversation c on c.id = t.conversation_id left join rating r on r.turn_id = t.id`;

function toTurn(r: Record<string, never> & { [k: string]: unknown }): Turn {
  const stale = r.status === 'running' && r.stale;
  const code = (stale ? 'deadline' : (r.error_code as ErrorCode | null)) ?? 'internal';
  const failed = r.status === 'failed' || stale;
  return {
    id: r.id as string,
    clientMessageId: r.client_message_id as string,
    createdAt: (r.created_at as Date).toISOString(),
    status: failed ? 'failed' : (r.status as Turn['status']),
    user: { text: r.user_text as string, file: (r.user_file as Turn['user']['file']) ?? undefined },
    reply: (r.reply as Turn['reply']) ?? undefined,
    rating: (r.rating as Mood) ?? undefined,
    costNano: Number(r.cost),
    ...(failed && { error: { code, retryable: isRetryable(code) } }),
  };
}

/** Every read takes the visitor, so nobody can open another person's chat by guessing an ID. */
export async function getTurn(id: string, visitorId: string): Promise<Turn | null> {
  const { rows } = await db().query(`${TURN} where t.id = $1 and c.visitor_id = $2`, [id, visitorId]);
  return rows[0] ? toTurn(rows[0]) : null;
}
export async function getConversation(
  id: string,
  visitorId: string,
): Promise<{ id: string; title: string; turns: Turn[] } | null> {
  const {
    rows: [c],
  } = await db().query('select id, title from conversation where id = $1 and visitor_id = $2', [
    id,
    visitorId,
  ]);
  if (!c) return null;
  const { rows } = await db().query(`${TURN} where c.id = $1 order by t.created_at`, [id]);
  return { id: c.id, title: c.title, turns: rows.map(toTurn) };
}
export async function listConversations(visitorId: string): Promise<ConversationSummary[]> {
  const { rows } = await db().query(
    `select c.id, c.title, c.last_message_at,
       (select coalesce(split_part(t.reply_text, E'\\n', 1), t.user_text) from turn t where t.conversation_id = c.id order by t.created_at desc limit 1) as preview
     from conversation c where c.visitor_id = $1 order by c.last_message_at desc limit 50`,
    [visitorId],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    preview: (r.preview ?? '').slice(0, 90),
    at: r.last_message_at.toISOString(),
  }));
}

export async function getCost(turnId: string, visitorId: string): Promise<CostDetail | null> {
  const {
    rows: [turn],
  } = await db().query(
    'select t.conversation_id from turn t join conversation c on c.id = t.conversation_id where t.id = $1 and c.visitor_id = $2',
    [turnId, visitorId],
  );
  if (!turn) return null;
  const [calls, total] = await Promise.all([
    db().query(
      `select stage, model, input_tokens, cached_tokens, output_tokens, thinking_tokens, cost, latency_ms from model_call
      where turn_id = $1 and status <> 'reserved' order by created_at`,
      [turnId],
    ),
    db().query(
      `select coalesce(sum(cost), 0)::bigint as nano, coalesce(sum(input_tokens + output_tokens + thinking_tokens), 0)::bigint as tokens
      from model_call where conversation_id = $1`,
      [turn.conversation_id],
    ),
  ]);
  const list: CallCost[] = calls.rows.map((r) => ({
    stage: r.stage as CallStage,
    model: r.model,
    input: r.input_tokens ?? 0,
    cached: r.cached_tokens ?? 0,
    output: r.output_tokens ?? 0,
    thinking: r.thinking_tokens ?? 0,
    costNano: r.cost ?? 0,
    ms: r.latency_ms ?? 0,
  }));
  return {
    calls: list,
    turnNano: list.reduce((n, c) => n + c.costNano, 0),
    conversationNano: total.rows[0].nano,
    conversationTokens: total.rows[0].tokens,
  };
}

export async function setRating(turnId: string, visitorId: string, value: Mood | null): Promise<boolean> {
  const { rowCount } = await db().query(
    `select 1 from turn t join conversation c on c.id = t.conversation_id where t.id = $1 and c.visitor_id = $2 and t.status = 'done'`,
    [turnId, visitorId],
  );
  if (!rowCount) return false;
  if (value === null) await db().query('delete from rating where turn_id = $1', [turnId]);
  else
    await db().query(
      'insert into rating (turn_id, value) values ($1, $2) on conflict (turn_id) do update set value = excluded.value, updated_at = now()',
      [turnId, value],
    );
  return true;
}
/** Records that a person opened a job, and gives back its link. */
export async function openJob(cardId: string, visitorId: string): Promise<string | null> {
  const {
    rows: [job],
  } = await db().query(
    `update job_card j set opened_at = coalesce(opened_at, now()) from conversation c
     where j.id = $1 and c.id = j.conversation_id and c.visitor_id = $2 returning j.card`,
    [cardId, visitorId],
  );
  return (job?.card as JobCard | undefined)?.url ?? null;
}
