// Words the model never writes. A refusal or a greeting has nothing to quote, so nothing could check it.
import { ABSENT } from './check';
import { facts } from './check/text';

type PlainKind = 'greeting' | 'thanks' | 'what_i_can_do' | 'off_topic';
export type Lang = 'en' | 'hi' | 'hinglish';

const TEXT: Record<PlainKind, Record<Lang, string[]>> = {
  greeting: {
    en: [
      'Hi! Ask me about Alumnx programs, fees and dates, or send your resume and I’ll look for jobs that fit.',
      'Hello! I can answer questions about Alumnx, or find jobs from your resume. What do you need?',
      'Hey! What would you like to know about Alumnx? You can also send me your resume.',
    ],
    hi: ['नमस्ते! Alumnx के programs, fees या dates के बारे में पूछिए, या अपना resume भेजिए।'],
    hinglish: ['Hi! Alumnx ke programs, fees ya dates ke baare mein poochiye, ya apna resume bhejiye.'],
  },
  thanks: {
    en: [
      'You’re welcome! Ask me anything else about Alumnx.',
      'Happy to help. Anything else?',
      'Glad that helped!',
    ],
    hi: ['आपका स्वागत है! और कुछ पूछना हो तो बताइए।'],
    hinglish: ['Aapka swagat hai! Aur kuch poochna ho toh bataiye.'],
  },
  what_i_can_do: {
    en: [
      'I can answer questions about Alumnx programs, fees, dates, its founder and AI careers, and show you where each answer comes from. I can also read your resume and find jobs that fit on the Alumnx portal.',
    ],
    hi: ['मैं Alumnx के programs, fees और dates के सवालों के जवाब देता हूँ, और आपके resume से jobs ढूँढ सकता हूँ।'],
    hinglish: [
      'Main Alumnx ke programs, fees aur dates ke sawaalon ke jawaab deta hoon, aur aapke resume se jobs dhoondh sakta hoon.',
    ],
  },
  off_topic: {
    en: [
      'That one is outside what I can help with. I know about Alumnx programs, AI careers and the Alumnx jobs portal.',
      'I can’t help with that, but I can answer questions about Alumnx or find you jobs.',
    ],
    hi: ['इसमें मैं मदद नहीं कर सकता। मैं Alumnx और उसके jobs portal के बारे में बता सकता हूँ।'],
    hinglish: [
      'Ismein main madad nahi kar sakta. Main Alumnx aur uske jobs portal ke baare mein bata sakta hoon.',
    ],
  },
};
const MISSING: Record<Lang, ((topic: string) => string)[]> = {
  en: [
    (t) => `I don’t have anything on ${t}, so I won’t guess.`,
    (t) => `The Alumnx document I answer from doesn’t cover ${t}.`,
    (t) => `I looked, but ${t} isn’t in what Alumnx has given me.`,
  ],
  hi: [(t) => `मेरे पास ${t} की जानकारी नहीं है, इसलिए मैं अंदाज़ा नहीं लगाऊँगा।`],
  hinglish: [(t) => `Mere paas ${t} ki jaankari nahi hai, isliye main guess nahi karunga.`],
};

/** Varies the wording from message to message, but always the same way for the same message. */
const pick = <T>(options: T[], seed: string) =>
  options[[...seed].reduce((n, c) => n + c.charCodeAt(0), 0) % options.length];

export const plainText = (kind: PlainKind, lang: Lang, seed: string) => pick(TEXT[kind][lang], seed);
export const missingText = (topic: string, lang: Lang, seed: string) => pick(MISSING[lang], seed)(topic);

/** The model names the missing topic in a few words. Anything longer could smuggle in a claim. */
export function safeTopic(topic: string): string {
  const cleaned = topic
    .replace(/[^\p{L}\p{M}\s'’-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 7)
    .join(' ');
  return cleaned && !/\b(is|are|can|will|yes|available|free|always|guaranteed)\b/i.test(cleaned)
    ? cleaned
    : 'that';
}

/** A question back to the person. It may not carry facts. */
export const isSafeQuestion = (text: string) =>
  text.trim().endsWith('?') &&
  text.length <= 220 &&
  (text.match(/[.!]\s/g) ?? []).length <= 1 &&
  !facts(text).length &&
  !ABSENT.test(text);
