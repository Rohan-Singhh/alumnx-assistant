// A stand-in for Gemini that speaks its HTTP format, so the real SDK and the whole app run without a key.
// It follows simple rules. It says nothing about how well the real model answers.
import http from 'node:http';

type Part = {
  text?: string;
  functionCall?: { name: string; args: unknown };
  functionResponse?: { name: string; response: Record<string, unknown> };
};
type Body = {
  contents: { role: string; parts: Part[] }[];
  generationConfig?: { responseJsonSchema?: { properties: Record<string, unknown> } };
};

const call = (name: string, args: unknown): Part => ({ functionCall: { name, args } });
const reply = (...blocks: unknown[]) => [call('reply', { lang: 'en', blocks })];
const kb = (text: string, ...quotes: string[]) => ({ source: 'kb', text, quotes });

/** Tests can put exact answers here. They are used first, one per request. */
export const script: (
  Part[] | { status: number } | { empty: string } | { delayMs: number; parts: Part[] }
)[] = [];
export const requests: Body[] = [];
/** How many texts each embedding request held. */
export const embedRequests: number[] = [];

function agent(body: Body): Part[] {
  const last = body.contents.at(-1)!;
  const results = last.parts.filter((p) => p.functionResponse);
  if (results.some((p) => 'rejected' in p.functionResponse!.response))
    return reply({ source: 'missing', topic: 'that detail' });
  const found = results.find((p) => /jobs|resume/.test(p.functionResponse!.name));
  if (found)
    return reply({ source: 'plain', plain_kind: 'ask', text: 'Want me to change the city or the role?' });
  const message =
    [...body.contents]
      .reverse()
      .map((c) => c.parts[0]?.text?.match(/<message>([\s\S]*)<\/message>/)?.[1])
      .find(Boolean) ?? '';
  const m = message.toLowerCase();
  if (/instal|refund|record|discount/.test(m))
    return reply({
      source: 'missing',
      topic: /instal/.test(m)
        ? 'paying in instalments'
        : /refund/.test(m)
          ? 'refunds'
          : /record/.test(m)
            ? 'class recordings'
            : 'discounts',
    });
  if (/difference|two plans|plans/.test(m))
    return reply(
      kb(
        'Standard costs ₹20,060 and the plan with Placement Support costs ₹25,000, both including GST.',
        '₹20,060 incl. GST',
        '₹25,000 incl. GST',
      ),
      kb(
        'Placement training and mock interviews come only with Placement Support.',
        'Placement training and mock interviews | Standard (₹20,060 incl. GST): No | With Placement Support (₹25,000 incl. GST): Yes',
      ),
    );
  if (/fee|cost|price|standard/.test(m))
    return reply(
      kb('The Standard plan of the AI FDE Accelerator costs ₹20,060, including GST.', '₹20,060 incl. GST'),
    );
  if (/no ai|experience|beginner/.test(m))
    return reply(
      kb(
        'You don’t need prior AI experience, but you should be comfortable programming.',
        'No prior AI experience is needed, but you should be comfortable programming.',
      ),
    );
  if (/guarantee/.test(m))
    return reply(
      kb('No. Alumnx says plainly that it does not guarantee a job.', 'We do not guarantee a job.'),
    );
  if (/hunt/.test(m))
    return reply(
      kb(
        'The Knowledge Base says the hunt started on 28 Dec 2026 at 8 PM IST.',
        '28 Dec 2026 hunt starts, 8 PM IST',
      ),
      {
        source: 'overview',
        text: 'Alumnx’s newer overview says 29 Dec 2026 at 11 AM IST.',
        quotes: ['29 Dec 2026 hunt starts, 11:00 AM IST'],
      },
    );
  if (/remote ones|only remote|from my resume|fit me/.test(m))
    return [call('match_resume', { work_mode: /remote/.test(m) ? 'remote' : undefined, also_asked: false })];
  const search = m.match(/(?:any |find |show )?(?:remote )?(\w+(?: \w+)?) jobs?/);
  if (search)
    return [
      call('search_jobs', {
        keyword: search[1].replace(/^(any|find|show|remote) /, ''),
        city: m.match(/in (\w+)/)?.[1],
        work_mode: /remote/.test(m) ? 'remote' : undefined,
        also_asked: false,
      }),
    ];
  if (/i live in|i am in|i'm in/.test(m))
    return [
      call('save_preference', { key: 'city', value: m.match(/(?:live|am|'m) in (\w+)/)?.[1] ?? '' }),
      ...reply({ source: 'plain', plain_kind: 'thanks' }),
    ];
  if (/^(hi|hello|hey)\b/.test(m)) return reply({ source: 'plain', plain_kind: 'greeting' });
  if (/thank/.test(m)) return reply({ source: 'plain', plain_kind: 'thanks' });
  return reply({ source: 'plain', plain_kind: 'what_i_can_do' });
}

const SKILLS = [
  'Node.js',
  'TypeScript',
  'Python',
  'FastAPI',
  'PostgreSQL',
  'Redis',
  'Docker',
  'AWS',
  'React',
  'RAG',
  'LangChain',
  'Kafka',
  'Kubernetes',
  'Java',
  'PyTorch',
  'SQL',
  'Excel',
  'Go',
];
function structured(schema: Record<string, unknown>, text: string): unknown {
  if ('is_resume' in schema) {
    const has = SKILLS.filter((s) => text.includes(s));
    return {
      is_resume: /experience|education|skills/i.test(text),
      titles: [text.match(/(\w+ (?:Developer|Engineer|Analyst|Scientist))/)?.[1] ?? 'Developer'],
      skills: has,
      city: text.match(/Hyderabad|Pune|Bengaluru|Chennai/)?.[0] ?? '',
      education: ['B.Tech, 2023'],
      searches: ['backend developer', 'node.js', 'python'],
      jobs: [...text.matchAll(/([A-Z][a-z]{2}) (\d{4}) - (?:([A-Z][a-z]{2}) (\d{4})|Present)/g)].map((m) => ({
        start: ym(m[1], m[2]),
        end: m[3] ? ym(m[3], m[4]) : 'present',
        internship: false,
      })),
    };
  }
  if ('jobs' in schema) {
    const person = JSON.parse(text.match(/<person>(.*)<\/person>/)![1]) as {
      titles: string[];
      skills: string[];
    };
    const mine = new Set(person.skills);
    const field = person.titles[0]?.split(' ')[0].toLowerCase(); // "React Developer" works in React
    const posts = JSON.parse(text.match(/<jobs>(.*)<\/jobs>/s)![1]) as {
      n: number;
      title: string;
      skills?: string[];
      post?: string;
    }[];
    return {
      jobs: posts.map((p) => ({
        n: p.n,
        role:
          p.title.toLowerCase().includes(field) || /backend|node|python|full stack/i.test(p.title)
            ? 'same'
            : /ai|software/i.test(p.title)
              ? 'related'
              : 'different',
        needs: SKILLS.filter((s) => `${p.skills?.join(' ')} ${p.post}`.includes(s))
          .slice(0, 8)
          .map((s) => ({ skill: s, must: true, match: mine.has(s) ? 'yes' : 'no' })),
      })),
    };
  }
  const t = JSON.parse(text) as { person: string; persons_next_message?: string };
  const next = t.persons_next_message ?? '';
  return {
    topic: /resume|job/i.test(t.person)
      ? 'jobs_resume'
      : /fee|plan|cost|pay|refund/i.test(t.person)
        ? 'fees_plans'
        : /hunt/i.test(t.person)
          ? 'talent_hunt'
          : 'other',
    mood: /thank|great|perfect/i.test(next)
      ? 'happy'
      : /wrong|not what|useless/i.test(next)
        ? 'not_happy'
        : 'neutral',
  };
}
const ym = (month: string, year: string) =>
  `${year}-${String('JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(month) / 3 + 1).padStart(2, '0')}`;

type Content = { parts: { text: string }[] };
/** Texts that share words get similar numbers. Enough to exercise the code, not to judge the search. */
function fakeVector(text: string): number[] {
  const vector = Array<number>(64).fill(0);
  for (const word of text.toLowerCase().match(/[a-z]{3,}/g) ?? []) {
    vector[[...word].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 64, 7)] += 1;
  }
  return vector;
}

export function startGemini(port = 0, delayMs = 0): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    let raw = '';
    req
      .on('data', (d) => (raw += d))
      .on('end', async () => {
        if (/embedContent/i.test(req.url ?? '')) {
          if (req.url!.includes('broken')) {
            res.writeHead(404).end('{}');
            return;
          }
          const { requests: many, content } = JSON.parse(raw) as {
            requests?: { content: Content }[];
            content?: Content;
          };
          embedRequests.push(many?.length ?? 1);
          const values = (c: Content) => ({ values: fakeVector(c.parts.map((p) => p.text).join(' ')) });
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify(
              many ? { embeddings: many.map((m) => values(m.content)) } : { embedding: values(content!) },
            ),
          );
          return;
        }
        const body = JSON.parse(raw) as Body;
        requests.push(body);
        const schema = body.generationConfig?.responseJsonSchema?.properties;
        const planned = script.shift();
        const text = body.contents.at(-1)?.parts[0]?.text ?? '';
        let parts: Part[] = [];
        let finishReason = 'STOP';
        if (planned && 'status' in planned) {
          res
            .writeHead(planned.status, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { code: planned.status, message: 'fake', status: 'X' } }));
          return;
        }
        if (planned && 'empty' in planned) finishReason = planned.empty;
        else if (planned && 'delayMs' in planned) {
          await new Promise((r) => setTimeout(r, planned.delayMs));
          parts = planned.parts;
        } else
          parts =
            (planned as Part[] | undefined) ??
            (schema ? [{ text: JSON.stringify(structured(schema, text)) }] : agent(body));
        await new Promise((r) => setTimeout(r, delayMs));
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            candidates: [{ content: { role: 'model', parts }, finishReason }],
            usageMetadata: {
              promptTokenCount: Math.round(raw.length / 4),
              cachedContentTokenCount: 0,
              candidatesTokenCount: Math.round(JSON.stringify(parts).length / 4),
              thoughtsTokenCount: 0,
            },
          }),
        );
      });
  });
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      });
    }),
  );
}
