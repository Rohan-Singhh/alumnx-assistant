import { config } from '../platform/config';
import { db } from '../platform/db';
import { AppError } from '../platform/errors';
import type { CallStage } from '../contracts';
import { costOf, priceFor, type Usage } from './prices';

export type Pool = 'public' | 'eval';
export type Spender = { pool: Pool; turnId?: string; conversationId?: string };
type Call = Spender & { stage: CallStage; model: string; maxInput: number; maxOutput: number };

export const today = () => new Date().toISOString().slice(0, 10);

/**
 * Runs one model call inside the daily cap. The worst case is reserved before the call and the real
 * cost is settled after it, so many calls at once still cannot pass the cap.
 */
export async function withBudget<T>(call: Call, run: () => Promise<{ value: T; usage: Usage }>): Promise<T> {
  const day = today();
  const price = priceFor(call.model, day);
  const worst = costOf(price, { input: call.maxInput, cached: 0, output: call.maxOutput, thinking: 0 });
  const id = await reserve(call, day, worst);
  if (!id) throw new AppError('budget');
  const started = Date.now();
  let result: { value: T; usage: Usage };
  try {
    result = await run();
  } catch (error) {
    // Google may still bill a call that timed out, so count it at its worst case. Other failures cost nothing.
    const mayBeBilled = error instanceof AppError && error.code === 'deadline';
    await settle(id, mayBeBilled ? worst : 0, NOTHING, price.id, Date.now() - started);
    throw error;
  }
  await settle(id, costOf(price, result.usage), result.usage, price.id, Date.now() - started);
  return result.value;
}
const NOTHING: Usage = { input: 0, cached: 0, output: 0, thinking: 0 };

export async function reserve(
  call: Call,
  day: string,
  amount: number,
  cap = config.dailyBudget[call.pool],
): Promise<string | null> {
  await db().query('insert into budget_day (day, pool) values ($1, $2) on conflict do nothing', [
    day,
    call.pool,
  ]);
  const { rows } = await db().query(
    `with ok as (
       update budget_day set reserved = reserved + $3::bigint
       where day = $1 and pool = $2 and spent + reserved + $3::bigint <= $4::bigint returning 1)
     insert into model_call (day, pool, reserved, turn_id, conversation_id, stage, model)
     select $1, $2, $3, $5, $6, $7, $8 from ok returning id`,
    [day, call.pool, amount, cap, call.turnId ?? null, call.conversationId ?? null, call.stage, call.model],
  );
  return rows[0]?.id ?? null;
}

export async function settle(
  id: string,
  cost: number,
  usage: Usage,
  priceId: string,
  ms: number,
): Promise<void> {
  await db().query(
    `with c as (
       update model_call set status = 'settled', cost = $2::bigint, price_id = $3, input_tokens = $4, cached_tokens = $5,
         output_tokens = $6, thinking_tokens = $7, latency_ms = $8
       where id = $1 and status = 'reserved' returning day, pool, reserved)
     update budget_day b set reserved = b.reserved - c.reserved, spent = b.spent + $2::bigint
     from c where b.day = c.day and b.pool = c.pool`,
    [id, cost, priceId, usage.input, usage.cached, usage.output, usage.thinking, ms],
  );
}

/** A server that died during a call leaves a reservation behind. Once it is ten minutes old, count it as spent. */
export async function expireReservations(): Promise<void> {
  await db().query(
    `with x as (
       update model_call set status = 'expired', cost = reserved
       where status = 'reserved' and created_at < now() - interval '10 minutes' returning day, pool, reserved),
     s as (select day, pool, sum(reserved)::bigint as amount from x group by 1, 2)
     update budget_day b set reserved = b.reserved - s.amount, spent = b.spent + s.amount
     from s where b.day = s.day and b.pool = s.pool`,
  );
}
