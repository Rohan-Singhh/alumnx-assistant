/** Logs hold IDs, times and codes. Never message text, resume text, names or links. */
export function log(event: string, fields: Record<string, string | number | boolean | undefined> = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}
/** The class and code of an error, without its message, which can contain a private link. */
export function errorTag(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const { code, status } = error as { code?: unknown; status?: unknown };
  const detail = code ?? status;
  return detail === undefined ? error.name : `${error.name}:${String(detail)}`;
}
