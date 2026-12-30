// The whole life of one message. Start reading here.
import { describeJob, loadContext } from '../agent/context';
import { runAgent } from '../agent/loop';
import { jobsReply } from '../agent/reply';
import type { ErrorCode, Reply, Stage } from '../contracts';
import type { Pool } from '../costs/budget';
import { matchNewResume } from '../jobs/match';
import { limits } from './config';
import { AppError, codeOf, explanationOf } from './errors';
import { errorTag, log } from './log';
import { failTurn, finishTurn, type Run } from './turns';

type Input = {
  run: Run;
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
  const { turnId } = input.run;
  const started = Date.now();
  try {
    const reply = await produceReply(input);
    const saved = await finishTurn(input.run, reply, asText(reply));
    if (!saved) throw new AppError('deadline', 'another run took over');
    log('turn_done', { turn: turnId, outcome: reply.outcome, ms: Date.now() - started });
    return { ok: true };
  } catch (error) {
    const code = codeOf(error);
    log('turn_failed', { turn: turnId, code, error: errorTag(error), ms: Date.now() - started });
    await failTurn(input.run, code).catch(() => {});
    return { ok: false, code, message: explanationOf(error) };
  }
}

async function produceReply({
  run,
  visitorId,
  conversationId,
  text,
  resumeText,
  pool,
  onStage,
}: Input): Promise<Reply> {
  const context = await loadContext(visitorId, conversationId, run.turnId);
  const spender = { pool, turnId: run.turnId, conversationId };
  const signal = AbortSignal.timeout(resumeText ? limits.resumeMs : limits.chatMs);
  if (!resumeText)
    return runAgent({ turnId: run.turnId, visitorId, text, context, spender, signal, onStage });

  // Sending a resume is already a clear request, so no model is asked what to do with it.
  const { profile, nextRef } = context;
  return jobsReply(
    await matchNewResume(resumeText, { visitorId, profile, nextRef, spender, signal, onStage }),
  );
}

/** The reply as plain text, for the model's memory of the chat. */
const asText = (reply: Reply) =>
  [...reply.blocks.map((b) => b.text), ...reply.jobs.map(describeJob)].join('\n');
