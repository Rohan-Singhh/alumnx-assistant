// The daily spending cap. Each call books its worst case first and is corrected to its real cost after.
import type { CallStage } from '../contracts';
import { config } from '../platform/config';
import { db, transaction } from '../platform/db';
import { AppError } from '../platform/errors';
import { costOf, priceFor, type Usage } from './prices';

export type Pool = 'public' | 'eval';
export type Spender = { pool: Pool; turnId?: string; conversationId?: string };
type Call = Spender & { stage: CallStage; model: string; maxInput: number; maxOutput: number };

export const today = () => new Date().toISOString().slice(0, 10);
const NOTHING: Usage = { input: 0, cached: 0, output: 0, thinking: 0 };

/** Runs one model call, if the worst it could cost still fits under today's cap. */
export async function withBudget<T>(call: Call, run: () => Promise<{ value: T; usage: Usage }>): Promise<T> {
  const day = today();
  const price = priceFor(call.model, day);
  const worst = costOf(price, { ...NOTHING, input: call.maxInput, output: call.maxOutput });
  const id = await book(call, day, worst);
  if (!id) throw new AppError('budget');

  const started = Date.now();
  let result: { value: T; usage: Usage };
  try {
    result = await run();
  } catch (error) {
    // Google may still bill a call that timed out, so it keeps its worst case. Other failures cost nothing.
    const mayBeBilled = error instanceof AppError && error.code === 'deadline';
    await settle(id, mayBeBilled ? worst : 0, NOTHING, Date.now() - started);
    throw error;
  }
  await settle(id, costOf(price, result.usage), result.usage, Date.now() - started);
  return result.value;
}

/** A call that never reports back, because its server died, simply keeps its worst case. */
export async function book(call: Call, day: string, worst: number, cap = config.dailyBudget[call.pool]) {
  return transaction(async (c) => {
    // One booking at a time per day and pool, so two calls can't both take the last of the budget.
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [`budget ${day} ${call.pool}`]);
    const { rows } = await c.query(
      `insert into model_call (day, pool, stage, model, turn_id, conversation_id, worst_cost)
       select $1, $2, $3, $4, $5, $6, $7::bigint
       where $7::bigint + (select coalesce(sum(coalesce(cost, worst_cost)), 0) from model_call where day = $1 and pool = $2) <= $8::bigint
       returning id`,
      [day, call.pool, call.stage, call.model, call.turnId ?? null, call.conversationId ?? null, worst, cap],
    );
    return (rows[0]?.id as string) ?? null;
  });
}

export async function settle(id: string, cost: number, usage: Usage, ms: number): Promise<void> {
  await db().query(
    `update model_call set cost = $2, input_tokens = $3, cached_tokens = $4, output_tokens = $5, thinking_tokens = $6, latency_ms = $7
     where id = $1 and cost is null`,
    [id, cost, usage.input, usage.cached, usage.output, usage.thinking, ms],
  );
}
