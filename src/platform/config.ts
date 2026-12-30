// Every setting the server reads from the environment.
const usd = (value: string | undefined, fallback: number) => Math.round(Number(value ?? fallback) * 1e9);

export const config = {
  get databaseUrl() {
    // Vercel's storage page may add its own prefix to the name.
    return (
      process.env.DATABASE_URL ||
      process.env.STORAGE_DATABASE_URL ||
      process.env.POSTGRES_URL ||
      required('DATABASE_URL')
    );
  },
  get sessionSecret() {
    return required('SESSION_SECRET');
  },
  get geminiKey() {
    return required('GEMINI_API_KEY');
  },
  /** Where the key works, if not at Google itself. The hunt's keys only work through Alumnx's own address. */
  get geminiBaseUrl() {
    return process.env.GEMINI_BASE_URL || undefined;
  },
  get model() {
    return process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  },
  get embeddingModel() {
    return process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
  },
  /** Set only by `npm run demo`, where fixed rules answer instead of a model. */
  get isDemo() {
    return process.env.DEMO === 'yes';
  },
  get portalUrl() {
    return process.env.ALUMNX_MCP_URL || undefined;
  },
  get evalSecret() {
    return process.env.EVAL_SECRET || undefined;
  },
  get cronSecret() {
    return process.env.CRON_SECRET || undefined;
  },
  get dailyBudget() {
    return { public: usd(process.env.DAILY_BUDGET_USD, 0.2), eval: usd(process.env.EVAL_BUDGET_USD, 0.1) };
  },
};

export const limits = {
  fileBytes: 4_000_000,
  messageChars: 2000,
  attemptsPerTurn: 3,
  chatMs: 90_000,
  resumeMs: 150_000,
  portalMs: 12_000,
  messagesPerMinute: 12,
  /** Per IP address and day. A chat message counts 1, a resume run counts 4. */
  ipUnitsPerDay: Number(process.env.IP_UNITS_PER_DAY ?? 80),
  resumesPerHour: 6,
};

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
