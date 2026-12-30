'use client';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Trash2, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { Cite, CostDetail, Profile } from '@/src/contracts';
import { compact, dollars, getJson } from '../api';
import { STEP_NAMES } from '../labels';
import styles from './sheets.module.css';

export type SheetState =
  { kind: 'source'; cite: Cite } | { kind: 'info'; turnId: string } | { kind: 'memory' } | null;

/** Slides up on a phone and in from the side on a desktop. The phone's back button closes it. */
export function Sheets({
  sheet,
  onClose,
  onDeleted,
}: {
  sheet: SheetState;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [side, setSide] = useState(false);
  useEffect(() => {
    setSide(matchMedia('(min-width: 900px)').matches);
  }, [sheet]);
  const away = side ? { x: '100%' } : { y: '100%' };
  return (
    <Dialog.Root open={!!sheet} onOpenChange={(open) => !open && onClose()}>
      <AnimatePresence>
        {sheet && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                className={styles.scrim}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount aria-describedby={undefined}>
              <motion.div
                className={styles.sheet}
                initial={away}
                animate={{ x: 0, y: 0 }}
                exit={away}
                transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
              >
                {sheet.kind === 'source' && <Source cite={sheet.cite} />}
                {sheet.kind === 'info' && <Info turnId={sheet.turnId} />}
                {sheet.kind === 'memory' && <Memory onDeleted={onDeleted} />}
                <Dialog.Close className={styles.close} aria-label="Close">
                  <X size={20} />
                </Dialog.Close>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className={styles.head}>
    <Dialog.Title>{title}</Dialog.Title>
    {children && <p>{children}</p>}
  </header>
);

type SectionData = { version: number; id: string; title: string; lines: { kind: string; text: string }[] };

function Source({ cite }: { cite: Cite }) {
  const [section, setSection] = useState<SectionData>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    getJson<SectionData>(`/api/source/${cite.doc}/${cite.section}`).then(setSection, () => setFailed(true));
  }, [cite]);
  return (
    <>
      <Head title={cite.doc === 'kb' ? 'From the Knowledge Base' : 'From the Alumnx overview'}>
        Section {cite.section}, {cite.title}
      </Head>
      <div className={styles.body}>
        {failed && (
          <p className={styles.quiet}>
            I couldn’t load the page around this quote. The words were: “{cite.text}”
          </p>
        )}
        {section && <Passage section={section} cite={cite} />}
      </div>
    </>
  );
}

/** The whole section, with the quoted characters highlighted exactly where they stand. */
function Passage({ section, cite }: { section: SectionData; cite: Cite }) {
  const still = useReducedMotion();
  let position = 0;
  return (
    <div className={styles.paper}>
      {section.lines.map((line, i) => {
        const start = position;
        position += line.text.length + 1;
        const from = Math.max(cite.start - start, 0);
        const to = Math.min(cite.end - start, line.text.length);
        const hit = from < to;
        const mark = (text: string) => (
          <motion.mark
            ref={(el: HTMLElement | null) => {
              if (el && start + line.text.length >= cite.start && start <= cite.start)
                el.scrollIntoView({ block: 'center' });
            }}
            initial={still ? false : { backgroundSize: '0% 100%' }}
            animate={{ backgroundSize: '100% 100%' }}
            transition={{ duration: 0.48, delay: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
          >
            {text}
          </motion.mark>
        );
        if (line.kind === 'row')
          return <Row key={i} text={line.text} from={hit ? from : -1} to={to} mark={mark} />;
        const body = hit ? (
          <>
            {line.text.slice(0, from)}
            {mark(line.text.slice(from, to))}
            {line.text.slice(to)}
          </>
        ) : (
          line.text
        );
        return line.kind === 'h' ? (
          <h4 key={i}>{body}</h4>
        ) : (
          <p key={i} className={line.kind === 'li' ? styles.item : ''}>
            {body}
          </p>
        );
      })}
    </div>
  );
}
function Row({
  text,
  from,
  to,
  mark,
}: {
  text: string;
  from: number;
  to: number;
  mark: (t: string) => ReactNode;
}) {
  let position = 2; // each row starts with "| "
  return (
    <div className={styles.row}>
      {text
        .replace(/^\| | \|$/g, '')
        .split(' | ')
        .map((cell, i) => {
          const start = position;
          position += cell.length + 3;
          const [a, b] = [Math.max(from - start, 0), Math.min(to - start, cell.length)];
          return (
            <span key={i}>
              {from >= 0 && a < b ? (
                <Fragment>
                  {cell.slice(0, a)}
                  {mark(cell.slice(a, b))}
                  {cell.slice(b)}
                </Fragment>
              ) : (
                cell
              )}
            </span>
          );
        })}
    </div>
  );
}

function Info({ turnId }: { turnId: string }) {
  const [cost, setCost] = useState<CostDetail>();
  useEffect(() => {
    getJson<CostDetail>(`/api/turns/${turnId}/cost`).then(setCost, () => {});
  }, [turnId]);
  if (!cost) return <Head title="Message info">Adding it up…</Head>;
  return (
    <>
      <Head title="Message info">What this reply took, step by step.</Head>
      <div className={styles.body}>
        {cost.calls.length ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Step</th>
                <th>In</th>
                <th>Out</th>
                <th>Cost</th>
              </tr>
            </thead>
            <tbody>
              {cost.calls.map((c, i) => (
                <tr key={i}>
                  <td>
                    {STEP_NAMES[c.stage]}
                    <small>
                      {c.model}, {(c.ms / 1000).toFixed(1)} s
                    </small>
                  </td>
                  <td>
                    {compact(c.input)}
                    {c.cached > 0 && <small>{compact(c.cached)} cached</small>}
                  </td>
                  <td>
                    {compact(c.output + c.thinking)}
                    {c.thinking > 0 && <small>{compact(c.thinking)} thinking</small>}
                  </td>
                  <td>{dollars(c.costNano)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>This reply</td>
                <td>{compact(sum(cost, 'input'))}</td>
                <td>{compact(sum(cost, 'output') + sum(cost, 'thinking'))}</td>
                <td>{dollars(cost.turnNano)}</td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <p className={styles.quiet}>This reply needed no model, so it cost nothing.</p>
        )}
        <p className={styles.whole}>
          <span>Whole conversation</span>
          <b>{compact(cost.conversationTokens)} tokens</b>
          <b>{dollars(cost.conversationNano)}</b>
        </p>
        <p className={styles.quiet}>
          Tokens are pieces of words. The topic and mood step runs a little later, so this total can still
          grow.
        </p>
      </div>
    </>
  );
}
const sum = (c: CostDetail, key: 'input' | 'output' | 'thinking') => c.calls.reduce((n, x) => n + x[key], 0);

function Memory({ onDeleted }: { onDeleted: () => void }) {
  const [me, setMe] = useState<Profile>();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getJson<Profile>('/api/me').then(setMe, () => setMe({}));
  }, []);
  const facts: [string, string | undefined][] = me
    ? [
        ['City', me.city ?? me.resume?.city],
        ['Way of working', me.workMode],
        ['Role you want', me.targetRole],
        ['Past roles', me.resume?.titles.join(', ')],
        ['Experience', me.resume && `${me.resume.years} years`],
        ['Skills', me.resume?.skills.join(', ')],
        ['Education', me.resume?.education.join('; ')],
      ]
    : [];
  const known = facts.filter(([, v]) => v);
  async function remove() {
    setBusy(true);
    const response = await fetch('/api/me', { method: 'DELETE' }).catch(() => null);
    setBusy(false);
    if (response?.ok || response?.status === 404) onDeleted();
  }
  return (
    <>
      <Head title="What I remember">Kept so you don’t have to repeat yourself.</Head>
      <div className={styles.body}>
        {me &&
          (known.length ? (
            <dl className={styles.facts}>
              {known.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={styles.quiet}>
              Nothing about you yet, only your chats. Send a resume or tell me your city, and it shows up
              here.
            </p>
          ))}
        <section className={styles.privacy}>
          <h3>Your data</h3>
          <p>
            Your chats and this profile are stored. Your resume file is not. Phone numbers and emails are
            removed where I can find them before the AI model reads it, and the jobs portal only gets your job
            titles, skills and years. The Alumnx team can read chats, and what is sent to the AI model.
          </p>
          {sure ? (
            <div className={styles.confirm}>
              <p>This deletes every chat, rating and saved detail. It can’t be undone.</p>
              <button className={styles.danger} onClick={remove} disabled={busy}>
                {busy ? 'Deleting…' : 'Delete everything'}
              </button>
              <button className={styles.keep} onClick={() => setSure(false)}>
                Keep it
              </button>
            </div>
          ) : (
            <button className={styles.delete} onClick={() => setSure(true)}>
              <Trash2 size={16} aria-hidden /> Delete my data
            </button>
          )}
        </section>
      </div>
    </>
  );
}
