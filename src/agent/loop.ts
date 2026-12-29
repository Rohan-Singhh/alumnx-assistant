// The agent. The model may answer, use a tool, or ask one question back, in at most four steps.
// Whatever it decides to say then goes through the source check before anyone sees it.
import type { Content } from '@google/genai';
import type { Reply } from '../contracts';
import { log } from '../platform/log';
import { latestMessage } from './context';
import { SYSTEM } from './prompt';
import { generate } from './provider';
import { assembleReply, jobsReply } from './reply';
import { reviewDraft, type Review } from './review';
import { DECLARATIONS, runTools, type AgentTurn, type ToolState } from './tools';

const MAX_STEPS = 4;

export async function runAgent(turn: AgentTurn): Promise<Reply> {
  const contents: Content[] = [...turn.context.history, latestMessage(turn.text, turn.context)];
  const tools: ToolState = {};
  let review: Review | undefined;
  let retried = false; // one second chance per message, whatever went wrong

  // The extra step is only ever used by a retry.
  for (let step = 1; step <= MAX_STEPS + 1; step++) {
    turn.onStage(retried ? 'checking' : 'thinking');
    const answer = await generate(
      {
        stage: retried ? 'agent_retry' : 'agent',
        system: SYSTEM,
        contents,
        maxOutput: 3000,
        timeoutMs: 25_000,
        signal: turn.signal,
        tools: { declarations: DECLARATIONS, only: retried || step >= MAX_STEPS ? ['reply'] : undefined },
      },
      turn.spender,
    );

    if (!answer.calls.length) {
      // A safety stop, a length stop, or plain text instead of a function call.
      log('agent_no_call', { turn: turn.turnId, finish: answer.finish });
      if (retried) break;
      retried = true;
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
      if (!latest.problems.length || retried) break;
      log('reply_rejected', { turn: turn.turnId, blocks: latest.problems.length });
      retried = true;
      responses.push(respondTo(reply, { rejected: latest.problems, fix: FIX }));
    }
    contents.push({ role: 'user', parts: responses });
  }
  return assembleReply(review, turn, tools);
}

const FIX =
  'Correct these blocks and send the whole reply again. If the document does not say it, use "missing".';

/** Gemini needs exactly one response for every function call, matched by id. */
const respondTo = (call: { name: string; id?: string }, response: Record<string, unknown>) => ({
  functionResponse: { name: call.name, id: call.id, response },
});
