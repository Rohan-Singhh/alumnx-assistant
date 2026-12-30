import type { Block, Outcome, Reply } from '../contracts';
import type { JobsResult } from '../jobs/match';
import { kbVersion } from '../knowledge/document';
import { missingText } from './fixed-text';
import type { Review } from './review';
import type { AgentTurn, ToolState } from './tools';

/** A reply that is only about jobs. Its words were written in code, so it needs no check. */
export function jobsReply({ text, ...jobs }: JobsResult, saved?: Reply['savedPreference']): Reply {
  const block: Block = { source: 'job', text, jobRefs: jobs.jobs.map((job) => job.ref) };
  return { ...jobs, outcome: 'jobs', blocks: [block], savedPreference: saved, showContact: false, kbVersion };
}

/** Everything that passed the check. Whatever failed twice is left out, and the person is told there is a gap. */
export function assembleReply(review: Review | undefined, turn: AgentTurn, tools: ToolState): Reply {
  const blocks = [...(review?.good ?? [])];
  const isMissing = () => blocks.some((b) => b.source === 'missing');
  const { text, ...jobs } = tools.jobs ?? { text: '', jobs: [] };
  if (text && !blocks.some((b) => b.source === 'job')) {
    blocks.push({ source: 'job', text, jobRefs: jobs.jobs.map((job) => job.ref) });
  }
  if ((!review || review.problems.length) && !isMissing()) {
    const topic = blocks.length ? 'the rest of that' : 'that';
    blocks.push({ source: 'missing', topic, text: missingText(topic, review?.lang ?? 'en', turn.turnId) });
  }
  return {
    ...jobs,
    outcome: outcomeOf(blocks, !!tools.jobs),
    blocks,
    savedPreference: tools.saved,
    showContact: isMissing(),
    kbVersion,
  };
}

function outcomeOf(blocks: Block[], searchedJobs: boolean): Outcome {
  const answered = blocks.some((b) => b.source !== 'missing' && b.source !== 'plain');
  if (blocks.some((b) => b.source === 'missing')) return answered ? 'partial' : 'not_in_kb';
  if (searchedJobs) return 'jobs';
  return answered ? 'answered' : 'chat';
}
