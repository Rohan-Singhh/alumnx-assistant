# Alumnx Assistant

A WhatsApp-style assistant for [Alumnx AI Labs](https://alumnx.com). Ask about a course and it shows you the line in Alumnx's own document that the answer came from. Send your resume and it finds jobs that fit.

**[Open the app](https://alumnx-assistant-two.vercel.app)** · [Dashboard](https://alumnx-assistant-two.vercel.app/dashboard)

**One example.** Ask "Can I pay in instalments?" The document never mentions it, and a wrong guess could cost someone ₹20,060. So the assistant says it doesn't know and gives the team's number. The question then shows up on the dashboard as a gap for Alumnx to fill.

I built it for their FDE Talent Hunt.

<img src="docs/demo.gif" width="300" alt="Asking about plans, opening the source, being told instalments are not covered, then getting jobs for a made-up resume">

_Recorded in demo mode, so the replies are scripted and the jobs are made up._

## Run it

You need Node 22 and Docker. No API keys.

```bash
docker compose up -d
npm install
npm run demo
```

Open http://localhost:3000. In demo mode the answers follow fixed rules and the jobs are made up.

For real ones, copy `.env.example` to `.env.local`, fill it in, then run `npm run db:migrate` and `npm run dev`. It needs `DATABASE_URL`, `SESSION_SECRET`, `GEMINI_API_KEY` and `ALUMNX_MCP_URL`. A key from the hunt also needs `GEMINI_BASE_URL`. `EVAL_SECRET` and `CRON_SECRET` are for the tests below and the daily label run. `/api/health` says what is missing, and whether you're in demo mode.

To check it:

```bash
npm test
npm run smoke -- http://localhost:3000
```

## How it works

```mermaid
flowchart LR
  message([Message]) --> limits[Rate limit and<br/>daily budget]
  limits --> find[Find 5 passages]
  find --> agent[Agent<br/>Gemini 3.1 Flash-Lite]
  agent --> check{Do the quotes<br/>back it up?}
  check -->|yes| reply([Reply, with its source])
  check -->|no, one retry| agent
  check -->|still no| unknown([I don't have that])
  agent <-->|search only| portal[(Alumnx jobs, MCP)]
  reply --> db[(Postgres<br/>chats, cost of each call)]
  db -.->|later| label[Topic and mood<br/>for the dashboard]
```

1. Code searches the Knowledge Base by words and by meaning, and picks five short passages.
2. The agent answers from those and has to quote the words it used. It can also search again, look for jobs, or save a preference.
3. Code checks each quote against the document. Numbers, dates, names and yes/no have to agree, and a fee has to belong to the plan it is given for. If something doesn't, the agent gets one more try. After that, the part that failed is left out.

A resume takes a fixed route instead:

```mermaid
flowchart LR
  resume([Resume]) --> read[Read<br/>model] --> search[Search<br/>code] --> filter[Filter<br/>code] --> compare[Compare skills<br/>model] --> rank[Score and rank<br/>code] --> jobs([Up to 5 jobs, with reasons])
```

The score is ordinary code, so I can say exactly why a job came first. It says how well a job fits, not how likely you are to get it. A city or "only remote" is never widened quietly: if nothing fits, it says so and asks.

It is one Next.js app and one Postgres database with [eight tables](db/migrations/001_schema.sql). There is no queue, no vector database and no second service.

Start reading at [`run-turn.ts`](src/platform/run-turn.ts), which handles one message from start to finish. Then [`loop.ts`](src/agent/loop.ts) for the agent, [`check/`](src/agent/check/index.ts) for the source check, [`search.ts`](src/knowledge/search.ts) for retrieval and [`match.ts`](src/jobs/match.ts) for jobs.

## Dashboard

`/dashboard` shows what people ask, how they feel, what each step costs, and which questions the Knowledge Base can't answer. Ratings from people and guesses from the AI are kept apart. Other people's messages are never shown.

<img src="docs/dashboard.png" width="760" alt="Dashboard in demo mode">

## Where it stands

- **38 of 40 test questions passed on the live site**, on real Gemini. It never gave a wrong fee, date or name, and none of the five tricks worked. [The ones it got wrong, and what is still open](docs/release-evidence.md).
- The right passage is in the top five for 45 of 50 test questions, measured with a small open model in place of Gemini's.
- On claims nobody tuned it for, the source check stopped 21 of 30 false ones. It is good at fees, dates and plans, and weak when two real quotes are mixed up. [Details](docs/testing.md).
- Scanned resumes are turned away. There is no OCR.
- Years of experience count all work, not only work in the same field.
- Hindi and Hinglish work, but some of the checks only understand English.

More: [why it is built this way](docs/decisions.md), [what I tested](docs/testing.md), [the design I submitted](docs/architecture.pdf). The storage has become simpler since that PDF. The model, prompt and tools are the same. The embedding model [changed](docs/decisions.md).
