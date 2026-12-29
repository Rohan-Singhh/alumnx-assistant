import type { WorkMode } from '../contracts';
/** A job as the portal returned it, with whatever fields it gave us. */
export type Job = {
  title: string;
  url: string | null;
  company?: string;
  location?: string;
  experience?: string;
  skills?: string[];
  description?: string;
};
/** One thing a job asks for, and whether the resume has it. */
export type Need = { skill: string; must: boolean; match: 'yes' | 'close' | 'no' };
export type Compared = Job & { needs?: Need[]; roleFit?: number };
export type Wants = { cities: string[]; mode?: WorkMode; role?: string };
