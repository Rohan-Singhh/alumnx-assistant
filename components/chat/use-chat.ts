'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationSummary, Mood, Stage, Turn } from '@/src/contracts';
import { getJson, newId, sendMessage, type Outgoing, type SendError } from '../api';

/** A message on its way. It shows at once, and stays if it fails, so it can be sent again. */
export type Pending = Outgoing & { at: string; stage: Stage; slow: boolean; error?: SendError };
type Content = Pick<Outgoing, 'text' | 'file' | 'sample'>;

const SLOW_AFTER_MS = 3500; // before this, "typing…" is enough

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

  const deliver = useCallback(
    async (message: Outgoing) => {
      const update = (change: Partial<Pending>) =>
        setPending((p) => (p?.clientMessageId === message.clientMessageId ? { ...p, ...change } : p));
      setPending({ ...message, at: new Date().toISOString(), stage: 'thinking', slow: false });
      const slow = setTimeout(() => update({ slow: true }), SLOW_AFTER_MS);
      const result = await sendMessage(message, (stage) => update({ stage }));
      clearTimeout(slow);

      if ('error' in result && result.error.code === 'reload') return location.reload();
      void refreshList();
      if (openId.current !== message.conversationId) return; // they moved on; the reply is saved
      if ('error' in result) return update({ error: result.error });
      setPending(undefined);
      setTurns((list) => [...list.filter((t) => t.clientMessageId !== message.clientMessageId), result.turn]);
      setNewReplyId(result.turn.id);
    },
    [refreshList],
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
      // Sending the same message ID again joins the answer already being written.
      if (unfinished) {
        void deliver({
          conversationId: id,
          clientMessageId: unfinished.clientMessageId,
          text: unfinished.user.text,
        });
      }
    },
    [show, deliver],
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
