'use client';
import { motion } from 'motion/react';
import styles from './chat.module.css';

const STARTERS = [
  'What’s the difference between the two plans?',
  'Can I join with no AI experience?',
  'Do you guarantee a job?',
  'Can I pay in instalments?',
  'Find jobs from my resume',
];
const list = { shown: { transition: { staggerChildren: 0.05 } } };
const item = {
  hidden: { opacity: 0, y: 12 },
  shown: { opacity: 1, y: 0, transition: { type: 'spring' as const, stiffness: 420, damping: 34 } },
};

export function Welcome({ onAsk }: { onAsk: (text: string) => void }) {
  return (
    <motion.section className={styles.welcome} initial="hidden" animate="shown" variants={list}>
      <motion.div variants={item} className={`${styles.bubble} ${styles.them}`}>
        <p className={styles.words}>
          Hi! Ask me about Alumnx programs, or send your resume and I’ll look for jobs that fit.
        </p>
        <p className={styles.words}>
          When I answer from <mark>Alumnx’s own words</mark>, you can tap to see them. If they haven’t told
          me, I’ll say so.
        </p>
      </motion.div>
      <div className={styles.starters}>
        {STARTERS.map((text) => (
          <motion.button variants={item} key={text} onClick={() => onAsk(text)}>
            {text}
          </motion.button>
        ))}
      </div>
      <motion.p variants={item} className={styles.fine}>
        Chats and your profile are saved. Resume files are not. The Alumnx team can read chats. Delete
        everything any time under “What I remember”.
      </motion.p>
    </motion.section>
  );
}
