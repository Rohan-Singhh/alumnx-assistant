import type { Profile, Reply } from '../contracts';
import { cityOf } from '../jobs/fields';
import { db } from '../platform/db';
import type { AgentTurn } from './tools';

type Preference = NonNullable<Reply['savedPreference']>;

/** Saves a preference only if the person really said it, so a guess can never become a memory. */
export async function savePreference(turn: AgentTurn, wanted: Preference): Promise<Preference | null> {
  const said = `${turn.context.said}\n${turn.text}`;
  const value = heard(wanted, said);
  if (!value) return null;
  await db().query(
    `insert into profile (visitor_id, ${wanted.key}) values ($1, $2)
     on conflict (visitor_id) do update set ${wanted.key} = excluded.${wanted.key}, updated_at = now()`,
    [turn.visitorId, value],
  );
  const { profile } = turn.context; // the rest of this message should already use it
  if (wanted.key === 'city') profile.city = value;
  if (wanted.key === 'work_mode') profile.workMode = value as Profile['workMode'];
  if (wanted.key === 'target_role') profile.targetRole = value;
  return { key: wanted.key, value };
}

const WORK_MODES: Record<string, RegExp> = {
  remote: /remote|work from home|wfh/i,
  office: /office|on-?site/i,
  hybrid: /hybrid/i,
  any: /any/i,
};

/** The value in its standard form, or undefined if the person's own words don't contain it. */
function heard({ key, value }: Preference, said: string): string | undefined {
  const words = said.toLowerCase();
  if (key === 'work_mode')
    return WORK_MODES[value.toLowerCase()]?.test(said) ? value.toLowerCase() : undefined;
  if (key === 'target_role') {
    const stated = value
      .toLowerCase()
      .split(/\s+/)
      .every((word) => words.includes(word.replace(/s$/, '')));
    return stated ? value : undefined;
  }
  const city = cityOf(value); // "Bangalore" and "Bengaluru" are the same place
  if (city) return said.split('\n').some((line) => cityOf(line) === city) ? city : undefined;
  return words.includes(value.toLowerCase()) ? value : undefined;
}
