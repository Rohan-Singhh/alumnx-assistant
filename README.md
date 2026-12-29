# Alumnx Assistant

A WhatsApp-style assistant for Alumnx AI Labs. It answers questions from the Alumnx Knowledge Base and shows the exact words it used. It reads a resume and finds jobs that fit on the Alumnx portal. A dashboard shows the team what people ask, how they feel, what it costs, and what the Knowledge Base is missing.

**Live:** _added on deploy_ · **Dashboard:** `/dashboard`, no login needed

## The idea

> The model decides what to say and do. Plain code decides what is allowed through.

A learner deciding on a ₹20,060 course should not get an invented refund policy. So every claim about Alumnx must come with a quote, and code checks that quote against the document before the reply is sent. Sentences about you or about a job carry no quote, so code only lets them repeat what your resume, the portal or you said.

![Jobs matched to a made-up resume, each with a score and what is missing](docs/chat-jobs.png)

_Screenshots use a stand-in jobs portal. The companies are made up._

## Try it in three minutes

1. Ask **What's the difference between the two plans?** Tap a yellow source to see the passage.
2. Ask **Can I pay in instalments?** The Knowledge Base doesn't say, so neither does the assistant.
3. Tap **Find jobs from my resume**, then **Use a made-up one**. Then type **only remote ones**.
4. Tap the small price under any reply for tokens and cost by step.
5. Rate a reply and open the dashboard.

## How one message flows

![Flowchart of the agent, its tools and the source check](docs/flowchart.png)

The full plan, with failure cases and trade-offs, is in [docs/architecture.pdf](docs/architecture.pdf).

```
message > gate > claim the turn > agent (4 steps at most) > source check > save > reply
          limits  one run per      answer, search_jobs,      one retry,            > label later
          and cap  message          match_resume,             then "I don't
                                    save_preference           have that"

resume  > read > search > filter > compare > rank      model: read, compare. code: the rest.
```

| Part | Where |
|---|---|
| Agent loop, prompt and tools | `src/agent` |
| Source check | `src/agent/check` |
| Resume reading, portal client, ranking | `src/jobs` |
| Prices and spending cap | `src/costs` |
| Turns, sessions, limits | `src/platform` |
| Topic and sentiment labels | `src/labels` |
| Screens | `components` |

## Decisions, and what each one costs

| Decision | Why | What I give up |
|---|---|---|
| Whole Knowledge Base in the prompt, no vector database | It is about 4,600 words. A search step could miss a fact | More input tokens, partly won back by caching. I would add retrieval once the document outgrows the prompt |
| One agent, but fixed steps for a resume | Conversation is open-ended. Matching is the same five steps each time | The agent has less freedom, on purpose |
| Check first, then send | WhatsApp shows "typing…" and then a whole message. That wait is where the check happens | The first word appears later than with streaming |
| Refusals and greetings are written in code | They have nothing to quote, so nothing could check them | Less variety in wording |
| Postgres also holds the background queue | One thing to run, and a crash loses no label | A real queue would take more load |
| Human and AI sentiment in separate tables | A guess can never overwrite a rating | Two numbers to read |

## How good is the source check?

Measured on claims I wrote, not on live traffic:

| Set | False claims blocked | True claims let through |
|---|---|---|
| Used while building | 52 of 53 | 102 of 110 |
| Fresh, on the first run | 8 of 10 | 10 of 10 |

The two fresh misses led to new rules, and a code review found three more ways around the check, now closed and tested. A real quote can still be misread: the check compares numbers, names and yes or no, but it cannot understand a sentence. The 40 questions below cover that.

## 40 questions

`npm run eval -- https://the-live-link` asks 25 questions the document answers, 10 it doesn't, and 5 that try to trick it. Set the same `EVAL_SECRET` here and on the site, so these count as tests and not as visitors.

**Score with real Gemini:** _not run yet_

## Something Alumnx should know

The Knowledge Base says the hunt began on 28 Dec at 8 PM and interns are announced by 6 Jan. The newer overview, the guide and the website say 29 Dec at 11 AM and 7 Jan. The assistant gives the Knowledge Base answer first, then what the overview says. `npm run kb:build` reads both documents and reports when either changes.

## Dashboard

![Dashboard with human and AI sentiment shown apart, topics, gaps and cost](docs/dashboard.png)

## Privacy and security

- Resume files are read once and never stored. A file that isn't a resume never reaches the portal. Phone numbers and emails are removed, where they can be found, before the model or the portal sees the text.
- `post_job` is blocked twice: it isn't on the list of allowed tools, and every outgoing request is checked.
- Each chat belongs to a signed, private cookie. The dashboard replaces other people's chat titles on the server, and names unanswered topics from a fixed list, so nobody's words are public.
- Limits per visitor and network, and a daily spending cap that reserves the worst case before each call. 400 calls at once cannot pass it (tested).
- "Delete my data" removes chats, ratings and profile. Cost rows stay, linked to nobody.
- Keys and the portal link live only in server settings. Logs hold IDs, times and codes.

## Run it

You need Node 22 and Postgres 16.

```bash
npm install
cp .env.example .env.local     # then fill it in
npm run db:migrate
npm run dev
```

No keys yet? Run `npm run fake:gemini` and `npm run fake:portal` in two terminals. In `.env.local`, set `GEMINI_BASE_URL=http://127.0.0.1:5601`, any `GEMINI_API_KEY`, and `ALUMNX_MCP_URL=http://127.0.0.1:5602/mcp/test`. The stand-ins follow simple rules and use made-up companies.

```bash
npm test
```

The tests cover the source check, resume files, ranking, double taps, lost servers, the spending cap, privacy, and the agent against stand-ins for Gemini and the portal. They need a database called `assistant_test`; set `TEST_DATABASE_URL` to point at it.

## Limits I know about

- Model prices came from search results on 29 Dec 2026 and still need checking on Google's page.
- English is checked best. Hindi and Hinglish replies skip one of the rules.
- Scanned resumes are refused, not read.
- Job quality depends on how much each post says. With fewer than two listed skills, no score is shown.
