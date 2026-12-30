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

I didn't have a Gemini key, so I measured meaning with a small open model, multilingual-e5-small. The app uses Gemini Embedding 2, and I still have to repeat this with it. `npm run eval:retrieval` reruns the words part.

## Does the source check stop false claims?

| | False claims stopped | True claims let through |
|---|---|---|
| Claims I tuned it on | 52 of 53 | 102 of 110 |
| New claims, first run | 8 of 10 | 10 of 10 |

I fixed the two that got past, so that second set is no longer new. A review later found three more ways around the check, such as "Right, it's ₹15,000, not ₹20,060". Those are fixed too, and each has a test.

It still can't tell when a real quote is misunderstood. "6 months priority support" does not mean the mentorship lasts six months, but the numbers match. `npm run check:claims` lists every case it gets wrong.

## Does the whole thing work?

`npm test` runs the app against stand-ins for Gemini and the portal. Among other things it checks that:

- the same message sent 50 times at once is answered once
- 400 calls at once can't go over the daily spending cap
- one person can't open another person's chat
- a server that dies halfway doesn't lose the message
- with the portal down, older results are shown with their date

It needs the database from `docker compose up -d`.

## Not done yet

`npm run eval -- <url>` asks 40 questions on a running site: 25 the document answers, 10 it doesn't, and 5 that try to trick it. It needs a real Gemini key, and `EVAL_SECRET` set to the same value on both sides. The result will go here, including the failures.
