import { Frown, Meh, Smile, type LucideIcon } from 'lucide-react';
import type { CallStage, Mood, Topic } from '@/src/contracts';

export const MOODS: [Mood, string, LucideIcon][] = [
  ['happy', 'Happy', Smile],
  ['neutral', 'Neutral', Meh],
  ['not_happy', 'Not happy', Frown],
];
export const TOPIC_NAMES: Record<Topic, string> = {
  fees_plans: 'Fees and plans',
  schedule_curriculum: 'Schedule and curriculum',
  eligibility: 'Who can join',
  career_advice: 'Career advice',
  jobs_resume: 'Jobs and resumes',
  talent_hunt: 'FDE Talent Hunt',
  company_founder: 'Alumnx and its founder',
  other: 'Something else',
};
export const STEP_NAMES: Record<CallStage, string> = {
  search: 'Finding the right passages',
  agent: 'Answering',
  agent_retry: 'Second try, after the source check',
  resume_read: 'Reading the resume',
  job_compare: 'Comparing jobs',
  label: 'Labelling topic and mood',
};
