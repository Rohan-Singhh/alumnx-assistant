// The agent. The model may answer, use a tool, or ask one question back, in at most four steps.
// Whatever it decides to say then goes through the source check before anyone sees it.
import type { Content } from '@google/genai';
import type { Reply } from '../contracts';
import { findPassages } from '../knowledge/search';
import { log } from '../platform/log';
import { isKnownGap } from './check';
import { latestMessage } from './context';
import { SYSTEM } from './prompt';
import { generate } from './provider';
import { assembleReply, jobsReply } from './reply';
import { reviewDraft, type Review } from './review';
import { DECLARATIONS, lookAgain, runTools, type AgentTurn, type ToolState } from './tools';

const MAX_STEPS = 4;

export async function runAgent(turn: AgentTurn): Promise<Reply> {
  const { context, spender, signal } = turn;
  const passages = await findPassages(turn.text, { before: context.previousMessage, spender, signal });
  const contents: Content[] = [...context.history, latestMessage(turn.text, passages, context)];
  const tools: ToolState = { shown: new Set(passages.map((passage) => passage.id)) };
  let review: Review | undefined;
  let nudged = false; // asked once more after an answer with no function call
  let corrected = false; // asked once more after failing the source check
  const rejected: string[] = [];

  // The extra step is only ever used by a correction.
  for (let step = 1; step <= MAX_STEPS + 1; step++) {
    turn.onStage(corrected ? 'checking' : 'thinking');
    const answer = await generate(
      {
        stage: corrected ? 'agent_retry' : 'agent',
        system: SYSTEM,
        contents,
        maxOutput: 1500,
        timeoutMs: 12_000, // a normal answer takes two seconds, so a stuck one is worth asking again soon
        signal: turn.signal,
        tools: { declarations: DECLARATIONS, only: corrected || step >= MAX_STEPS ? ['reply'] : undefined },
      },
      turn.spender,
    );

    if (!answer.calls.length) {
      // A safety stop, a length stop, or plain text instead of a function call.
      log('agent_no_call', { turn: turn.turnId, finish: answer.finish });
      if (nudged) break;
      nudged = true;
      contents.push({
        role: 'user',
        parts: [{ text: 'Answer by calling the function "reply". Keep it short.' }],
      });
      continue;
    }
    contents.push(answer.content); // sent back unchanged, because it carries the model's thought signature

    const { responses, searched } = await runTools(answer.calls, turn, tools);
    // Only jobs were asked for, and code has already written that answer.
    if (searched && tools.jobs && !tools.alsoAsked) return jobsReply(tools.jobs, tools.saved);

    const reply = answer.calls.find((call) => call.name === 'reply');
    if (reply && searched) {
      responses.push(respondTo(reply, { ignored: 'Read the search results first, then reply.' }));
    } else if (reply) {
      turn.onStage('checking');
      const latest = reviewDraft(reply.args, turn, tools.jobs);
      if (!review || latest.good.length >= review.good.length) review = latest;
      const gap = corrected || tools.lookedAgain ? undefined : unconfirmedGap(latest);
      if (gap) {
        // "I don't have that" is only allowed after a second look, using the model's own words for the topic.
        const more = await lookAgain(`${gap} ${turn.text}`, turn, tools);
        responses.push(respondTo(reply, { not_sent: 'Check these passages first, then reply again.', more }));
        contents.push({ role: 'user', parts: responses });
        continue;
      }
      rejected.push(...latest.problems.flatMap((p) => p.errors));
      if (!latest.problems.length || corrected) break;
      log('reply_rejected', { turn: turn.turnId, blocks: latest.problems.length });
      corrected = true;
      responses.push(respondTo(reply, { rejected: latest.problems, fix: FIX }));
    }
    contents.push({ role: 'user', parts: responses });
  }
  const final = assembleReply(review, tools);
  // Only the evaluation sees why a draft was refused. It is how the check and the instructions get better.
  return spender.pool === 'eval' && rejected.length ? { ...final, rejected } : final;
}

/** A topic the model says is missing, unless we already know that neither document covers it. */
function unconfirmedGap({ good }: Review): string | undefined {
  const missing = good.find((block) => block.source === 'missing' && !isKnownGap(block.topic));
  return missing?.source === 'missing' ? missing.topic : undefined;
}

const FIX =
  'Correct these blocks and send the whole reply again. If the document does not say it, use "missing".';

/** Gemini needs exactly one response for every function call, matched by id. */
const respondTo = (call: { name: string; id?: string }, response: Record<string, unknown>) => ({
  functionResponse: { name: call.name, id: call.id, response },
});
