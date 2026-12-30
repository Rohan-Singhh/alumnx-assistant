# Release evidence

What was checked before this release, and what wasn't.

|              |                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Date         | 30 December 2026                                                                                                               |
| Code tested  | branch `fix/alumnx-release`, `6f4811c`                                                                    |
| Started from | `63b7cc5`                                                                                                                      |
| Where        | Node 22, Postgres 16, a separate database for tests and one for the build                                                      |
| Model        | A rule-based stand-in. The app is set up for `gemini-3.1-flash-lite` and `gemini-embedding-001`, and has not called either yet    |
| Jobs portal  | A stand-in with made-up companies                                                                                              |
| Live site    | None yet                                                                                                                       |

**This release is not verified live.** A pass below means the code works, not that Gemini answers well or that the real portal returns good jobs.

## Passed

| Check | Result |
|---|---|
| `npm ci`, `npm run typecheck`, `npm run build` | Pass |
| `npm test` | 147 passed, 0 failed |
| `npm run check:claims` | 53 of 53 false claims stopped, 102 of 110 true ones let through |
| The same, on 30 + 30 blind claims, first run | 21 of 30 stopped, 23 of 30 let through. After fixes: 22 and 25 |
| `npm run eval:retrieval`, words only, top five | 29 of 32, 27 of 30, and 38 of 50 unseen |
| `npm run smoke` on stand-ins | All steps pass. One is skipped, because it needs the real model |
| Browser, desktop and phone | Chat, sources, reload during a resume, retry, switching chats, dashboard. No errors |
| Two visitors | Neither can open, rate or see the cost of the other's chat |
| Secrets | None in the built files, the browser code or the git history |
| `npm audit`, packages the app uses | 0 known problems |
| Alumnx's two documents | Unchanged since they were copied |

## Blocked

| Check | Needs |
|---|---|
| Real answers, 40 questions (`npm run eval`) | A live site, `GEMINI_API_KEY`, `EVAL_SECRET` |
| Search with Gemini's embeddings (`npm run eval:retrieval:gemini`) | `GEMINI_API_KEY` |
| Real job searches and links (`npm run smoke`, `npm run eval:jobs`) | `ALUMNX_MCP_URL` |
| Labels and dashboard after a deployment | A live site |
| Clean phone browser on the live site | A live site |

The older figure of 45 of 50 passages was measured with multilingual-e5-small, an open model. It is not a Gemini result.

## Cost

Worked out from Google's published prices, with assumed token counts. Not measured on real calls.

| | Tokens in / out | Cost |
|---|---|---|
| One question, with its label | 3,600 / 240 | $0.0013, about ₹0.12 |
| One resume match, with its label | 8,100 / 2,840 | $0.0063, about ₹0.58 |

- The key from the hunt has ₹50 ($0.55) a month, and 30 requests a minute for everyone together. A question takes three or four.
- The daily cap is $0.20, about 160 questions or 30 resumes, so one busy day can't use up the month.
- One network can send 80 messages a day, and a resume counts as four. Several judges in one office share that. `IP_UNITS_PER_DAY` changes it.
- The app counts the tokens Google reports for each call. The money is my estimate from the price list.

## Better and worse, on made-up candidates

- **Better:** a React fresher gets the two junior React jobs. The portal stand-in lists senior jobs, a job abroad, a repeat and one with no link next to them.
- **Better:** a post that only says "React Developer, great place to grow" used to hide the near misses worth seeing. Now it is listed separately, without a score.
- **Worse:** four years as an accountant count as four years of experience for a data analyst job. The level score is too kind to someone changing careers.
- **Worse:** a job in the right city and level can pass 60 with only a quarter of the skills.

## Risks

1. The real portal's format is unknown. The reader accepts several shapes, but it has only seen invented ones.
2. The real model may quote badly and lose good answers to the source check. The 40 questions will show this.
3. Two real quotes can still be combined into a false sentence.
4. The weights 50, 25, 15 and 10 have not been tested against real choices.

## After deploying

1. Open `/api/health`. Everything should be `true`, except `demo`, which must be `false`.
2. Run the four live commands in [testing.md](testing.md) and put the results here.
3. On a phone, in a private window: ask what the plans cost, then "What does the second one include?", open a source, reload.
4. Rate three replies differently, leave one alone, and check the dashboard after two minutes.
