# What I tested

## Does the search find the right passage?

Fifty questions, written without looking at the search code. A question counts only if every passage it needs is in the top five.

| | Found |
|---|---|
| Words only | 27 of 50 |
| Words, plus hints | 38 of 50 |
| Meaning only, plus hints | 38 of 50 |
| Both | 45 of 50 |

Hints are the ways people ask about a passage ("how much", "kitna"), kept in `kb/search-hints.json`.

I didn't have a Gemini key, so I measured meaning with a small open model, multilingual-e5-small. The app uses `gemini-embedding-001`, and I still have to repeat this with it. `npm run eval:retrieval` reruns the words part.

## Does the source check stop false claims?

| | False claims stopped | True claims let through |
|---|---|---|
| Claims I tuned it on | 53 of 53 | 102 of 110 |
| Ten new ones, first run | 8 of 10 | 10 of 10 |
| **Blind set, first run** | **21 of 30** | **23 of 30** |

The blind set is the number to trust. Its claims were written from the document alone, without seeing the code or the other cases. Every quote in it is real, and the false claims are the kind a model would plausibly make. The rules before this release stopped 14 of those 30.

I then fixed three general causes, so it now stands at 22 and 25 and is no longer blind.

What still gets through is mostly two real quotes mixed up: "Vishal joined EPAM", when EPAM is in a different line, about someone else. Rules won't catch all of these. A second model call that asks "does this quote say that?" might, for about ₹0.02 a question. I want to see how often the real model makes this mistake before paying for that.

`npm run check:claims` lists every case it gets wrong. Add `-- tests/fixtures/claims-blind.json` for the blind ones.

## Does the whole thing work?

`npm test` runs the app against stand-ins for Gemini and the portal. Among other things it checks that:

- the same message sent 50 times at once is answered once
- 400 calls at once can't go over the daily spending cap
- one person can't open another person's chat
- a server that dies halfway doesn't lose the message
- with the portal down, older results are shown with their date
- a slow model, a broken answer or an empty budget gives a clear message, never a made-up reply
- three made-up candidates get the right jobs in the right order, with no repeats and no broken filters
- the cost of each call adds up to the message, the conversation and the dashboard total

It needs the database from `docker compose up -d`.

## On a live site

These need a deployed site and real keys. The first has passed on the live site. The others are still to do.

| Command | What it does |
|---|---|
| `npm run smoke -- <url>` | Walks through the site as a new visitor: answers, sources, a refusal, privacy, jobs, two resumes, deletion |
| `npm run eval -- <url>` | Asks 40 questions: 25 the document answers, 10 it doesn't, 5 that try to trick it. Needs the site's `EVAL_SECRET` |
| `npm run eval:retrieval:gemini` | The 50 search questions again, with Gemini's embeddings |
| `npm run eval:jobs` | The portal's own order next to mine, for three made-up people |

Each one says so if it is talking to a stand-in. The results go into [release-evidence.md](release-evidence.md), including the failures.
