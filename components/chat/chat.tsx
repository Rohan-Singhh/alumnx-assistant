'use client';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { ArrowDown, ArrowLeft } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { Turn } from '@/src/contracts';
import { dayLabel } from '../api';
import { Logo } from '../logo';
import { ErrorBubble, MyBubble, ReplyBubble, stageText, Typing } from './bubbles';
import { ChatList } from './chat-list';
import styles from './chat.module.css';
import { Composer } from './composer';
import { Sheets, type SheetState } from './sheets';
import { useChat } from './use-chat';
import { useBackToClose, useChatInAddress } from './use-layers';
import { Welcome } from './welcome';

const RESUME_TYPES =
  '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function Chat() {
  const chat = useChat();
  const { turns, pending, busy } = chat;
  const [listOpen, setListOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const scroll = useThreadScroll(chat.newReplyId, pending?.clientMessageId, chat.loading);

  const closePanels = useCallback(() => {
    setSheet(null);
    setListOpen(false);
  }, []);
  const panelOpen = !!sheet || listOpen;
  useBackToClose(panelOpen, closePanels);
  useChatInAddress(chat.chatId, turns.length > 0 || !!pending, panelOpen);

  const pickFile = () => picker.current?.click();
  const sendFile = (file?: File) => {
    if (file) chat.send({ text: '', file });
  };
  const lastId = turns.at(-1)?.id;

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.shell}>
        <ChatList
          conversations={chat.conversations}
          openId={chat.chatId}
          visible={listOpen}
          onOpen={(id) => {
            setListOpen(false);
            void chat.open(id);
          }}
          onNew={() => {
            setListOpen(false);
            chat.startNew();
          }}
          onMemory={() => setSheet({ kind: 'memory' })}
        />
        <main
          className={styles.chat}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            sendFile(e.dataTransfer.files[0]);
          }}
        >
          <header className={styles.top}>
            <button
              className={`${styles.icon} ${styles.back}`}
              onClick={() => setListOpen(true)}
              aria-label="All chats, memory and dashboard"
            >
              <ArrowLeft size={22} />
            </button>
            <Logo />
            <div>
              <h1>Alumnx Assistant</h1>
              <p aria-live="polite">
                {busy ? stageText(pending!.stage) : 'Answers from Alumnx’s own document'}
              </p>
            </div>
          </header>

          <div
            className={styles.log}
            ref={scroll.box}
            onScroll={scroll.onScroll}
            role="log"
            aria-label="Conversation"
          >
            {!chat.loading && !turns.length && !pending && <Welcome onAsk={(text) => chat.send({ text })} />}
            {turns.map((turn, i) => (
              <Fragment key={turn.id}>
                {dayLabel(turn.createdAt) !== (i ? dayLabel(turns[i - 1].createdAt) : '') && (
                  <Day at={turn.createdAt} />
                )}
                <MyBubble text={turn.user.text} file={turn.user.file} at={turn.createdAt} sent />
                {turn.reply && (
                  <ReplyBubble
                    turn={turn}
                    reply={turn.reply}
                    animate={turn.id === chat.newReplyId}
                    isLast={turn.id === lastId && !busy}
                    onSource={(cite) => setSheet({ kind: 'source', cite })}
                    onInfo={() => setSheet({ kind: 'info', turnId: turn.id })}
                    onUpload={pickFile}
                    onSample={() => chat.send({ text: '', sample: true })}
                    onRate={(value) => void chat.rate(turn, value)}
                  />
                )}
                {turn.error && <ErrorBubble error={savedError(turn)} onRetry={() => chat.retry(turn)} />}
              </Fragment>
            ))}
            {pending && (
              <>
                {!turns.length && <Day at={pending.at} />}
                <MyBubble
                  text={pending.text}
                  file={pending.kind}
                  fileName={pending.file?.name}
                  at={pending.at}
                  sent={!pending.error}
                />
                {pending.error ? (
                  <ErrorBubble error={pending.error} onRetry={chat.retryPending} />
                ) : (
                  <Typing stage={pending.stage} slow={pending.slow} />
                )}
              </>
            )}
          </div>

          <AnimatePresence>
            {scroll.away && (
              <motion.button
                className={styles.jump}
                onClick={scroll.toEnd}
                aria-label="Go to the latest message"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
              >
                <ArrowDown size={20} />
              </motion.button>
            )}
          </AnimatePresence>
          {dragging && (
            <div className={styles.drop}>
              {busy ? 'One moment, I’m still answering' : 'Drop your resume to find jobs that fit'}
            </div>
          )}
          <input
            ref={picker}
            type="file"
            hidden
            accept={RESUME_TYPES}
            onChange={(e) => {
              sendFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Composer busy={busy} onText={(text) => chat.send({ text })} onPickFile={pickFile} />
        </main>
      </div>
      <Sheets
        sheet={sheet}
        onClose={() => setSheet(null)}
        onDeleted={() => {
          closePanels();
          chat.forgetEverything();
        }}
      />
    </MotionConfig>
  );
}

const Day = ({ at }: { at: string }) => (
  <p className={styles.day}>
    <span>{dayLabel(at)}</span>
  </p>
);

/** A resume that failed cannot be sent again from here, because the file was never stored. */
const savedError = (turn: Turn) =>
  turn.user.file
    ? {
        ...turn.error!,
        retryable: false,
        message: turn.error!.message ?? 'That didn’t finish. Please send your resume again.',
      }
    : turn.error!;

/** Follows the conversation down, but shows a long new reply from its start. */
function useThreadScroll(newReplyId: string | undefined, pendingId: string | undefined, loading: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const toEnd = useCallback(
    (behavior: ScrollBehavior = 'smooth') =>
      box.current?.scrollTo({ top: box.current.scrollHeight, behavior }),
    [],
  );

  useEffect(() => {
    if (!loading) toEnd('instant');
  }, [loading, toEnd]);
  useEffect(() => {
    if (pendingId) toEnd();
  }, [pendingId, toEnd]);
  useEffect(() => {
    const reply = newReplyId && document.getElementById(`reply-${newReplyId}`);
    if (!reply || !box.current) return;
    const isLong = reply.offsetHeight > box.current.clientHeight - 90;
    if (isLong)
      box.current.scrollTo({ top: reply.offsetTop - box.current.offsetTop - 12, behavior: 'smooth' });
    else toEnd();
  }, [newReplyId, toEnd]);

  const onScroll = () => {
    const el = box.current!;
    setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 240);
  };
  return { box, away, onScroll, toEnd: () => toEnd() };
}
