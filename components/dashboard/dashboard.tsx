'use client';
import { motion, MotionConfig } from 'motion/react';
import { ArrowLeft, Lock, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Dashboard, DashboardChat, MoodCount, Topic } from '@/src/contracts';
import { clock, compact, dayLabel, dollars, getJson } from '../api';
import { MOODS, STEP_NAMES, TOPIC_NAMES } from '../labels';
import styles from './dashboard.module.css';

const RANGES: [Dashboard['range'], string][] = [
  ['today', 'Today'],
  ['week', '7 days'],
  ['all', 'All time'],
];
const total = (m: MoodCount) => m.happy + m.neutral + m.not_happy;
const plural = (n: number, one: string, more = `${one}s`) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : more}`;

export function DashboardView() {
  const [range, setRange] = useState<Dashboard['range']>('week');
  const [data, setData] = useState<Dashboard>();
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const load = useCallback(async (r: Dashboard['range'], quiet = false) => {
    if (!quiet) setState('loading');
    try {
      setData(await getJson<Dashboard>(`/api/dashboard?range=${r}`));
      setState('ready');
    } catch {
      if (!quiet) setState('failed');
    }
  }, []);
  useEffect(() => {
    void load(range);
  }, [load, range]);
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) void load(range, true);
    }, 20_000);
    return () => clearInterval(t);
  }, [load, range]);

  return (
    <MotionConfig reducedMotion="user">
      <main className={styles.page}>
        <header className={styles.top}>
          <Link href="/" className={styles.back}>
            <ArrowLeft size={18} aria-hidden /> Chat
          </Link>
          <h1>Dashboard</h1>
          <div className={styles.range} role="group" aria-label="Date range">
            {RANGES.map(([value, label]) => (
              <button key={value} aria-pressed={range === value} onClick={() => setRange(value)}>
                {range === value && (
                  <motion.span
                    layoutId="range"
                    className={styles.thumb}
                    transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  />
                )}
                <span>{label}</span>
              </button>
            ))}
          </div>
          <button className={styles.refresh} onClick={() => void load(range)} aria-label="Refresh">
            <RefreshCw size={18} className={state === 'loading' ? styles.spin : ''} />
          </button>
        </header>
        {state === 'failed' && (
          <p className={styles.failed} role="alert">
            I couldn’t load the dashboard. <button onClick={() => void load(range)}>Try again</button>
          </p>
        )}
        {data && <Panels d={data} key={data.range} />}
      </main>
    </MotionConfig>
  );
}

function Panels({ d }: { d: Dashboard }) {
  const cost = d.cost.reduce((n, c) => n + c.nano, 0);
  const tokens = d.cost.reduce((n, c) => n + c.input + c.output, 0);
  const chats = d.chats.visitor + d.chats.test;
  if (!chats)
    return (
      <section className={styles.empty}>
        <h2>Nothing here yet</h2>
        <p>As soon as someone asks a question, you’ll see what they asked, how it went and what it cost.</p>
        <Link href="/">Ask the first question</Link>
      </section>
    );
  return (
    <>
      <dl className={styles.totals}>
        <Total
          label="Conversations"
          value={chats.toLocaleString('en-IN')}
          note={
            d.chats.test ? `${d.chats.visitor} by visitors, ${d.chats.test} by our tests` : 'all by visitors'
          }
        />
        <Total
          label="Questions answered"
          value={d.questions.toLocaleString('en-IN')}
          note={`${(d.questions / chats).toFixed(1)} per conversation`}
        />
        <Total label="Tokens" value={compact(tokens)} note="pieces of words read and written" />
        <Total
          label="Estimated cost"
          value={dollars(cost)}
          note={`${dollars(Math.round(cost / chats))} per conversation`}
        />
      </dl>
      <div className={styles.grid}>
        <Feelings d={d} />
        <Card title="What people ask" note="Sorted by the AI, a little after each reply.">
          <Bars
            rows={Object.entries(d.topics)
              .filter(([, n]) => n > 0)
              .sort((a, b) => b[1] - a[1])
              .map(([t, n]) => ({ label: TOPIC_NAMES[t as Topic], value: n, text: String(n) }))}
            empty="No question has been sorted yet."
          />
        </Card>
        <Card
          title="What I couldn’t answer"
          note="Add these to the Knowledge Base and the assistant can answer them."
          accent
        >
          {d.notAnswered.length ? (
            <ol className={styles.gaps}>
              {d.notAnswered.map((g) => (
                <li key={g.topic}>
                  <span>{g.topic}</span>
                  <b>{plural(g.count, 'time')}</b>
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.quiet}>No gaps so far.</p>
          )}
        </Card>
        <Card title="Where the money goes" note={`${dollars(cost)} in total, by step.`}>
          <Bars
            rows={d.cost.map((c) => ({
              label: STEP_NAMES[c.stage],
              value: c.nano,
              text: dollars(c.nano),
              detail: `${plural(c.calls, 'call')}, ${compact(c.input)} in, ${compact(c.output)} out`,
            }))}
            empty="No model calls yet."
          />
        </Card>
        <Card title="Tokens and cost by day" note="Each bar is a day’s tokens, with its cost above.">
          <Days days={d.daily} />
        </Card>
        <Card title="Recommended jobs" note="A job someone opens is the best sign that a match was good.">
          {d.jobsShown ? (
            <p className={styles.opened}>
              <b>{d.jobsOpened}</b> opened, of {plural(d.jobsShown, 'job')} shown
            </p>
          ) : (
            <p className={styles.quiet}>No jobs shown yet.</p>
          )}
          {d.jobsShown > 0 && (
            <span className={styles.meter}>
              <motion.i
                initial={{ scaleX: 0 }}
                animate={{ scaleX: d.jobsOpened / d.jobsShown }}
                transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
              />
            </span>
          )}
        </Card>
      </div>
      <Conversations list={d.conversations} />
    </>
  );
}
const Total = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div>
    <dt>{label}</dt>
    <dd>
      {value}
      <small>{note}</small>
    </dd>
  </div>
);
const Card = ({
  title,
  note,
  accent,
  wide,
  children,
}: {
  title: string;
  note?: string;
  accent?: boolean;
  wide?: boolean;
  children: ReactNode;
}) => (
  <section className={`${styles.card} ${accent ? styles.accent : ''} ${wide ? styles.wide : ''}`}>
    <h2>{title}</h2>
    {note && <p className={styles.quiet}>{note}</p>}
    {children}
  </section>
);

function Feelings({ d }: { d: Dashboard }) {
  const { same, both } = d.agreement;
  return (
    <Card title="How people feel">
      <h3 className={styles.who}>
        <span className={`${styles.swatch} ${styles.ink}`} aria-hidden />
        Human Provided<small>{plural(total(d.human), 'reply', 'replies')} rated by a person</small>
      </h3>
      <Split counts={d.human} kind="ink" empty="Nobody has rated a reply yet." />
      <h3 className={styles.who}>
        <span className={`${styles.swatch} ${styles.pencil}`} aria-hidden />
        AI Evaluated<small>{plural(total(d.ai), 'reply', 'replies')} nobody rated, judged by the AI</small>
      </h3>
      <Split counts={d.ai} kind="pencil" empty="Nothing judged yet." />
      <p className={styles.key}>
        {MOODS.map(([m, label, Icon]) => (
          <span key={m} className={styles[m]}>
            <Icon size={16} aria-hidden /> {label}
          </span>
        ))}
      </p>
      <p className={styles.agree}>
        {both >= 5 ? (
          <>
            When a person rated the same reply, the AI agreed{' '}
            <b>
              {same} of {both}
            </b>{' '}
            times.
          </>
        ) : (
          <>How often the AI agrees with people shows up after 5 shared ratings. So far: {both}.</>
        )}
        {d.labelsWaiting > 0 && ` ${plural(d.labelsWaiting, 'reply', 'replies')} still waiting to be judged.`}
        {d.notLabelled > 0 && ` ${plural(d.notLabelled, 'reply', 'replies')} could not be judged.`}
      </p>
    </Card>
  );
}
function Split({ counts, kind, empty }: { counts: MoodCount; kind: 'ink' | 'pencil'; empty: string }) {
  const all = total(counts);
  if (!all) return <p className={styles.none}>{empty}</p>;
  return (
    <div
      className={`${styles.split} ${styles[kind]}`}
      role="img"
      aria-label={MOODS.map(([m, l]) => `${l} ${counts[m]}`).join(', ')}
    >
      {MOODS.filter(([m]) => counts[m] > 0).map(([m], i) => (
        <motion.i
          key={m}
          className={styles[m]}
          style={{ flexGrow: counts[m] }}
          initial={{ opacity: 0, scaleX: 0.6 }}
          animate={{ opacity: 1, scaleX: 1 }}
          transition={{ duration: 0.45, delay: i * 0.07, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <b>{counts[m]}</b>
          <span>{Math.round((100 * counts[m]) / all)}%</span>
        </motion.i>
      ))}
    </div>
  );
}

function Bars({
  rows,
  empty,
}: {
  rows: { label: string; value: number; text: string; detail?: string }[];
  empty: string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  if (!rows.length) return <p className={styles.quiet}>{empty}</p>;
  return (
    <ul className={styles.bars}>
      {rows.map((r, i) => (
        <li key={r.label}>
          <p>
            <span>{r.label}</span>
            <b>{r.text}</b>
          </p>
          <span className={styles.track}>
            <motion.i
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.5, delay: i * 0.05, ease: [0.2, 0.8, 0.2, 1] }}
              style={{ width: `${Math.max(1.5, (100 * r.value) / max)}%` }}
            />
          </span>
          {r.detail && <small>{r.detail}</small>}
        </li>
      ))}
    </ul>
  );
}
function Days({ days }: { days: Dashboard['daily'] }) {
  const max = Math.max(...days.map((d) => d.tokens), 1);
  if (!days.length) return <p className={styles.quiet}>No model calls yet.</p>;
  return (
    <ol className={styles.days}>
      {days.map((d) => (
        <li key={d.day} aria-label={`${d.day}: ${compact(d.tokens)} tokens, ${dollars(d.nano)}`}>
          <small>{dollars(d.nano)}</small>
          <motion.i
            initial={{ scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ height: `${Math.max(3, (110 * d.tokens) / max)}px` }}
          />
          <b>{compact(d.tokens)}</b>
          <span>
            {new Date(`${d.day}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Conversations({ list }: { list: DashboardChat[] }) {
  return (
    <Card
      title="Conversations"
      note="You can open your own chats. Other people’s show only totals, so nobody’s messages are public."
      wide
    >
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Conversation</th>
              <th>About</th>
              <th>Feeling</th>
              <th>Who says so</th>
              <th>Replies</th>
              <th>Tokens in / out</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const mood = c.human ?? c.ai;
              const [, label, Icon] = MOODS.find(([m]) => m === mood) ?? [];
              return (
                <tr key={c.id}>
                  <td>
                    {c.mine ? (
                      <Link href={`/#${c.id}`}>{c.title}</Link>
                    ) : (
                      <span className={c.test ? '' : styles.hidden}>
                        {!c.test && <Lock size={13} aria-hidden />}
                        {c.title}
                      </span>
                    )}
                    <small>
                      {dayLabel(c.at)}, {clock(c.at)}
                      {c.mine ? ', yours' : c.test ? ', our test' : ''}
                    </small>
                  </td>
                  <td>{c.topic ? TOPIC_NAMES[c.topic] : 'Not sorted yet'}</td>
                  <td>
                    {Icon ? (
                      <span className={`${styles.mood} ${styles[mood!]}`}>
                        <Icon size={16} aria-hidden /> {label}
                      </span>
                    ) : (
                      'Not known yet'
                    )}
                  </td>
                  <td>
                    {mood ? (
                      <span className={c.human ? styles.byHuman : styles.byAi}>
                        {c.human ? 'Human Provided' : 'AI Evaluated'}
                      </span>
                    ) : (
                      ''
                    )}
                  </td>
                  <td>{c.turns}</td>
                  <td>
                    {compact(c.input)} / {compact(c.output)}
                  </td>
                  <td>{dollars(c.nano)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
