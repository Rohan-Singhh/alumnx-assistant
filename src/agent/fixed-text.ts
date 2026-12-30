// Words the model never writes. A refusal or a greeting has nothing to quote, so nothing could check it.

type PlainKind = 'greeting' | 'thanks' | 'what_i_can_do' | 'post_job' | 'off_topic';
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
  post_job: {
    en: ['I can’t post jobs, only find them. To post one, use “Post a Job” on alumnx.com/jobs.'],
    hi: ['मैं jobs सिर्फ़ ढूँढ सकता हूँ, post नहीं कर सकता। इसके लिए alumnx.com/jobs पर “Post a Job” देखिए।'],
    hinglish: [
      'Main jobs sirf dhoondh sakta hoon, post nahi kar sakta. Uske liye alumnx.com/jobs par “Post a Job” dekhiye.',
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
    (t) => `I looked for something on ${t}, but Alumnx’s document doesn’t mention it.`,
  ],
  hi: [(t) => `मेरे पास ${t} की जानकारी नहीं है, इसलिए मैं अंदाज़ा नहीं लगाऊँगा।`],
  hinglish: [(t) => `Mere paas ${t} ki jaankari nahi hai, isliye main guess nahi karunga.`],
};

/** For what failed the source check twice. No topic is named, because the topic isn't what was missing. */
const UNPROVEN: Record<Lang, { all: string; rest: string }> = {
  en: {
    all: 'I couldn’t find a line in Alumnx’s document that backs up an answer, so I won’t guess.',
    rest: 'I left out the rest, because I couldn’t back it up from Alumnx’s document.',
  },
  hi: {
    all: 'Alumnx के document में मुझे इसका पक्का जवाब नहीं मिला, इसलिए मैं अंदाज़ा नहीं लगाऊँगा।',
    rest: 'बाकी हिस्सा मैंने छोड़ दिया, क्योंकि Alumnx के document में वह नहीं मिला।',
  },
  hinglish: {
    all: 'Alumnx ke document mein iska pakka jawaab nahi mila, isliye main guess nahi karunga.',
    rest: 'Baaki maine chhod diya, kyunki Alumnx ke document mein woh nahi mila.',
  },
};
export const unprovenText = (lang: Lang, part: 'all' | 'rest') => UNPROVEN[lang][part];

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
