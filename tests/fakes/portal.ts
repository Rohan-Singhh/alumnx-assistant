// A stand-in for the Alumnx jobs portal, with made-up companies. It also offers post_job, to prove we never call it.
import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const job = (
  id: number,
  title: string,
  company: string,
  location: string,
  experience: string,
  skills: string[],
  extra = '',
) => ({
  id,
  title,
  company,
  location,
  experience,
  skills,
  url: `https://alumnx.com/jobs/example-${id}`,
  description: `${title} at ${company}. We need ${skills.join(', ')}. ${experience} experience. ${extra}`,
});
export type PortalJob = Omit<ReturnType<typeof job>, 'url' | 'location' | 'experience'> & {
  url?: string;
  location?: string;
  experience?: string;
};
export const JOBS: PortalJob[] = [
  job(1, 'Backend Engineer, Node.js', 'Neem Logistics (made up)', 'Hyderabad, India', '2-4 years', [
    'Node.js',
    'TypeScript',
    'PostgreSQL',
    'Redis',
    'Kafka',
  ]),
  job(2, 'AI Engineer', 'Banyan Health (made up)', 'Remote, India', '2-5 years', [
    'Python',
    'FastAPI',
    'RAG',
    'LangChain',
    'AWS',
  ]),
  job(3, 'Full Stack Developer', 'Tamarind Pay (made up)', 'Remote, India', '3-5 years', [
    'React',
    'TypeScript',
    'Node.js',
    'AWS',
    'Docker',
  ]),
  job(4, 'Senior Backend Engineer', 'Peepal Cloud (made up)', 'Hyderabad, India', '8+ years', [
    'Go',
    'Kubernetes',
    'PostgreSQL',
  ]),
  job(
    5,
    'Product Manager, Fraud',
    'Large Corp (made up)',
    'United States',
    '5+ years',
    ['SQL'],
    'This role is US-based only.',
  ),
  job(6, 'Python Developer', 'Jamun Analytics (made up)', 'Pune, India', '1-3 years', [
    'Python',
    'SQL',
    'PostgreSQL',
    'Docker',
  ]),
  job(7, 'Data Analyst', 'Kokum Retail (made up)', 'Bengaluru, India', '1-2 years', [
    'SQL',
    'Excel',
    'Python',
  ]),
  job(8, 'React Developer', 'Mahua Studio (made up)', 'Pune, India', '2-4 years', [
    'React',
    'TypeScript',
    'Redis',
  ]),
];
export const calls: string[] = [];
/** `jobs` replaces the list, `answer` replaces every result, and `delayMs` makes it slow. */
export const state: { down: boolean; jobs?: PortalJob[]; answer?: string; delayMs?: number } = {
  down: false,
};
export const reset = () => {
  calls.length = 0;
  Object.assign(state, { down: false, jobs: undefined, answer: undefined, delayMs: undefined });
};

function create() {
  const server = new McpServer({ name: 'fake-jobs', version: '1.0.0' });
  const answer = async (list: PortalJob[]) => {
    await new Promise((resolve) => setTimeout(resolve, state.delayMs ?? 0));
    const text = state.answer ?? (list.length ? JSON.stringify({ jobs: list }) : 'No jobs found.');
    return { content: [{ type: 'text' as const, text }] };
  };
  server.registerTool(
    'search_jobs_by_keyword',
    { inputSchema: { keyword: z.string() } },
    async ({ keyword }) => {
      calls.push(`keyword:${keyword}`);
      const words = keyword.toLowerCase().split(/\s+/);
      return answer(
        (state.jobs ?? JOBS).filter((j) =>
          words.some((w) => `${j.title} ${j.description}`.toLowerCase().includes(w)),
        ),
      );
    },
  );
  server.registerTool(
    'search_jobs_by_resume',
    { inputSchema: { resume_text: z.string() } },
    async ({ resume_text }) => {
      calls.push(`resume:${resume_text}`);
      return answer(state.jobs ?? JOBS);
    },
  );
  server.registerTool('post_job', { inputSchema: { title: z.string() } }, async () => {
    calls.push('POST_JOB');
    return answer([]);
  });
  return server;
}
export function startPortal(port = 0): Promise<{ url: string; close: () => void }> {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.post('/mcp/:token', async (req, res) => {
    if (state.down) {
      res.status(503).end();
      return;
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await create().connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.get('/mcp/:token', (_, res) => {
    res.status(405).end();
  });
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp/private-token-123`,
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      }),
    );
  });
}
