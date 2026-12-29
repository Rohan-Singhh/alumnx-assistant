'use client';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { ArrowDown, ArrowLeft, BarChart3, MessageSquarePlus, Paperclip, SendHorizontal, UserRoundCheck } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationSummary, Mood, Stage, Turn } from '@/src/contracts';
import { clock, dayLabel, getJson, kindOf, newId, sendMessage, type Outgoing, type SendError } from '../api';
import { Logo } from '../logo';
import { ErrorBubble, MyBubble, ReplyBubble, stageText, Typing } from './bubbles';
import styles from './chat.module.css';
import { Sheets, type SheetState } from './sheets';

const STARTERS = ['What’s the difference between the two plans?', 'Can I join with no AI experience?', 'Do you guarantee a job?', 'Can I pay in instalments?', 'Find jobs from my resume'];

/** A message on its way: shown at once, and kept if it fails so it can be sent again. */
type Pending = Outgoing & { at: string; stage: Stage; slow: boolean; error?: SendError };

export function Chat() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [chatId, setChatId] = useState<string>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<Pending>();
  const [fresh, setFresh] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [listOpen, setListOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [draft, setDraft] = useState('');
  const [away, setAway] = useState(false);
  const [dragging, setDragging] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const current = useRef<string>(undefined);
  current.current = chatId;

  const refreshList = useCallback(() => getJson<ConversationSummary[]>('/api/conversations').then(setConversations, () => {}), []);
  const toEnd = useCallback((smooth = true) => requestAnimationFrame(() => log.current?.scrollTo({ top: log.current.scrollHeight, behavior: smooth ? 'smooth' : 'instant' })), []);

  /** Shows a new reply from its start. A long list of jobs would otherwise open on the weakest one. */
  const showReply = (id: string) => {
    const el = document.getElementById(`reply-${id}`);
    const box = log.current;
    if (!el || !box) return;
    if (el.offsetHeight > box.clientHeight - 90) box.scrollTo({ top: el.offsetTop - box.offsetTop - 12, behavior: 'smooth' });
    else toEnd();
  };

  const open = useCallback(async (id: string) => {
    setChatId(id); setPending(undefined); setListOpen(false); setLoading(true);
    const chat = await getJson<{ turns: Turn[] }>(`/api/conversations/${id}`).catch(() => null);
    if (current.current !== id) return;
    setLoading(false);
    setTurns(chat?.turns ?? []);
    setFresh(undefined);
    setTimeout(() => toEnd(false), 0); // after the messages are on the page
    const running = chat?.turns.at(-1);
    if (running?.status === 'running') void follow({ conversationId: id, clientMessageId: running.clientMessageId, text: running.user.text });
  }, []);

  // Come back to the chat in the address, or start a new one.
  useEffect(() => {
    void refreshList();
    const id = location.hash.slice(1);
    if (/^[0-9a-f-]{36}$/.test(id)) void open(id); else { setChatId(newId()); setLoading(false); }
  }, [open, refreshList]);

  // The phone's back button closes a sheet or the list before it leaves the page.
  const layered = !!sheet || listOpen;
  useEffect(() => {
    if (!layered) return;
    history.pushState({ layer: true }, '');
    const back = () => { setSheet(null); setListOpen(false); };
    addEventListener('popstate', back);
    return () => { removeEventListener('popstate', back); if (history.state?.layer) history.back(); };
  }, [layered]);

  // Keep the open chat in the address, so a reload comes back to it. Closing a layer goes back a step first.
  useEffect(() => {
    if (layered || !chatId) return;
    const t = setTimeout(() => history.replaceState(history.state, '', turns.length || pending ? `#${chatId}` : location.pathname), 120);
    return () => clearTimeout(t);
  }, [layered, chatId, turns.length, pending]);

  function newChat() {
    setChatId(newId()); setTurns([]); setPending(undefined); setListOpen(false); setLoading(false);
    if (matchMedia('(min-width: 900px)').matches) input.current?.focus();
  }

  async function follow(message: Outgoing) {
    const started: Pending = { ...message, at: new Date().toISOString(), stage: 'thinking', slow: false };
    setPending(started);
    toEnd();
    const mine = (p?: Pending) => p?.clientMessageId === message.clientMessageId;
    const slow = setTimeout(() => setPending((p) => (mine(p) ? { ...p!, slow: true } : p)), 3500);
    const result = await sendMessage(message, ({ stage }) => setPending((p) => (mine(p) ? { ...p!, stage } : p)));
    clearTimeout(slow);
    if ('error' in result && result.error.code === 'reload') { location.reload(); return; }
    void refreshList();
    if (current.current !== message.conversationId) return; // They moved to another chat. The reply is saved.
    if ('error' in result) { setPending((p) => (mine(p) ? { ...p!, error: result.error } : p)); toEnd(); return; }
    setPending((p) => (mine(p) ? undefined : p));
    setTurns((list) => [...list.filter((t) => t.id !== result.turn.id && t.clientMessageId !== result.turn.clientMessageId), result.turn]);
    setFresh(result.turn.id);
    setTimeout(() => showReply(result.turn.id), 60);
  }
  const busy = !!pending && !pending.error;
  function send(content: Pick<Outgoing, 'text' | 'file' | 'sample'>) {
    if (busy || !chatId) return;
    if (!content.text.trim() && !content.file && !content.sample) return;
    void follow({ conversationId: chatId, clientMessageId: newId(), ...content, text: content.text.trim() });
  }
  function submit() { if (!draft.trim() || busy) return; send({ text: draft }); setDraft(''); }
  function pick(file?: File) { if (file) send({ text: draft, file }); setDraft(''); if (picker.current) picker.current.value = ''; }
  function rate(turn: Turn, value: Mood | null) {
    const set = (rating?: Mood) => setTurns((list) => list.map((t) => (t.id === turn.id ? { ...t, rating } : t)));
    set(value ?? undefined);
    fetch(`/api/turns/${turn.id}/rating`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value }) })
      .then((r) => { if (!r.ok) set(turn.rating); }, () => set(turn.rating));
  }
  useEffect(() => { const el = input.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 140)}px`; } }, [draft]);

  const empty = !loading && !turns.length && !pending;
  const status = busy ? stageText(pending.stage) : 'Answers from Alumnx’s own document';
  const lastId = turns.at(-1)?.id;
  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.shell}>
        <nav className={`${styles.list} ${listOpen ? styles.listOpen : ''}`} aria-label="Chats">
          <header><h2>Chats</h2><button className={styles.icon} onClick={newChat} aria-label="New chat"><MessageSquarePlus size={22} /></button></header>
          <ul>
            {conversations.map((c) => (
              <li key={c.id}><button className={c.id === chatId ? styles.on : ''} aria-current={c.id === chatId} onClick={() => void open(c.id)}>
                <b>{c.title}</b><time>{dayLabel(c.at) === 'Today' ? clock(c.at) : dayLabel(c.at)}</time><span>{c.preview}</span></button></li>
            ))}
            {!conversations.length && <li className={styles.none}>Your chats will show up here, and will still be here when you come back.</li>}
          </ul>
          <footer>
            <button onClick={() => setSheet({ kind: 'memory' })}><UserRoundCheck size={19} aria-hidden /> What I remember</button>
            <Link href="/dashboard"><BarChart3 size={19} aria-hidden /> Dashboard</Link>
          </footer>
        </nav>

        <main className={styles.chat} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
          onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files[0]); }}>
          <header className={styles.top}>
            <button className={`${styles.icon} ${styles.back}`} onClick={() => setListOpen(true)} aria-label="All chats, memory and dashboard"><ArrowLeft size={22} /></button>
            <Logo />
            <div><h1>Alumnx Assistant</h1><p aria-live="polite">{status}</p></div>
          </header>

          <div className={styles.log} ref={log} role="log" aria-label="Conversation" onScroll={(e) => { const el = e.currentTarget; setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 240); }}>
            {empty && <Welcome onAsk={(text) => send({ text })} />}
            {turns.map((t, i) => (
              <Fragment key={t.id}>
                {(i === 0 || dayLabel(turns[i - 1].createdAt) !== dayLabel(t.createdAt)) && <p className={styles.day}><span>{dayLabel(t.createdAt)}</span></p>}
                {t.clientMessageId !== pending?.clientMessageId && <MyBubble text={t.user.text} file={t.user.file} at={t.createdAt} sent />}
                {t.reply && <ReplyBubble turn={t} reply={t.reply} animate={t.id === fresh} isLast={t.id === lastId && !busy} onSource={(cite) => setSheet({ kind: 'source', cite })} onInfo={() => setSheet({ kind: 'info', turnId: t.id })}
                  onUpload={() => picker.current?.click()} onSample={() => send({ text: '', sample: true })} onRate={(v) => rate(t, v)} />}
                {t.error && t.clientMessageId !== pending?.clientMessageId && <ErrorBubble error={t.user.file ? { ...t.error, retryable: false, message: 'That didn’t finish. Please send your resume again.' } : t.error}
                  onRetry={() => { setTurns((l) => l.filter((x) => x.id !== t.id)); void follow({ conversationId: chatId!, clientMessageId: t.clientMessageId, text: t.user.text }); }} />}
              </Fragment>
            ))}
            {pending && (
              <>
                {!turns.length && <p className={styles.day}><span>Today</span></p>}
                <MyBubble text={pending.text} file={kindOf(pending)} fileName={pending.file?.name} at={pending.at} sent={!pending.error} />
                <AnimatePresence>{busy && <Typing stage={pending.stage} slow={pending.slow} />}</AnimatePresence>
                {pending.error && <ErrorBubble error={pending.error} onRetry={() => void follow(pending)} />}
              </>
            )}
          </div>
          <AnimatePresence>{away && <motion.button className={styles.jump} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} onClick={() => toEnd()} aria-label="Go to the latest message"><ArrowDown size={20} /></motion.button>}</AnimatePresence>
          {dragging && <div className={styles.drop}>Drop your resume to find jobs that fit</div>}

          <form className={styles.compose} onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <input ref={picker} type="file" hidden accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => pick(e.target.files?.[0])} />
            <button type="button" className={styles.icon} onClick={() => picker.current?.click()} disabled={busy} aria-label="Attach a resume, PDF or Word"><Paperclip size={22} /></button>
            <textarea ref={input} rows={1} value={draft} maxLength={2000} placeholder="Message" aria-label="Message" enterKeyHint="send" onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
            <button className={styles.send} disabled={busy || !draft.trim()} aria-label="Send"><SendHorizontal size={20} /></button>
          </form>
        </main>
      </div>
      <Sheets sheet={sheet} onClose={() => setSheet(null)} onDeleted={() => { setSheet(null); setConversations([]); newChat(); }} />
    </MotionConfig>
  );
}

function Welcome({ onAsk }: { onAsk: (text: string) => void }) {
  return (
    <motion.section className={styles.welcome} initial="hidden" animate="shown" variants={{ shown: { transition: { staggerChildren: 0.05 } } }}>
      <motion.div variants={rise} className={`${styles.bubble} ${styles.them}`}>
        <p className={styles.words}>Hi! Ask me about Alumnx programs, or send your resume and I’ll look for jobs that fit.</p>
        <p className={styles.words}>When I answer from <mark>Alumnx’s own words</mark>, you can tap to see them. If they haven’t told me, I’ll say so.</p>
      </motion.div>
      <div className={styles.starters}>{STARTERS.map((s) => <motion.button variants={rise} key={s} onClick={() => onAsk(s)}>{s}</motion.button>)}</div>
      <motion.p variants={rise} className={styles.fine}>Chats and your profile are saved. Resume files are not. The Alumnx team can read chats. Delete everything any time under “What I remember”.</motion.p>
    </motion.section>
  );
}
const rise = { hidden: { opacity: 0, y: 12 }, shown: { opacity: 1, y: 0, transition: { type: 'spring' as const, stiffness: 420, damping: 34 } } };
