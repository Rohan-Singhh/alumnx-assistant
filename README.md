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

The models, tools, system prompt, retrieval and cost are in [docs/architecture.pdf](docs/architecture.pdf).

```
message > gate > find 5 passages > agent > source check > save > reply > label later

gate           limits, spending cap, and one run per message
agent          answers, or uses search_knowledge, search_jobs, match_resume or save_preference
source check   one retry, then "I don't have that"

resume  > read > search > filter > compare > rank      model: read, compare. code: the rest.
```

| Part | Where |
|---|---|
| Agent loop, prompt and tools | `src/agent` |
| Source check | `src/agent/check` |
| Cutting and searching the Knowledge Base | `src/knowledge` |
| Resume reading, portal client, ranking | `src/jobs` |
| Prices and spending cap | `src/costs` |
| Turns, sessions, limits | `src/platform` |
| Topic and sentiment labels | `src/labels` |
| Screens | `components` |

## Decisions, and what each one costs

| Decision | Why | What I give up |
|---|---|---|
| Send five passages, not the whole Knowledge Base | About 900 tokens a question instead of about 8,000. My first design sent everything; the customer asked for less, and they were right | The search can miss a passage, so there is a second look before any "I don't have that" |
| No vector database | 51 passages fit in memory. Their vectors are kept in Postgres | It would need one with thousands of passages |
| Gemini 3.1 Flash-Lite for every step | Code checks the facts and does the scoring, so a small model is enough | It may need the correction retry more often than a bigger one |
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

## Does the search find the right passage?

The Knowledge Base is cut at its own headings into 51 passages, about 160 tokens each. Two searches vote on the best five: one by words, one by meaning. Each passage also has a short list of the ways people ask about it, in `kb/search-hints.json`.

| 50 questions written without seeing the search | Right passage in the top five |
|---|---|
| Keywords only | 27 |
| Keywords, with hints | 38 |
| Meaning only, with hints | 38 |
| Both together | 45 |

The search by meaning was measured with a small open model, multilingual-e5-small, because I had no Gemini key yet. It still has to be measured with Gemini Embedding 2. `npm run eval:retrieval` repeats the keyword part.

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

- English is checked best. Hindi and Hinglish replies skip one of the rules.
- Scanned resumes are refused, not read.
- Job quality depends on how much each post says. With fewer than two listed skills, no score is shown.
