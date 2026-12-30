// One message from start to saved reply. However often it is sent, it is answered once.
import type { ErrorCode, FileKind, Reply } from '../contracts';
import { limits } from './config';
import { db, transaction } from './db';

/** The right to work on a turn. If it runs out and someone else takes over, the old token stops working. */
export type Run = { turnId: string; token: string };
type Claim =
  | { state: 'run'; run: Run }
  | { state: 'done' | 'running'; turnId: string }
  | { state: 'busy' | 'not_yours' | 'gave_up' };

type Message = {
  visitorId: string;
  conversationId: string;
  clientMessageId: string;
  text: string;
  file?: FileKind;
  test?: boolean;
};

const STATE = `id, attempt, case when status = 'running' and runs_until < now() then 'dead' else status end as status`;

/** The turn for a message we have already seen, if its answer is ready or on its way. */
export async function findTurn(m: Pick<Message, 'visitorId' | 'conversationId' | 'clientMessageId'>) {
  const { rows } = await db().query(
    `select ${STATE} from turn where conversation_id = $1 and client_message_id = $2
       and exists (select 1 from conversation where id = $1 and visitor_id = $3)`,
    [m.conversationId, m.clientMessageId, m.visitorId],
  );
  const [turn] = rows;
  return turn && ['done', 'running'].includes(turn.status) ? (turn.id as string) : undefined;
}

/** Starts a turn, or joins one that exists. Exactly one caller gets `run`. */
export async function claimTurn(m: Message): Promise<Claim> {
  return transaction(async (c) => {
    const one = async (sql: string, args: unknown[]) => (await c.query(sql, args)).rows[0];
    await c.query(
      `insert into conversation (id, visitor_id, title, is_test) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [m.conversationId, m.visitorId, titleFor(m), !!m.test],
    );
    // Locking the conversation makes everything below happen for one message at a time.
    const mine = await one(
      `update conversation set last_message_at = now() where id = $1 and visitor_id = $2 returning id`,
      [m.conversationId, m.visitorId],
    );
    if (!mine) return { state: 'not_yours' };

    const turn = await one(
      `select ${STATE} from turn where conversation_id = $1 and client_message_id = $2`,
      [m.conversationId, m.clientMessageId],
    );
    if (turn?.status === 'done' || turn?.status === 'running') return { state: turn.status, turnId: turn.id };
    if (turn && turn.attempt >= limits.attemptsPerTurn) return { state: 'gave_up' };

    await c.query(
      `update turn set status = 'failed', error_code = 'deadline'
       where conversation_id = $1 and status = 'running' and runs_until < now()`,
      [m.conversationId],
    );
    if (
      await one(`select id from turn where conversation_id = $1 and status = 'running'`, [m.conversationId])
    )
      return { state: 'busy' };

    const seconds = (m.file ? limits.resumeMs : limits.chatMs) / 1000 + 10;
    const run = await one(
      `insert into turn (conversation_id, client_message_id, user_text, user_file, runs_until)
       values ($1, $2, $3, $4, now() + $5 * interval '1 second')
       on conflict (conversation_id, client_message_id) do update
         set status = 'running', attempt = turn.attempt + 1, error_code = null,
             run_token = gen_random_uuid(), runs_until = excluded.runs_until
       returning id, run_token`,
      [m.conversationId, m.clientMessageId, m.text, m.file ?? null, seconds],
    );
    // They have replied, so the answer before this one can now be judged by how they reacted.
    await c.query(
      `update turn set labelled_at = null, label_after = now(), label_tries = 0
       where not ai_saw_reaction and id =
         (select id from turn where conversation_id = $1 and id <> $2 and status = 'done' order by created_at desc limit 1)`,
      [m.conversationId, run.id],
    );
    return { state: 'run', run: { turnId: run.id, token: run.run_token } };
  });
}

/** Saves the reply and its job cards together. False if someone else has taken over this turn. */
export async function finishTurn({ turnId, token }: Run, reply: Reply, replyText: string): Promise<boolean> {
  return transaction(async (c) => {
    const missing = reply.blocks.flatMap((b) => (b.source === 'missing' ? [b.topic] : []));
    const { rows } = await c.query(
      `update turn set status = 'done', reply = $3, reply_text = $4, missing_topics = $5,
         label_after = now() + interval '2 minutes'
       where id = $1 and run_token = $2 and status = 'running' returning conversation_id`,
      [turnId, token, JSON.stringify(reply), replyText, missing],
    );
    if (!rows.length) return false;
    for (const card of reply.jobs) {
      await c.query(
        'insert into job_card (id, turn_id, conversation_id, ref, card) values ($1, $2, $3, $4, $5)',
        [card.id, turnId, rows[0].conversation_id, card.ref, JSON.stringify(card)],
      );
    }
    return true;
  });
}

export async function failTurn({ turnId, token }: Run, code: ErrorCode): Promise<void> {
  await db().query(
    `update turn set status = 'failed', error_code = $3 where id = $1 and run_token = $2 and status = 'running'`,
    [turnId, token, code],
  );
}

function titleFor(m: Message): string {
  const text = m.text.replace(/\s+/g, ' ').trim();
  if (!text) return m.file ? 'Jobs from my resume' : 'New chat';
  return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text;
}
