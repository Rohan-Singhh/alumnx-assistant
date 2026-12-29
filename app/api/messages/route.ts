import { after } from 'next/server';
import type { ErrorCode, FileKind, Stage, StreamEvent } from '@/src/contracts';
import { asFileKind, extractText } from '@/src/jobs/extract';
import { redact } from '@/src/jobs/redact';
import { SAMPLE_RESUME } from '@/src/jobs/sample';
import { processLabels } from '@/src/labels/process';
import { config, limits } from '@/src/platform/config';
import { AppError, codeOf, explanationOf, isRetryable } from '@/src/platform/errors';
import { fail, isUuid, sameOrigin } from '@/src/platform/http';
import { allow } from '@/src/platform/limits';
import { errorTag, log } from '@/src/platform/log';
import { getTurn } from '@/src/platform/queries';
import { runTurn } from '@/src/platform/run-turn';
import { ensureVisitor, hashIp } from '@/src/platform/session';
import { claimTurn, peekTurn } from '@/src/platform/turns';

export const maxDuration = 180;

type Incoming = {
  conversationId: string;
  clientMessageId: string;
  text: string;
  file?: Uint8Array;
  kind?: FileKind;
};

/** Takes one message and streams back what is happening, then the finished turn: one JSON object per line. */
export async function POST(request: Request): Promise<Response> {
  try {
    if (!sameOrigin(request)) return fail('internal', 403);
    const visitorId = await ensureVisitor(request);
    if (!visitorId) return fail('reload', 401);
    const message = await read(request);
    const isTest = !!config.evalSecret && request.headers.get('x-eval-secret') === config.evalSecret;

    const seen = await peekTurn({ ...message, visitorId });
    if (seen?.status === 'done' || (seen?.status === 'running' && !seen.stale))
      return joinTurn(seen.id, visitorId);
    if (!message.text && !message.kind) return fail('internal', 400);
    if (!isTest) await enforceLimits(request, visitorId, !!message.kind);

    const resumeText = await resumeTextOf(message); // before claiming, so a bad file costs nothing
    const claim = await claimTurn({ ...message, visitorId, file: message.kind, test: isTest });
    if (claim.state === 'done' || claim.state === 'running') return joinTurn(claim.turnId, visitorId);
    if (claim.state === 'busy')
      return fail('busy', 409, 'One moment, I’m still answering your last message.');
    if (claim.state === 'gave_up')
      return fail('gave_up', 429, 'That message failed three times. Please try asking it another way.');
    if (claim.state !== 'run') return fail('internal', 404);

    return stream(async (send) => {
      const onStage = (stage: Stage) => send({ type: 'stage', stage });
      const result = await runTurn({
        lease: claim.lease,
        visitorId,
        conversationId: message.conversationId,
        text: message.text,
        resumeText,
        pool: isTest ? 'eval' : 'public',
        onStage,
      });
      if (!result.ok) {
        const { code, message } = result;
        return send({ type: 'error', code, message, retryable: isRetryable(code) });
      }
      send({ type: 'turn', turn: (await getTurn(claim.lease.turnId, visitorId))! });
    });
  } catch (error) {
    if (error instanceof AppError)
      return fail(error.code, error.code === 'rate_limited' ? 429 : 400, explanationOf(error));
    log('message_error', { error: errorTag(error) });
    return fail('internal', 500);
  }
}

/** The resume's text, without the phone numbers and emails we can find. */
async function resumeTextOf(message: Incoming): Promise<string | undefined> {
  if (message.kind === 'sample') return SAMPLE_RESUME;
  return message.file && redact(await extractText(message.file));
}

async function read(request: Request): Promise<Incoming> {
  if (Number(request.headers.get('content-length') ?? 0) > limits.fileBytes + 100_000)
    throw new AppError('bad_file', 'That file is over 4 MB. Please send a smaller one.');
  const form = await request.formData();
  const get = (key: string) => String(form.get(key) ?? '');
  const [conversationId, clientMessageId] = [get('conversationId'), get('clientMessageId')];
  const text = get('text').trim().slice(0, limits.messageChars);
  if (!isUuid(conversationId) || !isUuid(clientMessageId)) throw new AppError('internal');
  if (get('sample') === 'true') return { conversationId, clientMessageId, text, kind: 'sample' };
  const upload = form.get('file');
  if (upload instanceof File) {
    if (upload.size > limits.fileBytes)
      throw new AppError('bad_file', 'That file is over 4 MB. Please send a smaller one.');
    const file = new Uint8Array(await upload.arrayBuffer());
    const kind = asFileKind(file);
    if (!kind) throw new AppError('bad_file', 'That file isn’t a PDF or a Word document.');
    return { conversationId, clientMessageId, text, file, kind };
  }
  return { conversationId, clientMessageId, text };
}

async function enforceLimits(request: Request, visitorId: string, isResume: boolean): Promise<void> {
  const ip = (
    request.headers.get('x-real-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0] ??
    'local'
  ).trim();
  const slow = new AppError(
    'rate_limited',
    'You’re going a little fast for me. Please wait a minute and try again.',
  );
  if (!(await allow(`minute:${visitorId}`, limits.messagesPerMinute, 60))) throw slow;
  if (isResume && !(await allow(`resume:${visitorId}`, limits.resumesPerHour, 3600)))
    throw new AppError('rate_limited', 'That’s a lot of resumes for one hour. Please try again later.');
  if (!(await allow(`ip:${hashIp(ip)}`, limits.ipUnitsPerDay, 86_400, isResume ? 4 : 1)))
    throw new AppError('rate_limited', 'This network has reached today’s limit. It resets tomorrow.');
}

/** The same message arrived again. Wait for the first one instead of running it twice. */
function joinTurn(turnId: string, visitorId: string): Response {
  return stream(async (send) => {
    for (let waited = 0; waited < 160; waited++) {
      const turn = await getTurn(turnId, visitorId);
      if (!turn) return send({ type: 'error', code: 'internal', retryable: false });
      if (turn.status !== 'running') return send({ type: 'turn', turn });
      await new Promise((r) => setTimeout(r, 1000));
    }
    send({ type: 'error', code: 'deadline', retryable: true });
  });
}

function stream(work: (send: (event: StreamEvent) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  let open = true;
  let done: Promise<void> = Promise.resolve();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: StreamEvent) => {
        if (open) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      done = work(send)
        .catch((error: unknown) => {
          log('stream_error', { error: errorTag(error) });
          const code: ErrorCode = codeOf(error);
          send({ type: 'error', code, retryable: isRetryable(code) });
        })
        .finally(() => {
          if (open) {
            open = false;
            controller.close();
          }
        });
    },
    cancel() {
      open = false;
    }, // The tab closed. The work carries on and the reply is saved.
  });
  after(async () => {
    await done;
    await processLabels(3);
  });
  return new Response(body, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    },
  });
}
