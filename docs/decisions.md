# Why it is built this way

### Five passages instead of the whole document

My first version put the entire Knowledge Base in every prompt. It's only about 4,600 words, and nothing could be missed. Alumnx's founder reviewed the design and asked why I was paying for 8,000 tokens per question. Fair point: caching would have hidden some of that cost, but not reliably.

Now two searches run, one on words and one on meaning, and the five passages they agree on most are sent. That is about 900 tokens. The risk is that a passage gets missed, so before the assistant says "I don't have that", it searches a second time. It skips this for a few things I know neither document covers, such as refunds.

There are 51 passages. They fit in memory, so I didn't add a vector database.

The search by meaning uses `gemini-embedding-001`. My submitted plan said Gemini Embedding 2, but that takes one text per request, and the hunt's key allows 30 requests a minute. The older model takes all 51 passages in one.

### Cutting the document at its own headings

Fixed-size chunks would have split the fee table and left a price without its plan. The document already has headings, so I cut there. A long table is split between rows and repeats its header.

### A small model everywhere

Every step runs on Gemini 3.1 Flash-Lite. Code checks its facts and does its arithmetic, so a bigger model would mostly cost more.

### Checking before sending

WhatsApp shows "typing…" and then a whole message. That gap is enough to check a reply before anyone sees it. With streaming, a wrong fee would already be on screen.

The assistant's refusals and greetings are written in code. They have nothing to quote, so there would be nothing to check them against.

### Resume matching is not up to the agent

The steps are the same every time, so there is nothing to decide. The score is 50 for skills, 25 for level, 15 for role and 10 for city. Those weights are a judgement, not something I measured.

- If a post doesn't state something, such as the level, that part is left out and the rest is scaled to 100. The card says so: "58 of 75 points is scaled to 77".
- If it names fewer than two skills, there is no score. Those jobs are listed separately, so they can't push out a job I could actually compare.
- If nothing reaches 60, the three closest are shown as near misses.
- "In Pune" and "only remote" are conditions. A job that doesn't say where it is doesn't count as Pune.

### One database and nothing else

My first version had fourteen tables. It had a job queue with leases, a separate budget table with a cleanup task, and a second copy of the job results. All of it worked, and none of it was needed at this size.

- **Background labels.** A turn that still needs a label is found by its own columns. If a server dies halfway, the turn is simply due again two minutes later.
- **Spending cap.** Every model call is a row that holds its worst case until the real cost is known. The cap is the sum of today's rows.
- **Follow-ups like "only remote ones".** The portal's answers are kept for an hour, so the same searches come back without asking again.

What I gave up: labels run one at a time, and the cap adds up a day's rows on every call. Both are fine for thousands of messages a day. Beyond that I would bring back a queue and a running total.

### The two documents disagree

The Knowledge Base says the hunt started on 28 December and interns are announced by 6 January. Alumnx's newer overview says 29 December and 7 January. Until they pick one, the assistant gives the Knowledge Base date first and then mentions the other. `npm run kb:build` reports when either document changes.

## Privacy

- A resume is read once and not stored. Phone numbers and emails are taken out, where they can be found, before Gemini sees the text. The portal never gets the resume, only job titles, skills and years.
- The portal also has a `post_job` tool that publishes a real listing. It isn't offered to the model, and every outgoing request is checked for it as well.
- "Delete my data" removes chats, ratings and the profile. The cost of each call is kept, without a link to anyone.
- Logs hold IDs, times and error codes, not messages.
