# Alumnx Assistant

A WhatsApp-style assistant for [Alumnx AI Labs](https://alumnx.com). Ask about a course and it shows you the line in Alumnx's own document that the answer came from. Send your resume and it finds jobs that fit.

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

Open http://localhost:3000. For real answers and jobs, copy `.env.example` to `.env.local`, fill it in, then run `npm run db:migrate` and `npm run dev`.

## How it works

```mermaid
flowchart LR
  message([Message]) --> find[Find 5 passages]
  find --> agent[Agent<br/>Gemini 3.1 Flash-Lite]
  agent --> check{Is every claim<br/>in the document?}
  check -->|yes| reply([Reply, with its source])
  check -->|no, twice| unknown([I don't have that])
  agent <-->|search only| portal[(Alumnx jobs)]
```

1. Code searches the Knowledge Base by words and by meaning, and picks five short passages.
2. The agent answers from those and has to quote the words it used. It can also search again, look for jobs, or save a preference.
3. Code checks each quote against the document. Numbers, dates, names and yes/no have to agree. If they don't, the agent gets one more try.

A resume takes a fixed route instead:

```mermaid
flowchart LR
  resume([Resume]) --> read[Read<br/>model] --> search[Search<br/>code] --> filter[Filter<br/>code] --> compare[Compare skills<br/>model] --> rank[Score and rank<br/>code] --> jobs([Up to 5 jobs, with reasons])
```

The score is ordinary code, so I can say exactly why a job came first.

It is one Next.js app and one Postgres database with [eight tables](db/migrations/001_schema.sql). There is no queue, no vector database and no second service.

Start reading at [`run-turn.ts`](src/platform/run-turn.ts), which handles one message from start to finish. Then [`loop.ts`](src/agent/loop.ts) for the agent, [`check/`](src/agent/check/index.ts) for the source check, [`search.ts`](src/knowledge/search.ts) for retrieval and [`match.ts`](src/jobs/match.ts) for jobs.

## Dashboard

`/dashboard` shows what people ask, how they feel, what each step costs, and which questions the Knowledge Base can't answer. Ratings from people and guesses from the AI are kept apart. Other people's messages are never shown.

<img src="docs/dashboard.png" width="760" alt="Dashboard in demo mode">

## Where it stands

- Tested with stand-ins for Gemini and the jobs portal. The 40 questions in `evals/` have not been run on the real model yet.
- The right passage is in the top five for 45 of 50 test questions. [How I measured it](docs/testing.md).
- Scanned resumes are turned away. There is no OCR.
- Hindi and Hinglish work, but one of the checks only understands English.

More: [why it is built this way](docs/decisions.md), [what I tested](docs/testing.md), [the design I submitted](docs/architecture.pdf). The storage has become simpler since that PDF. The model, prompt, tools and search are the same.
