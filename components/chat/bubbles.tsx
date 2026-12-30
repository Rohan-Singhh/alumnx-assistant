'use client';
import { motion } from 'motion/react';
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Highlighter,
  Paperclip,
  RotateCcw,
  Smile,
  UserRound,
} from 'lucide-react';
import { useState } from 'react';
import {
  SCORE_WEIGHTS,
  type Block,
  type Cite,
  type JobCard,
  type Mood,
  type Reply,
  type Stage,
  type Turn,
} from '@/src/contracts';
import { clock, dayLabel, dollars, errorText, type SendError } from '../api';
import { MOODS } from '../labels';
import styles from './chat.module.css';

const pop = {
  initial: { opacity: 0, y: 10, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { type: 'spring' as const, stiffness: 520, damping: 38 },
};

export function MyBubble({
  text,
  file,
  fileName,
  at,
  sent,
}: {
  text: string;
  file?: Turn['user']['file'];
  fileName?: string;
  at: string;
  sent: boolean;
}) {
  const name =
    file === 'sample' ? 'Made-up resume' : (fileName ?? (file === 'pdf' ? 'Resume, PDF' : 'Resume, Word'));
  return (
    <motion.div {...pop} className={`${styles.bubble} ${styles.me}`} style={{ transformOrigin: '100% 100%' }}>
      {file && (
        <div className={styles.file}>
          <FileText size={28} aria-hidden />
          <div>
            <b>{name}</b>
            <small>{file === 'sample' ? 'Asha Verma, who doesn’t exist' : 'Read once, not stored'}</small>
          </div>
        </div>
      )}
      {text && <p className={styles.words}>{text}</p>}
      <span className={styles.meta}>
        {clock(at)}
        {sent ? (
          <CheckCheck size={16} aria-label="Read" className={styles.read} />
        ) : (
          <Clock size={13} aria-label="Sending" />
        )}
      </span>
    </motion.div>
  );
}

const STAGES: Record<Stage, string> = {
  thinking: 'typing…',
  checking: 'checking the source…',
  reading: 'reading your resume…',
  searching: 'searching the Alumnx portal…',
  filtering: 'removing jobs that don’t fit…',
  comparing: 'comparing skills…',
};
export const stageText = (stage: Stage) => STAGES[stage];

export function Typing({ stage, slow }: { stage: Stage; slow: boolean }) {
  return (
    <motion.div
      {...pop}
      className={`${styles.bubble} ${styles.them} ${styles.typing}`}
      style={{ transformOrigin: '0 100%' }}
    >
      <span className={styles.dots} aria-hidden>
        <i />
        <i />
        <i />
      </span>
      {slow && (
        <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} key={stage}>
          {stageText(stage)}
        </motion.span>
      )}
    </motion.div>
  );
}

type ReplyProps = {
  turn: Turn;
  reply: Reply;
  animate: boolean;
  isLast: boolean;
  onSource: (cite: Cite) => void;
  onInfo: () => void;
  onUpload: () => void;
  onSample: () => void;
  onRate: (value: Mood | null) => void;
};
export function ReplyBubble({
  turn,
  reply,
  animate,
  isLast,
  onSource,
  onInfo,
  onUpload,
  onSample,
  onRate,
}: ReplyProps) {
  const wide = reply.jobs.length > 0;
  return (
    <>
      <motion.div
        {...pop}
        initial={animate ? pop.initial : false}
        id={`reply-${turn.id}`}
        className={`${styles.bubble} ${styles.them} ${wide ? styles.wide : ''}`}
        style={{ transformOrigin: '0 100%' }}
      >
        {reply.blocks.map((b, i) => (
          <BlockView key={i} block={b} onSource={onSource} />
        ))}
        {reply.savedPreference && (
          <p className={styles.saved}>
            <Check size={14} aria-hidden /> I’ll remember: {PREFERENCE[reply.savedPreference.key]}{' '}
            {reply.savedPreference.value}
          </p>
        )}
        {reply.jobsSavedAt && (
          <p className={styles.note}>
            <Clock size={14} aria-hidden /> The portal didn’t answer, so these are from{' '}
            {dayLabel(reply.jobsSavedAt).toLowerCase()}, {clock(reply.jobsSavedAt)}.
          </p>
        )}
        {reply.jobs
          .filter((j) => !j.unscored)
          .map((j) => (
            <Job key={j.id} job={j} close={reply.close} animate={animate} />
          ))}
        {reply.jobs.some((j) => j.score) && (
          <p className={styles.removed}>
            The number is how well a job fits your resume, not your chance of getting it.
          </p>
        )}
        {reply.jobs.some((j) => j.unscored) && (
          <>
            <p className={styles.group}>Too little detail to score</p>
            {reply.jobs
              .filter((j) => j.unscored)
              .map((j) => (
                <Job key={j.id} job={j} animate={animate} />
              ))}
          </>
        )}
        {!!reply.removed?.length && (
          <p className={styles.removed}>
            Left out:{' '}
            {reply.removed
              .slice(0, 4)
              .map((r) => `${r.count} ${r.reason}`)
              .join(', ')}
            .
          </p>
        )}
        {reply.askForResume && isLast && (
          <div className={styles.choices}>
            <button className={styles.primary} onClick={onUpload}>
              <Paperclip size={16} aria-hidden /> Upload my resume
            </button>
            <button className={styles.secondary} onClick={onSample}>
              <UserRound size={16} aria-hidden /> Use a made-up one
            </button>
          </div>
        )}
        {reply.showContact && (
          <p className={styles.contact}>
            The Alumnx team can tell you:{' '}
            <a href="https://wa.me/919949014298" target="_blank" rel="noreferrer">
              +91 99490 14298
            </a>{' '}
            or <a href="mailto:support@alumnx.com">support@alumnx.com</a>
          </p>
        )}
        <span className={styles.meta}>
          {clock(turn.createdAt)}
          <button
            className={styles.cost}
            onClick={onInfo}
            aria-label={`Message info. Cost ${dollars(turn.costNano)}`}
          >
            {dollars(turn.costNano)}
          </button>
        </span>
      </motion.div>
      <Rate value={turn.rating} onRate={onRate} open={isLast} />
    </>
  );
}
const PREFERENCE = { city: 'you’re in', work_mode: 'you want', target_role: 'you’re aiming for' };

function BlockView({ block, onSource }: { block: Block; onSource: (c: Cite) => void }) {
  return (
    <div className={styles.block}>
      <p className={styles.words}>{block.text}</p>
      {(block.source === 'kb' || block.source === 'overview') && (
        <div className={styles.sources}>
          {block.cites.slice(0, 3).map((c, i) => (
            <button key={i} className={styles.source} onClick={() => onSource(c)}>
              <Highlighter size={15} aria-hidden />
              <span className="sr">Source: </span>
              <span>{short(c.text)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
const short = (t: string) => {
  const s = t
    .replace(/ \(₹[^)]*\)(?=: (?:Yes|No))/g, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/^ · | · $/g, '')
    .replace(/\n/g, ' ');
  return s.length > 64 ? `${s.slice(0, 62).trimEnd()}…` : s;
};

const PARTS = [
  ['skills', 'Skills'],
  ['level', 'Level'],
  ['role', 'Role'],
  ['city', 'City'],
] as const;
const partText = (points: number | undefined, key: keyof typeof SCORE_WEIGHTS) =>
  points === undefined ? '–' : `${points}/${SCORE_WEIGHTS[key]}`;
function Job({ job, close, animate }: { job: JobCard; close?: boolean; animate: boolean }) {
  return (
    <article className={styles.job}>
      <header>
        <div>
          <h3>{job.title}</h3>
          <p>{[job.company, job.place].filter(Boolean).join(' · ') || 'Company not stated'}</p>
        </div>
        {job.score && (
          <p className={styles.total}>
            <b>{job.score.total}</b>
            <span>{close ? 'near miss' : 'fit'}</span>
          </p>
        )}
      </header>
      {job.score && (
        <div
          className={styles.fit}
          role="img"
          aria-label={PARTS.map(([key, name]) => `${name} ${partText(job.score![key], key)}`).join(', ')}
        >
          {PARTS.map(([key, name], i) => (
            <div key={key} style={{ flexGrow: SCORE_WEIGHTS[key] }}>
              <span>
                <motion.i
                  initial={animate ? { scaleX: 0 } : false}
                  animate={{ scaleX: (job.score![key] ?? 0) / SCORE_WEIGHTS[key] }}
                  transition={{ duration: 0.5, delay: 0.15 + i * 0.06, ease: [0.2, 0.8, 0.2, 1] }}
                />
              </span>
              <b>{name}</b>
              <em>{partText(job.score![key], key)}</em>
            </div>
          ))}
        </div>
      )}
      {(job.matched.length > 0 || job.missing.length > 0) && (
        <p className={styles.skills}>
          {job.matched.map((s) => (
            <span key={s} className={job.score ? styles.has : styles.tag}>
              {job.score && <Check size={13} aria-label="You have" />}
              {s}
            </span>
          ))}
          {job.missing.map((s) => (
            <span key={s} className={styles.lacks}>
              Missing: {s}
            </span>
          ))}
        </p>
      )}
      {job.reasons.length > 0 && <p className={styles.reasons}>{job.reasons.join('. ')}.</p>}
      <a className={styles.primary} href={`/api/jobs/${job.id}/open`} target="_blank" rel="noreferrer">
        Open job <ArrowUpRight size={16} aria-hidden />
      </a>
    </article>
  );
}

/** Rating stays small on older replies, so the thread reads like a chat and not like a form. */
function Rate({ value, onRate, open }: { value?: Mood; onRate: (v: Mood | null) => void; open: boolean }) {
  const [asked, setAsked] = useState(false);
  if (!open && !asked) {
    const chosen = MOODS.find(([m]) => m === value);
    const Icon = chosen?.[2] ?? Smile;
    return (
      <button className={`${styles.rated} ${chosen ? styles[value!] : ''}`} onClick={() => setAsked(true)}>
        <Icon size={16} aria-hidden /> {chosen ? chosen[1] : 'Rate'}
      </button>
    );
  }
  return (
    <div className={styles.rate} role="radiogroup" aria-label="How was this reply?">
      {MOODS.map(([mood, label, Icon]) => (
        <button
          key={mood}
          role="radio"
          aria-checked={value === mood}
          className={value === mood ? styles[mood] : ''}
          onClick={() => onRate(value === mood ? null : mood)}
        >
          <motion.span
            animate={value === mood ? { scale: [1, 1.35, 1], rotate: [0, -8, 0] } : { scale: 1 }}
            transition={{ duration: 0.3 }}
          >
            <Icon size={18} aria-hidden />
          </motion.span>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ErrorBubble({ error, onRetry }: { error: SendError; onRetry: () => void }) {
  return (
    <motion.div {...pop} className={`${styles.bubble} ${styles.them} ${styles.error}`} role="alert">
      <p>{errorText(error)}</p>
      {error.retryable && (
        <button className={styles.secondary} onClick={onRetry}>
          <RotateCcw size={16} aria-hidden /> Try again
        </button>
      )}
    </motion.div>
  );
}
