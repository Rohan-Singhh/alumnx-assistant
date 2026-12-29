// The only door to the Alumnx jobs portal. It can search, and nothing else.
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from '../platform/config';
import { db } from '../platform/db';
import { errorTag, log } from '../platform/log';
import { readJobs, type ToolResult } from './adapter';
import type { Job } from './types';

const SEARCH_TOOLS = ['search_jobs_by_keyword', 'search_jobs_by_resume'] as const;
type SearchTool = (typeof SEARCH_TOOLS)[number];
const isAllowed = (name: unknown) => (SEARCH_TOOLS as readonly unknown[]).includes(name);
const CONNECT_MS = 6000;
const SEARCH_MS = 12_000;

/** Second lock. The portal also has post_job, which creates a real listing, so every outgoing request is checked too. */
const guardedFetch: typeof fetch = async (url, init) => {
  if (init?.body) {
    for (const message of [JSON.parse(String(init.body))].flat()) {
      if (message.method === 'tools/call' && !isAllowed(message.params?.name))
        throw new Error('blocked_tool');
    }
  }
  return fetch(url, init);
};

type Session = { client: Client; argument: Record<SearchTool, string> };
let shared: { url: string; at: number; session: Promise<Session> } | undefined;

async function connect(url: string): Promise<Session> {
  const options = { timeout: CONNECT_MS, maxTotalTimeout: CONNECT_MS };
  const create = () => new Client({ name: 'alumnx-assistant', version: '1.0.0' });
  let client = create();
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        fetch: guardedFetch,
        reconnectionOptions: {
          maxRetries: 0,
          initialReconnectionDelay: 1,
          maxReconnectionDelay: 1,
          reconnectionDelayGrowFactor: 1,
        },
      }),
      options,
    );
  } catch (error) {
    if (![400, 404, 405].includes((error as { code?: number }).code ?? 0)) throw error;
    client = create(); // An older portal speaks SSE instead.
    await client.connect(new SSEClientTransport(new URL(url), { fetch: guardedFetch }), options);
  }
  const { tools } = await client.listTools(undefined, options);
  return {
    client,
    argument: {
      search_jobs_by_keyword: textArgument(tools, 'search_jobs_by_keyword'),
      search_jobs_by_resume: textArgument(tools, 'search_jobs_by_resume'),
    },
  };
}
/** The portal decides what its text argument is called, so ask it. */
function textArgument(
  tools: { name: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }[],
  name: SearchTool,
): string {
  const schema = tools.find((t) => t.name === name)?.inputSchema;
  const properties = schema?.properties ?? {};
  const isText = (key: string) => (properties[key] as { type?: string })?.type === 'string';
  const likely = name === 'search_jobs_by_keyword' ? /key|query|search|term/i : /resume|text|content|skill/i;
  return (
    Object.keys(properties).find((k) => isText(k) && likely.test(k)) ??
    schema?.required?.find(isText) ??
    (name === 'search_jobs_by_keyword' ? 'keyword' : 'resume_text')
  );
}

function session(url: string): Promise<Session> {
  if (!shared || shared.url !== url || Date.now() - shared.at > 5 * 60_000) {
    const current = { url, at: Date.now(), session: connect(url) };
    current.session.catch(() => {
      if (shared === current) shared = undefined;
    });
    shared = current;
  }
  return shared.session;
}

/** `isSavedCopy` means the portal did not answer, so these are from an earlier search. */
export type Found = { jobs: Job[]; fetchedAt: Date; isSavedCopy: boolean };

export const searchByKeyword = (keyword: string) =>
  search('search_jobs_by_keyword', keyword.trim().toLowerCase(), null);
export const searchByResume = (resumeText: string, visitorId: string) =>
  search('search_jobs_by_resume', resumeText, visitorId);

/**
 * A result is reused for ten minutes. If the portal fails, one up to 48 hours old is used instead.
 * Null means there is nothing to show.
 */
async function search(tool: SearchTool, text: string, visitorId: string | null): Promise<Found | null> {
  const key = createHash('sha256')
    .update(`${tool}\n${visitorId ?? ''}\n${text}`)
    .digest('hex');
  const {
    rows: [saved],
  } = await db().query(
    `select jobs, fetched_at, fetched_at > now() - interval '10 minutes' as fresh from portal_cache where key = $1 and fetched_at > now() - interval '48 hours'`,
    [key],
  );
  if (saved?.fresh) return { jobs: saved.jobs, fetchedAt: saved.fetched_at, isSavedCopy: false };

  const jobs = await ask(tool, text);
  if (jobs) {
    await db().query(
      `insert into portal_cache (key, visitor_id, jobs) values ($1, $2, $3) on conflict (key) do update set jobs = excluded.jobs, fetched_at = now()`,
      [key, visitorId, JSON.stringify(jobs)],
    );
    return { jobs, fetchedAt: new Date(), isSavedCopy: false };
  }
  return saved ? { jobs: saved.jobs, fetchedAt: saved.fetched_at, isSavedCopy: true } : null;
}

/** The portal's jobs, or null if it did not give a usable answer. Errors can contain the private link, so only their type is logged. */
async function ask(tool: SearchTool, text: string): Promise<Job[] | null> {
  if (!isAllowed(tool)) throw new Error('blocked_tool');
  const url = config.portalUrl;
  if (!url) {
    log('portal_not_set');
    return null;
  }
  // The second attempt is for a connection that went stale between messages.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    try {
      const { client, argument } = await session(url);
      const result = await client.callTool({ name: tool, arguments: { [argument[tool]]: text } }, undefined, {
        timeout: SEARCH_MS,
        maxTotalTimeout: SEARCH_MS,
      });
      const { shape, jobs } = readJobs(result as ToolResult);
      log('portal', { tool, shape, count: jobs.length, ms: Date.now() - started });
      return shape === 'error' || shape === 'unrecognised' ? null : jobs;
    } catch (error) {
      shared = undefined;
      log('portal_error', { tool, attempt, error: errorTag(error), ms: Date.now() - started });
      if (Date.now() - started > 5000) return null; // Slow, not a stale connection. A second try would only double the wait.
    }
  }
  return null;
}
