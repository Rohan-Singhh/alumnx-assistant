'use client';
import type { ErrorCode, FileKind, Stage, StreamEvent, Turn } from '@/src/contracts';

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export type Outgoing = {
  conversationId: string;
  clientMessageId: string;
  text: string;
  file?: File;
  sample?: boolean;
};
export const kindOf = (o: Outgoing): FileKind | undefined =>
  o.sample ? 'sample' : o.file ? (/\.pdf$/i.test(o.file.name) ? 'pdf' : 'word') : undefined;

export type SendError = { code: ErrorCode; retryable: boolean; message?: string };
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  model_down: 'I couldn’t get an answer just now. Your message is saved.',
  deadline: 'That took too long. Your message is saved.',
  budget:
    'I’ve reached today’s limit for new answers. Your chats and the dashboard still work. Please come back tomorrow.',
  internal: 'Something went wrong on my side. Your message is saved.',
};
export const errorText = (e: SendError) => e.message ?? MESSAGES[e.code] ?? MESSAGES.internal!;

/** Sends a message and follows the stream until the reply is in. Never throws. */
export async function sendMessage(
  o: Outgoing,
  onStage: (stage: Stage) => void,
): Promise<{ turn: Turn } | { error: SendError }> {
  const body = new FormData();
  body.set('conversationId', o.conversationId);
  body.set('clientMessageId', o.clientMessageId);
  body.set('text', o.text);
  if (o.file) body.set('file', o.file);
  if (o.sample) body.set('sample', 'true');
  let response: Response;
  try {
    response = await fetch('/api/messages', { method: 'POST', body });
  } catch {
    return {
      error: {
        code: 'internal',
        retryable: true,
        message: 'You seem to be offline. Try again when you’re back.',
      },
    };
  }
  if (response.status === 401) return { error: { code: 'reload', retryable: false } };
  if (response.status === 413)
    return {
      error: {
        code: 'bad_file',
        retryable: false,
        message: 'That file is over 4 MB. Please send a smaller one.',
      },
    };
  if (!response.ok || !response.body) {
    const e = await response.json().catch(() => null);
    return {
      error: { code: e?.code ?? 'internal', retryable: e?.code === 'busy' || !e, message: e?.message },
    };
  }
  try {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      buffer += value ?? '';
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line) as StreamEvent;
        if (event.type === 'stage') onStage(event.stage);
        else if (event.type === 'turn')
          return event.turn.error ? { error: event.turn.error } : { turn: event.turn };
        else return { error: event };
      }
      if (done) break;
    }
  } catch {
    /* the connection dropped; the reply may still be saved, and a retry picks it up */
  }
  return {
    error: {
      code: 'internal',
      retryable: true,
      message: 'The connection dropped. Tap to pick up where we left off.',
    },
  };
}

export const dollars = (nano: number) => {
  const usd = nano / 1e9;
  return usd === 0
    ? '$0'
    : usd < 0.01
      ? `$${usd.toFixed(4)}`
      : usd < 1
        ? `$${usd.toFixed(3)}`
        : `$${usd.toFixed(2)}`;
};
export const compact = (n: number) =>
  n < 10_000
    ? n.toLocaleString('en-IN')
    : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export function dayLabel(iso: string): string {
  const days = Math.round(
    (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  return days === 0
    ? 'Today'
    : days === 1
      ? 'Yesterday'
      : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });
}
export const newId = () => crypto.randomUUID();
