// Every type shared between the server and the browser lives here.

export type Mood = 'happy' | 'neutral' | 'not_happy';
export const TOPICS = [
  'fees_plans',
  'schedule_curriculum',
  'eligibility',
  'career_advice',
  'jobs_resume',
  'talent_hunt',
  'company_founder',
  'other',
] as const;
export type Topic = (typeof TOPICS)[number];
export type Outcome = 'answered' | 'partial' | 'not_in_kb' | 'jobs' | 'chat';
export type WorkMode = 'remote' | 'office' | 'hybrid' | 'any';
export type FileKind = 'pdf' | 'word' | 'sample';

/** What the person sees while they wait. */
export type Stage = 'thinking' | 'checking' | 'reading' | 'searching' | 'filtering' | 'comparing';
/** What each model call was for. Costs are grouped by this. */
export type CallStage = 'search' | 'agent' | 'agent_retry' | 'resume_read' | 'job_compare' | 'label';

export type ErrorCode =
  | 'model_down'
  | 'deadline'
  | 'budget'
  | 'rate_limited'
  | 'gave_up'
  | 'busy'
  | 'bad_file'
  | 'reload'
  | 'internal';

export type SourceDoc = 'kb' | 'overview';
/** An exact passage in one of the two Alumnx documents. */
export type Cite = {
  doc: SourceDoc;
  section: string;
  title: string;
  start: number;
  end: number;
  text: string;
};

export type Block =
  | { source: 'kb' | 'overview'; text: string; cites: Cite[] }
  | { source: 'job'; text: string; jobRefs: string[] }
  | { source: 'profile'; text: string }
  | { source: 'missing'; topic: string; text: string }
  | { source: 'plain'; text: string };

export type Score = { skills: number; level: number; role: number; city: number };
export const SCORE_WEIGHTS: Score = { skills: 50, level: 25, role: 15, city: 10 };
export type JobCard = {
  id: string;
  ref: string;
  title: string;
  url: string;
  company?: string;
  place?: string;
  level?: string;
  matched: string[];
  missing: string[];
  reasons: string[];
  /** How well it fits, not the chance of being hired. A part the post doesn't state is left out, and the rest is scaled to 100. */
  score?: Partial<Score> & { total: number };
  /** From a resume search, but the post names fewer than two skills. A number would be a guess. */
  unscored?: boolean;
};

export type Reply = {
  outcome: Outcome;
  blocks: Block[];
  jobs: JobCard[];
  /** The scored jobs fell short. They are shown only because nothing qualified. */
  close?: boolean;
  removed?: { reason: string; count: number }[];
  /** Set when the portal was down and older results were used. */
  jobsSavedAt?: string;
  savedPreference?: { key: 'city' | 'work_mode' | 'target_role'; value: string };
  showContact: boolean;
  askForResume?: boolean;
  /** Why drafts were refused. Only in the evaluation's own chats. */
  rejected?: string[];
  kbVersion: number;
};

export type Turn = {
  id: string;
  clientMessageId: string;
  status: 'running' | 'done' | 'failed';
  createdAt: string;
  user: { text: string; file?: FileKind };
  reply?: Reply;
  rating?: Mood;
  costNano: number;
  error?: { code: ErrorCode; retryable: boolean; message?: string };
};

export type StreamEvent =
  | { type: 'stage'; stage: Stage }
  | { type: 'turn'; turn: Turn }
  | { type: 'error'; code: ErrorCode; retryable: boolean; message?: string };

export type ConversationSummary = { id: string; title: string; preview: string; at: string };

export type CallCost = {
  stage: CallStage;
  model: string;
  input: number;
  cached: number;
  output: number;
  thinking: number;
  costNano: number;
  ms: number;
};
export type CostDetail = {
  calls: CallCost[];
  turnNano: number;
  conversationNano: number;
  conversationTokens: number;
};

export type Resume = {
  name?: string;
  titles: string[];
  skills: string[];
  years: number;
  city?: string;
  education: string[];
  /** Job searches worth running for this person. */
  searches: string[];
};
export type Profile = { city?: string; workMode?: WorkMode; targetRole?: string; resume?: Resume };

export type MoodCount = Record<Mood, number>;
export type Dashboard = {
  range: 'today' | 'week' | 'all';
  chats: { visitor: number; test: number };
  questions: number;
  topics: Record<Topic, number>;
  human: MoodCount;
  ai: MoodCount;
  labelsWaiting: number;
  notLabelled: number;
  agreement: { same: number; both: number };
  cost: { stage: CallStage; calls: number; input: number; output: number; nano: number }[];
  daily: { day: string; tokens: number; nano: number }[];
  jobsShown: number;
  jobsOpened: number;
  notAnswered: { topic: string; count: number }[];
  conversations: DashboardChat[];
};
export type DashboardChat = {
  id: string;
  mine: boolean;
  test: boolean;
  title: string;
  at: string;
  topic?: Topic;
  human?: Mood;
  ai?: Mood;
  turns: number;
  input: number;
  output: number;
  nano: number;
};
