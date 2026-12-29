import { limits } from './config';
import { db, transaction } from './db';
import type { ErrorCode, FileKind, Reply } from '../contracts';

export type Lease = { turnId: string; token: string };
type Claim =
  | { state: 'run'; lease: Lease }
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

/** The saved state of a message we have already seen. Reading it is free; running the model is not. */
export async function peekTurn(m: Pick<Message, 'visitorId' | 'conversationId' | 'clientMessageId'>) {
  const { rows } = await db().query(
    `select t.id, t.status, t.attempt, t.lease_until < now() as stale
     from turn t join conversation c on c.id = t.conversation_id
     where t.conversation_id = $1 and t.client_message_id = $2 and c.visitor_id = $3`,
    [m.conversationId, m.clientMessageId, m.visitorId],
  );
  return rows[0] as { id: string; status: string; attempt: number; stale: boolean } | undefined;
}

/**
 * Starts a turn, or joins one that exists. However many times the same message arrives,
 * exactly one caller gets `run`.
 */
export async function claimTurn(m: Message): Promise<Claim> {
  return transaction(async (c) => {
    await c.query(
      `insert into conversation (id, visitor_id, title, origin) values ($1, $2, $3, $4) on conflict (id) do nothing`,
      [m.conversationId, m.visitorId, titleFor(m), m.test ? 'test' : 'visitor'],
    );
    const owned = await c.query('select 1 from conversation where id = $1 and visitor_id = $2 for update', [
      m.conversationId,
      m.visitorId,
    ]);
    if (!owned.rowCount) return { state: 'not_yours' };

    const {
      rows: [turn],
    } = await c.query(
      'select id, status, attempt, lease_until < now() as stale from turn where conversation_id = $1 and client_message_id = $2',
      [m.conversationId, m.clientMessageId],
    );
    if (turn?.status === 'done') return { state: 'done', turnId: turn.id };
    if (turn?.status === 'running' && !turn.stale) return { state: 'running', turnId: turn.id };
    if (turn && turn.attempt >= limits.attemptsPerTurn) return { state: 'gave_up' };

    // Free a turn whose server died, then refuse if another live one holds this chat.
    await c.query(
      `update turn set status = 'failed', error_code = 'deadline'
       where conversation_id = $1 and status = 'running' and lease_until < now()`,
      [m.conversationId],
    );
    const live = await c.query(`select 1 from turn where conversation_id = $1 and status = 'running'`, [
      m.conversationId,
    ]);
    if (live.rowCount) return { state: 'busy' };

    const {
      rows: [row],
    } = turn
      ? await c.query(
          `update turn set status = 'running', attempt = attempt + 1, error_code = null,
           lease_token = gen_random_uuid(), lease_until = now() + $2 * interval '1 ms'
         where id = $1 returning id, lease_token`,
          [turn.id, limits.leaseMs],
        )
      : await c.query(
          `insert into turn (conversation_id, client_message_id, user_text, user_file, lease_until)
         values ($1, $2, $3, $4, now() + $5 * interval '1 ms') returning id, lease_token`,
          [m.conversationId, m.clientMessageId, m.text, m.file ?? null, limits.leaseMs],
        );
    await c.query('update conversation set last_message_at = now() where id = $1', [m.conversationId]);
    // The person has replied, so the previous answer can now be judged by how they reacted.
    await c.query(
      `update label_job set run_after = now(), status = 'queued', attempts = case when status = 'done' then 0 else attempts end
       where status in ('queued', 'done') and turn_id =
         (select id from turn where conversation_id = $1 and id <> $2 and status = 'done' order by created_at desc limit 1)`,
      [m.conversationId, row.id],
    );
    return { state: 'run', lease: { turnId: row.id, token: row.lease_token } };
  });
}

/** Keeps a long turn alive. False means another server took over, so this one must stop. */
export async function renewLease({ turnId, token }: Lease): Promise<boolean> {
  const { rowCount } = await db().query(
    `update turn set lease_until = now() + $3 * interval '1 ms'
     where id = $1 and lease_token = $2 and status = 'running' and lease_until > now()`,
    [turnId, token, limits.leaseMs],
  );
  return rowCount === 1;
}

/** Saves the reply, its job cards and its label job together. False if this runner lost its lease. */
export async function finishTurn(
  { turnId, token }: Lease,
  reply: Reply,
  replyText: string,
): Promise<boolean> {
  return transaction(async (c) => {
    const missing = reply.blocks.flatMap((b) => (b.source === 'missing' ? [b.topic] : []));
    const {
      rows: [turn],
    } = await c.query(
      `update turn set status = 'done', outcome = $3, reply = $4, reply_text = $5, missing_topics = $6, kb_version = $7, finished_at = now()
       where id = $1 and lease_token = $2 and status = 'running' returning conversation_id`,
      [turnId, token, reply.outcome, JSON.stringify(reply), replyText, missing, reply.kbVersion],
    );
    if (!turn) return false;
    for (const card of reply.jobs) {
      await c.query(
        'insert into job_card (id, turn_id, conversation_id, ref, card) values ($1, $2, $3, $4, $5)',
        [card.id, turnId, turn.conversation_id, card.ref, JSON.stringify(card)],
      );
    }
    await c.query(
      `insert into label_job (turn_id, run_after) values ($1, now() + interval '2 minutes') on conflict do nothing`,
      [turnId],
    );
    return true;
  });
}

export async function failTurn({ turnId, token }: Lease, code: ErrorCode): Promise<void> {
  await db().query(
    `update turn set status = 'failed', error_code = $3, finished_at = now()
     where id = $1 and lease_token = $2 and status = 'running'`,
    [turnId, token, code],
  );
}

function titleFor(m: Message): string {
  const text = m.text.replace(/\s+/g, ' ').trim();
  if (!text) return m.file ? 'Jobs from my resume' : 'New chat';
  return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text;
}
