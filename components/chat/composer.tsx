'use client';
import { Paperclip, SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './chat.module.css';

type Props = { busy: boolean; onText: (text: string) => boolean; onPickFile: () => void };

export function Composer({ busy, onText, onPickFile }: Props) {
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  const submit = () => {
    if (onText(draft)) setDraft('');
  };
  return (
    <form
      className={styles.compose}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <button
        type="button"
        className={styles.icon}
        onClick={onPickFile}
        disabled={busy}
        aria-label="Attach a resume, PDF or Word"
      >
        <Paperclip size={22} />
      </button>
      <textarea
        ref={input}
        rows={1}
        value={draft}
        maxLength={2000}
        placeholder="Message"
        aria-label="Message"
        enterKeyHint="send"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          submit();
        }}
      />
      <button className={styles.send} disabled={busy || !draft.trim()} aria-label="Send">
        <SendHorizontal size={20} />
      </button>
    </form>
  );
}
