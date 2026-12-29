// Does the work of one message, from the moment it is claimed to the moment its reply is saved.
import { describeJob, loadContext } from '../agent/context';
import { runAgent } from '../agent/loop';
import { jobsReply } from '../agent/reply';
import type { ErrorCode, Reply, Stage } from '../contracts';
import type { Pool } from '../costs/budget';
import { matchNewResume } from '../jobs/match';
import { limits } from './config';
import { AppError, codeOf, explanationOf } from './errors';
import { errorTag, log } from './log';
import { failTurn, finishTurn, renewLease, type Lease } from './turns';

type Input = {
  lease: Lease;
  visitorId: string;
  conversationId: string;
  text: string;
  resumeText?: string;
  pool: Pool;
  onStage: (stage: Stage) => void;
};

/** `message` is there when we can say more than the code does, such as what is wrong with a file. */
type TurnResult = { ok: true } | { ok: false; code: ErrorCode; message?: string };

export async function runTurn(input: Input): Promise<TurnResult> {
  const { lease } = input;
  const started = Date.now();
  const lost = new AbortController();
  const signal = AbortSignal.any([
    lost.signal,
    AbortSignal.timeout(input.resumeText ? limits.resumeMs : limits.chatMs),
  ]);
  // Keep the lease alive while we work. If another server took over, stop and save nothing.
  const heartbeat = setInterval(() => {
    renewLease(lease).then(
      (mine) => {
        if (!mine) lost.abort();
      },
      () => {},
    );
  }, limits.leaseMs / 3);
  try {
    const reply = await produce(input, signal);
    if (!(await finishTurn(lease, reply, plain(reply)))) throw new AppError('deadline', 'lease lost');
    log('turn_done', { turn: lease.turnId, outcome: reply.outcome, ms: Date.now() - started });
    return { ok: true };
  } catch (error) {
    const code = codeOf(error);
    log('turn_failed', { turn: lease.turnId, code, error: errorTag(error), ms: Date.now() - started });
    await failTurn(lease, code).catch(() => {});
    return { ok: false, code, message: explanationOf(error) };
  } finally {
    clearInterval(heartbeat);
  }
}

async function produce(input: Input, signal: AbortSignal): Promise<Reply> {
  const { lease, visitorId, conversationId, onStage } = input;
  const context = await loadContext(visitorId, conversationId, lease.turnId);
  const spender = { pool: input.pool, turnId: lease.turnId, conversationId };
  if (input.resumeText) {
    // Sending a resume is already a clear request, so no model is needed to decide what to do with it.
    return jobsReply(
      await matchNewResume(input.resumeText, {
        visitorId,
        profile: context.profile,
        nextRef: context.nextRef,
        spender,
        signal,
        onStage,
      }),
    );
  }
  return runAgent({ turnId: lease.turnId, visitorId, text: input.text, context, spender, signal, onStage });
}

/** The reply as plain text, for the model's memory of the chat. */
const plain = (reply: Reply) =>
  [...reply.blocks.map((b) => b.text), ...reply.jobs.map(describeJob)].join('\n');
