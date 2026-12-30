'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationSummary, FileKind, Mood, Stage, Turn } from '@/src/contracts';
import { getJson, kindOf, newId, sendMessage, type Outgoing, type SendError } from '../api';

/** A message on its way. It shows at once, and stays if it fails, so it can be sent again. */
type Pending = Outgoing & {
  at: string;
  kind?: FileKind;
  stage: Stage;
  slow: boolean;
  error?: SendError;
};
type Content = Pick<Outgoing, 'text' | 'file' | 'sample'>;

const SLOW_AFTER_MS = 3500; // before this, "typing…" is enough
const CHECK_EVERY_MS = 1500;

/** The open conversation, the list of past ones, and everything a person can do with them. */
export function useChat() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [chatId, setChatId] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<Pending>();
  const [newReplyId, setNewReplyId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const openId = useRef(''); // the chat on screen right now, for replies that arrive after a switch

  const show = useCallback((id: string) => {
    openId.current = id;
    setChatId(id);
    setTurns([]);
    setPending(undefined);
    setNewReplyId(undefined);
  }, []);

  const refreshList = useCallback(
    () => getJson<ConversationSummary[]>('/api/conversations').then(setConversations, () => {}),
    [],
  );

  /** Two waits can end with the same reply, so it takes the place of any earlier copy. */
  const showReply = useCallback((turn: Turn) => {
    setPending(undefined);
    setTurns((list) => [...list.filter((t) => t.clientMessageId !== turn.clientMessageId), turn]);
    setNewReplyId(turn.id);
  }, []);

  const deliver = useCallback(
    async (message: Outgoing) => {
      const update = (change: Partial<Pending>) =>
        setPending((p) => (p?.clientMessageId === message.clientMessageId ? { ...p, ...change } : p));
      setPending({
        ...message,
        kind: kindOf(message),
        at: new Date().toISOString(),
        stage: 'thinking',
        slow: false,
      });
      const slow = setTimeout(() => update({ slow: true }), SLOW_AFTER_MS);
      const result = await sendMessage(message, (stage) => update({ stage }));
      clearTimeout(slow);

      if ('error' in result && result.error.code === 'reload') return location.reload();
      void refreshList();
      if (openId.current !== message.conversationId) return; // they moved on; the reply is saved
      if ('error' in result) return update({ error: result.error });
      showReply(result.turn);
    },
    [refreshList, showReply],
  );

  /** For a reply that was still being written when the page was reloaded or the chat was opened again. */
  const waitFor = useCallback(
    async (turn: Turn, conversationId: string) => {
      const { id, clientMessageId, user, createdAt } = turn;
      setPending({
        conversationId,
        clientMessageId,
        text: user.text,
        kind: user.file,
        at: createdAt,
        stage: 'thinking',
        slow: true,
      });
      let latest = turn;
      while (latest.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
        if (openId.current !== conversationId) return;
        latest = await getJson<Turn>(`/api/turns/${id}`).catch(() => latest);
      }
      if (openId.current !== conversationId) return;
      showReply(latest);
    },
    [showReply],
  );

  const open = useCallback(
    async (id: string) => {
      show(id);
      setLoading(true);
      const chat = await getJson<{ turns: Turn[] }>(`/api/conversations/${id}`).catch(() => null);
      if (openId.current !== id) return;
      setLoading(false);
      const saved = chat?.turns ?? [];
      const unfinished = saved.find((t) => t.status === 'running');
      setTurns(saved.filter((t) => t !== unfinished));
      if (unfinished) void waitFor(unfinished, id);
    },
    [show, waitFor],
  );

  const startNew = useCallback(() => {
    show(newId());
    setLoading(false);
  }, [show]);

  useEffect(() => {
    void refreshList();
    const id = location.hash.slice(1);
    if (/^[0-9a-f-]{36}$/.test(id)) void open(id);
    else startNew();
  }, [open, startNew, refreshList]);

  const busy = !!pending && !pending.error;

  function send(content: Content) {
    const text = content.text.trim();
    if (busy || loading || (!text && !content.file && !content.sample)) return false;
    if (pending) setTurns((list) => [...list, asFailedTurn(pending)]); // a failed message stays in view
    void deliver({ conversationId: chatId, clientMessageId: newId(), ...content, text });
    return true;
  }

  function retry(turn: Turn) {
    setTurns((list) => list.filter((t) => t.id !== turn.id));
    void deliver({ conversationId: chatId, clientMessageId: turn.clientMessageId, text: turn.user.text });
  }

  async function rate(turn: Turn, value: Mood | null) {
    const set = (rating?: Mood) =>
      setTurns((list) => list.map((t) => (t.id === turn.id ? { ...t, rating } : t)));
    set(value ?? undefined);
    const saved = await fetch(`/api/turns/${turn.id}/rating`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value }),
    }).then(
      (r) => r.ok,
      () => false,
    );
    if (!saved) set(turn.rating);
  }

  function forgetEverything() {
    setConversations([]);
    startNew();
  }

  return {
    conversations,
    chatId,
    turns,
    pending,
    newReplyId,
    loading,
    busy,
    open,
    startNew,
    send,
    retry,
    rate,
    forgetEverything,
    retryPending: () => pending && void deliver(pending),
  };
}

const asFailedTurn = (p: Pending): Turn => ({
  id: p.clientMessageId,
  clientMessageId: p.clientMessageId,
  status: 'failed',
  createdAt: p.at,
  user: { text: p.text, file: p.kind },
  costNano: 0,
  error: p.error,
});
