import {
  ApiError,
  FunctionCallingConfigMode,
  ThinkingLevel,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
} from '@google/genai';
import { withBudget, type Spender } from '../costs/budget';
import type { CallStage } from '../contracts';
import { config } from '../platform/config';
import { AppError } from '../platform/errors';
import { errorTag, log } from '../platform/log';

type Request = {
  stage: CallStage;
  system: string;
  contents: Content[];
  maxOutput: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Function calling: the model must call one of these. */
  tools?: { declarations: FunctionDeclaration[]; only?: string[] };
  /** Or a JSON answer in this shape. */
  schema?: unknown;
};
export type FunctionCall = { name: string; id?: string; args: Record<string, unknown> };
type Answer = { content: Content; text: string; calls: FunctionCall[]; finish: string };

let client: GoogleGenAI | undefined;
const gemini = () =>
  (client ??= new GoogleGenAI({
    apiKey: config.geminiKey,
    httpOptions: config.geminiBaseUrl ? { baseUrl: config.geminiBaseUrl } : undefined,
  }));

/** One model call, inside the budget. If Google is overloaded or over quota, one try on the backup model. */
export async function generate(request: Request, spender: Spender): Promise<Answer> {
  try {
    return await call(config.model, request, spender);
  } catch (error) {
    if (request.signal?.aborted || !isTemporary(error)) throw asAppError(error);
    log('model_retry', { stage: request.stage, error: errorTag(error) });
    try {
      return await call(config.backupModel ?? config.model, request, spender);
    } catch (again) {
      log('model_failed', { stage: request.stage, error: errorTag(again) });
      throw asAppError(again);
    }
  }
}

async function call(model: string, r: Request, spender: Spender): Promise<Answer> {
  // Three characters per token overestimates English, which is what a safety cap wants.
  const maxInput = Math.ceil(
    (r.system.length + JSON.stringify([r.contents, r.tools ?? r.schema ?? '']).length) / 3,
  );
  return withBudget({ ...spender, stage: r.stage, model, maxInput, maxOutput: r.maxOutput }, async () => {
    const timeout = AbortSignal.timeout(r.timeoutMs);
    const signal = r.signal ? AbortSignal.any([r.signal, timeout]) : timeout;
    let response: GenerateContentResponse;
    try {
      response = await gemini().models.generateContent({
        model,
        contents: r.contents,
        config: {
          systemInstruction: r.system,
          maxOutputTokens: r.maxOutput,
          abortSignal: signal,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          ...(r.tools && {
            tools: [{ functionDeclarations: r.tools.declarations }],
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.ANY,
                ...(r.tools.only && { allowedFunctionNames: r.tools.only }),
              },
            },
          }),
          ...(r.schema ? { responseMimeType: 'application/json', responseJsonSchema: r.schema } : {}),
        },
      });
    } catch (error) {
      if (signal.aborted) throw new AppError('deadline');
      throw error;
    }
    const usage = response.usageMetadata;
    const candidate = response.candidates?.[0];
    return {
      value: {
        content: candidate?.content ?? { role: 'model', parts: [] },
        text: (candidate?.content?.parts ?? [])
          .filter((p) => p.text && !p.thought)
          .map((p) => p.text)
          .join(''),
        calls: (response.functionCalls ?? []).map((c) => ({
          name: c.name ?? '',
          id: c.id,
          args: c.args ?? {},
        })),
        finish: candidate?.finishReason ?? 'NONE',
      },
      usage: {
        input: usage?.promptTokenCount ?? maxInput,
        cached: usage?.cachedContentTokenCount ?? 0,
        output: usage?.candidatesTokenCount ?? 0,
        thinking: usage?.thoughtsTokenCount ?? 0,
      },
    };
  });
}

const isTemporary = (error: unknown) =>
  (error instanceof ApiError && (error.status === 429 || error.status >= 500)) ||
  (error instanceof AppError && error.code === 'deadline') ||
  error instanceof TypeError; // fetch could not connect
const asAppError = (error: unknown) => {
  if (error instanceof AppError) return error;
  if (error instanceof ApiError || error instanceof TypeError)
    return new AppError('model_down', errorTag(error));
  return error;
};

/** Reads a JSON answer, or throws model_down so the person can retry. */
export function parseJson<T>(answer: Answer, read: (value: unknown) => T): T {
  try {
    return read(JSON.parse(answer.text));
  } catch {
    throw new AppError('model_down', `unreadable:${answer.finish}`);
  }
}
