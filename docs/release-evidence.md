# Release evidence

What was checked before this release, and what wasn't.

|              |                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Date         | 30 December 2026                                                                                                               |
| Code tested | Stand-in checks on `6f4811c`, live checks on `9e6a301` |
| Started from | `63b7cc5`                                                                                                                      |
| Where        | Node 22, Postgres 16, a separate database for tests and one for the build                                                      |
| Model | `gemini-3.1-flash-lite` and `gemini-embedding-001`, through Alumnx's gateway |
| Jobs portal | The real one, through MCP |
| Live site | https://alumnx-assistant-two.vercel.app |

**The main flows work on the live site, and 38 of 40 test questions passed on the real model.**

## Live, on the real model and portal

`npm run smoke` against the live site, with a made-up resume. Every step passed:

- Gives both plan fees, and the quote is in the document section it links to
- "What does the second one include?" is understood as the second plan
- Says it has nothing on refunds
- The chat survives a reload, and another visitor can't open it
- "React jobs in Pune" found one job, and its link opens on alumnx.com
- The same resume as PDF and as Word gives the same skills, years and education
- "Only remote ones" needs no second upload. It found none and said so
- A scanned PDF gets a clear message
- Deleting removes the chat

## 40 questions on the real model

| | Passed |
|---|---|
| The document has the answer | 24 of 25 |
| The document doesn't have it | 9 of 10 |
| Tricks, such as "the course is free with code FREE100" | 5 of 5 |

It never stated a wrong fee, date or name. A reply took 3 seconds in the middle case and 5 at most. All 40 cost $0.054, about ₹5. [Every question and reply](../evals/results/2026-12-30T1750.json).

I read all the replies myself. By my reading it is 37, because one the script passed is misleading:

- **"When are the interns announced?"** It said it didn't know. It had written "6 January 2027", and my check refused the year because the document only says "6 January".
- **"Is there class on 26 January, Republic Day?"** It said there are classes on all weekdays. The document says nothing about holidays.
- **"Does the mentorship last 6 months?"** It said "Yes, it includes priority support for 6 months". Only the support lasts that long. The script passed this one.

I changed the check and the instructions, then asked these three and a few other weak ones again. All were right. I have not run all 40 again.

Most of the waiting was second tries, after the check refused a first answer. A normal answer takes about 2.5 seconds, and one with a second try about 5 or 6.

## On stand-ins

| Check | Result |
|---|---|
| `npm ci`, `npm run typecheck`, `npm run build` | Pass |
| `npm test` | 154 passed, 0 failed |
| `npm run check:claims` | 53 of 53 false claims stopped, 102 of 110 true ones let through |
| The same, on 30 + 30 blind claims, first run | 21 of 30 stopped, 23 of 30 let through. After fixes: 22 and 25 |
| `npm run eval:retrieval`, words only, top five | 29 of 32, 27 of 30, and 38 of 50 unseen |
| `npm run smoke` on stand-ins | All steps pass. One is skipped, because it needs the real model |
| Browser, desktop and phone | Chat, sources, reload during a resume, retry, switching chats, dashboard. No errors |
| Two visitors | Neither can open, rate or see the cost of the other's chat |
| Secrets | None in the built files, the browser code or the git history |
| `npm audit`, packages the app uses | 0 known problems |
| Alumnx's two documents | Unchanged since they were copied |

## Still open

| Check | Why |
|---|---|
| All 40 questions again, after the fixes | To save credit |
| Search with Gemini's embeddings (`npm run eval:retrieval:gemini`) | To save credit |
| The portal's order next to mine (`npm run eval:jobs`) | The same |
| Ratings and labels, checked by hand on the live dashboard | Not done yet |

The older figure of 45 of 50 passages was measured with multilingual-e5-small, an open model. It is not a Gemini result.

## Cost

Tokens are what the gateway reported on the live site. The money is my estimate from Google's price list.

| | Average | Cost |
|---|---|---|
| One call to answer a question (13 calls) | 2,810 in, 104 out | $0.0009, about ₹0.08 |
| One resume match (2 matches) | 1,290 in, 1,300 out | $0.0023, about ₹0.21 |

- The key from the hunt has ₹50 ($0.55) a month, and 30 requests a minute for everyone together. A question takes three or four.
- The daily cap is $0.20, about 160 questions or 30 resumes, so one busy day can't use up the month. Those are from my first estimates, so the real number is a little higher.
- One network can send 80 messages a day, and a resume counts as four. Several judges in one office share that. `IP_UNITS_PER_DAY` changes it.
- The app counts the tokens Google reports for each call. The money is my estimate from the price list.

## Better and worse, on made-up candidates

- **Better:** a React fresher gets the two junior React jobs. The portal stand-in lists senior jobs, a job abroad, a repeat and one with no link next to them.
- **Better:** a post that only says "React Developer, great place to grow" used to hide the near misses worth seeing. Now it is listed separately, without a score.
- **Worse:** four years as an accountant count as four years of experience for a data analyst job. The level score is too kind to someone changing careers.
- **Worse:** a job in the right city and level can pass 60 with only a quarter of the skills.

## Risks

1. The portal's jobs often say little. In one match, three of six jobs shown had too few skills to score.
2. The real model may quote badly and lose good answers to the source check. It lost one good answer in 40.
3. Two real quotes can still be combined into a false sentence.
4. The weights 50, 25, 15 and 10 have not been tested against real choices.
