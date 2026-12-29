import type { ErrorCode } from '../contracts';

/** An error we expect and can explain to the person. Anything else becomes "internal". */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string = code,
  ) {
    super(message);
  }
}
const FINAL: ErrorCode[] = ['gave_up', 'bad_file', 'rate_limited', 'budget'];
export const isRetryable = (code: ErrorCode) => !FINAL.includes(code);
export const codeOf = (error: unknown): ErrorCode => (error instanceof AppError ? error.code : 'internal');
/** The sentence written for the person, if the error has one. */
export const explanationOf = (error: unknown): string | undefined =>
  error instanceof AppError && /\s/.test(error.message) ? error.message : undefined;
