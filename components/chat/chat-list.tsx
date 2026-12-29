'use client';
import { BarChart3, MessageSquarePlus, UserRoundCheck } from 'lucide-react';
import Link from 'next/link';
import type { ConversationSummary } from '@/src/contracts';
import { clock, dayLabel } from '../api';
import styles from './chat.module.css';

type Props = {
  conversations: ConversationSummary[];
  openId: string;
  visible: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
  onMemory: () => void;
};

/** Beside the chat on a desktop. On a phone it sits one step back, like WhatsApp's own list. */
export function ChatList({ conversations, openId, visible, onOpen, onNew, onMemory }: Props) {
  return (
    <nav className={`${styles.list} ${visible ? styles.listOpen : ''}`} aria-label="Chats">
      <header>
        <h2>Chats</h2>
        <button className={styles.icon} onClick={onNew} aria-label="New chat">
          <MessageSquarePlus size={22} />
        </button>
      </header>
      <ul>
        {conversations.map((c) => (
          <li key={c.id}>
            <button
              className={c.id === openId ? styles.on : ''}
              aria-current={c.id === openId}
              onClick={() => onOpen(c.id)}
            >
              <b>{c.title}</b>
              <time>{dayLabel(c.at) === 'Today' ? clock(c.at) : dayLabel(c.at)}</time>
              <span>{c.preview}</span>
            </button>
          </li>
        ))}
        {!conversations.length && (
          <li className={styles.none}>
            Your chats will show up here, and will still be here when you come back.
          </li>
        )}
      </ul>
      <footer>
        <button onClick={onMemory}>
          <UserRoundCheck size={19} aria-hidden /> What I remember
        </button>
        <Link href="/dashboard" replace={visible}>
          <BarChart3 size={19} aria-hidden /> Dashboard
        </Link>
      </footer>
    </nav>
  );
}
