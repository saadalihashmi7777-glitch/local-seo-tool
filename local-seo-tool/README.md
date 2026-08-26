# Local SEO Optimizer

A single-user local SEO tool that runs on your own machine. It pulls the live
Google map pack, **crawls your actual page**, sweeps directories for NAP
consistency, checks the competitor backlink gap, and turns all of it into a
ranked action plan with copy you can paste.

No accounts, no Stripe, no multi-tenant database. One SQLite file next to the
project.

```bash
npm install
cp .env.local.example .env.local    # add your Anthropic key
npm run dev                         # http://localhost:3000
```

It ships with `SERP_PROVIDER=mock`, so you can click through the whole thing
before spending a single API credit.

---

## What it actually measures

The important design decision: **facts are measured, not generated.** The model
never invents a finding — it interprets observations that came from a crawler,
a SERP API and a set of deterministic rules. That is what separates "add a
title tag" from "your title is 71 characters, contains no city, and reads
*Home | Ironclad*".

| Module | Source | What you get |
| --- | --- | --- |
| **Map pack** | SerpApi / DataForSEO | Top 3 competitors with ratings, review counts, categories, service options |
| **On-page** | Live crawl of your URL | Title, meta, headings, word count, JSON-LD validity, keyword and city placement, NAP on page, images, links, sitemap/robots |
| **Off-page — citations** | 2 SERP queries | Coverage across 20 directories, phone and name mismatches between listings |
| **Off-page — backlinks** | DataForSEO Backlinks (opt-in) | Referring-domain deficit and domains linking to 2+ competitors but not you |
| **Entity consistency** | Everything above | Whether your name, phone, category and domain agree across your input, your page, your schema, the map pack and your listings |
| **Reviews** | Map pack + your own history | Gap to pack median and leader, and **review velocity** once you have two runs |
| **Answer engines (AEO)** | SERP + your crawl | Intent-classified query set, People Also Ask mining, question coverage, and whether your opening is liftable |
| **AI visibility (GEO)** | AI Overview, Claude, Perplexity, ChatGPT (opt-in) | Sampled **mention rate**, competitor share of voice, and the sources those answers cite |
| **Schema** | Generated in code | Valid `LocalBusiness` JSON-LD with the right subtype, parsed hours and normalised phone |
| **Action plan** | Claude | Ranked actions, GMB plan, on-page copy, answer blocks, link targets |

### What this tool deliberately does NOT check

Most "AEO checklists" you'll find are recommending things that stopped working.
Each of these was verified against Google's current documentation before being
left out:

| Practice | Why it's absent |
| --- | --- |
| **FAQPage markup** | FAQ rich results stopped appearing in Google Search on **7 May 2026**; the documentation was deleted on 15 June 2026. The markup is inert. |
| **HowTo markup** | Deprecated August 2023, documentation removed. |
| **speakable** | Still beta, US-only, restricted to news publishers. A local business isn't eligible. |
| **Schema "for AI Overviews"** | Google's AI optimization guide (July 2026): *"Structured data isn't required for generative AI search, and there's no special schema.org markup you need."* |
| **Self-serving `aggregateRating`** | Google restricts review markup to sites reviewing **other** businesses. The tool flags this as a problem if it finds it on your page. |
| **llms.txt** | No major AI vendor has confirmed reading it. An Ahrefs study of 137,210 domains found 97% of published files got zero fetches. Someone published a joke `cats.txt` standard that passed all four "proofs" people cite for llms.txt. |
| **"Voice search optimization"** | The "featured snippet = voice answer" heuristic is a 2018 artifact. Google Assistant is being replaced by Gemini on a permanent one-way switch, Gemini's sourcing is undocumented, and Search Console has never reported voice as a surface — so there's no measurement path. For local voice queries the real lever is Google Business Profile data quality, which the GMB module already covers. |

The model prompt carries these as explicit prohibitions, so the generated plan
won't quietly reintroduce them.

### What the evidence actually supports

Whitespark's study of 540 local queries found the intent split matters far more
than any single tactic:

- Pure local intent (*"plumber near me"*) triggers an AI Overview only **~15%** of the time — these still mostly return a map pack.
- Informational (*"how long does an eye exam take"*): **~92%**.
- Hybrid (*"average cost of dental implants in Phoenix"*): **~97%**.

And in Houston plumber AI Overviews, **~60% of citations went to third parties**
— Reddit, Yelp, Thumbtack — rather than to local businesses' own sites. Kevin
Indig's analysis of 1.2M ChatGPT responses put **44.2%** of cited passages in
the first 30% of a page.

So the AEO module scores your query set by intent, mines the questions Google
already shows, checks whether your page answers them, and weighs your opening
third heavily. The AI visibility module treats citations as an off-page
problem, because that's where the leverage is.

### Review velocity

A single SERP snapshot cannot tell you how fast anyone is gaining reviews. Two
can. Every run stores a per-competitor review snapshot, so the second audit of
the same keyword and city shows who is pulling away from you and by how much
per month. Run it weekly and it becomes a trend line; the saved-audit page
draws a sparkline of your overall score across every run.

---

## Configuration

Everything lives in `.env.local`. Only `ANTHROPIC_API_KEY` is strictly
required.

| Variable | Purpose |
| --- | --- |
| `ANTHROPIC_API_KEY` | Required. |
| `ANTHROPIC_MODEL` | Defaults to `claude-sonnet-4-5`. Any current model id works. |
| `SERP_PROVIDER` | `mock` (default), `serpapi`, or `dataforseo`. |
| `SERPAPI_KEY` | For `SERP_PROVIDER=serpapi`. |
| `DATAFORSEO_LOGIN` / `DATAFORSEO_PASSWORD` | For `dataforseo`, and for backlinks with any provider. |
| `ENABLE_BACKLINKS` | `true` turns on the paid backlink gap module. Off by default. |
| `ENABLE_AI_VISIBILITY` | `true` turns on the AI visibility module. Off by default — it's the only one whose cost multiplies by the sample count. |
| `AI_VISIBILITY_SAMPLES` | Draws per prompt per surface. Default 3. |
| `PERPLEXITY_API_KEY` / `OPENAI_API_KEY` | Optional. A surface without a key is skipped and reported as skipped. |
| `AI_VISIBILITY_SKIP_AI_OVERVIEW` | `true` saves SERP credits by skipping the AI Overview surface. |
| `CRAWLER_USER_AGENT` | How the crawler identifies itself. |
| `DATABASE_PATH` | Defaults to `data/local-seo.db`. |

### Cost per audit

Base run:

- **SerpApi:** 5 searches — 1 map pack, 2 citation queries, 2 People Also Ask queries.
- **DataForSEO:** the same 5, plus 2 calls per analysed domain if backlinks are on (up to 4 domains).
- **Anthropic:** one Sonnet call, roughly 6–12k input tokens and up to 8k output.

With `ENABLE_AI_VISIBILITY=true`, at the default 3 samples across 5 prompts:

| Surface | Calls | Published rate | Approx |
| --- | --- | --- | --- |
| Google AI Overview | 5 (1 sample each) | SERP credit | ~$0.03 |
| Claude web search | 15 | $10 / 1k searches | ~$0.15 |
| ChatGPT web search | 15 | $10 / 1k searches | ~$0.15 |
| Perplexity | 15 | $2.50 / 1k searches | ~$0.04 |

Roughly **$0.35–0.40 per audit** in search fees, plus tokens. The report shows a
live estimate. Drop `AI_VISIBILITY_SAMPLES` to 1, or skip surfaces by leaving
their keys unset, to cut it.

Note on AI Overview credits: SerpApi lazy-loads some overviews behind a
short-lived `page_token`, so a single query can consume two search credits. The
adapter fires the follow-up immediately because the token expires in about a
minute.

The citation sweep deliberately uses two broad queries and matches domains
locally, rather than one query per directory. Adding directories to the list in
`lib/citations.ts` is therefore free.

---

## Layout

```
app/
  page.tsx                     Dashboard: form + live results
  history/page.tsx             Past audits
  audit/[id]/page.tsx          A saved audit, with a score sparkline
  api/audit/route.ts           The pipeline, streamed as server-sent events
  api/audits/route.ts          List history
  api/audits/[id]/route.ts     Fetch / delete one audit
components/
  AuditForm.tsx                Form + SSE progress reader
  AuditResults.tsx             Tab shell, overview, score breakdown
  LocalPackPanel.tsx           Competitors, review gap, velocity table
  OnPagePanel.tsx              Crawl output and signal checklist
  OffPagePanel.tsx             Citation table and backlink gap
  GmbPanel.tsx                 Categories, description, posts, Q&A
  ContentPanel.tsx             Copy blocks and the JSON-LD
  AeoPanel.tsx                 Query intent, question coverage, answer readiness
  AiVisibilityPanel.tsx        Mention rates, share of voice, cited sources
lib/
  audit.ts                     Orchestrator — the whole pipeline
  serp/                        Provider interface + serpapi / dataforseo / mock
  aiVisibility/                Surface interface + aiOverview / claude / perplexity / openai / mock
  crawler.ts                   Fetch and parse; produces on-page findings
  citations.ts                 Directory sweep and NAP mismatch detection
  backlinks.ts                 DataForSEO backlink gap
  entity.ts                    Cross-source consistency of name, phone, category, domain
  aeo.ts                       Intent query set, PAA mining, question coverage
  reviews.ts                   Review gap and velocity
  nap.ts                       Phone / address / name normalisation
  scoring.ts                   Deterministic scoring
  schema.ts                    JSON-LD builder
  anthropic.ts                 Prompt + forced-tool structured output
  db.ts                        SQLite persistence
  exportMarkdown.ts            Report download
scripts/smoke.ts               Offline end-to-end test
```

---

## Notes on the implementation

**Structured output is a forced tool call, not `JSON.parse` on prose.** Asking
for "valid JSON only" in a system prompt works until the day it doesn't, and
then it throws inside your route. `tool_choice: { type: "tool" }` makes the
response parseable by construction.

**Scores are computed in code.** A model asked to score something out of 100
gives a different answer for identical input on a different day, which would
make tracking progress over time meaningless. Every point comes from a rule in
`lib/scoring.ts`, and the Overview tab can show you all ~40 checks and what
each one earned.

**Schema is generated, not written.** JSON-LD is code — one hallucinated
property and Google discards the block silently. The template can only emit
valid output. The model contributes the description and service list, where a
mistake is a wording problem rather than a parse error.

**Every stage fails independently.** A SERP outage still gives you the on-page
audit. A missing Anthropic key still gives you every measured finding and a
valid schema block. Failures surface as warnings on the result, not as a 500.

**The run streams.** A full audit makes 3–4 external calls and takes 20–60
seconds. The route emits server-sent events so you can watch each stage land
instead of staring at a spinner.

**Unmeasured is not zero.** If you skip the website URL, the on-page and AEO
pillars are stored as `NULL` and displayed as `—`, and the overall score
renormalises across the pillars that did run. Without a crawl every question is
trivially "uncovered", so scoring AEO would report a 0 for something that was
never checked.

**AI visibility is a rate, never a yes/no.** These systems are
non-deterministic — the same question can name different businesses on
consecutive runs. Every prompt is sampled repeatedly and reported as a mention
rate over successful samples, alongside competitor share of voice, because "you
33%" means nothing without "them 100%". Google AI Overview is the exception at
one sample: it's a server-side artifact rather than a fresh generation, so
repeat fetches mostly cost credits.

---

## Verifying it works

```bash
npm run smoke
```

Spins up a local HTTP server with a deliberately flawed page, runs the entire
pipeline against it using offline fixtures, and asserts ~78 things: that the
wrong phone number is caught and surfaces as an entity inconsistency, that
broken JSON-LD is detected, that the generated schema parses and picks the
`Plumber` subtype, that a back-dated snapshot produces the right review
velocity, that AI Overview is sampled once while LLM surfaces are sampled three
times, that a mention rate lands strictly between 0 and 1 rather than
collapsing to a boolean, that unmeasured pillars persist as `NULL`, that an old
database migrates without cascade-deleting its velocity snapshots, and — as a
guard against regression — that no finding ever recommends FAQPage, speakable
or llms.txt. No keys, no credits, no network.

`npm run typecheck` and `npm run build` should both be clean.

---

## Troubleshooting

**Windows.** The `smoke` script needs an environment variable set before Node
starts, which `cmd` and PowerShell do not support in POSIX inline form. It runs
through `cross-env`, so `npm run smoke` works the same on Windows, macOS and
Linux. If you see `'NODE_OPTIONS' is not recognized as an internal or external
command`, you are on an older copy of this project — update `package.json` to:

```json
"smoke": "cross-env NODE_OPTIONS=--conditions=react-server tsx scripts/smoke.ts"
```

and run `npm install --save-dev cross-env`.

**`better-sqlite3` fails to install.** It is a native module. npm normally
downloads a prebuilt binary, but if none matches your Node version it compiles
from source and needs a C++ toolchain — on Windows that means the "Desktop
development with C++" workload from Visual Studio Build Tools. The simplest fix
is usually to move to an LTS Node version (22.x) where prebuilds exist, rather
than installing a compiler.

**The database is locked.** SQLite in WAL mode tolerates concurrent readers but
one writer. If you have `npm run dev` and `npm run smoke` running at once they
will contend; the smoke test uses its own database file to avoid this.

## Caveats worth knowing

- **The citation sweep reads search snippets, not listings.** It reliably
  answers "does a listing exist" and "is Google showing a phone number that
  disagrees with yours". It cannot audit a field the snippet does not display,
  and a directory marked *not found* may have a listing that simply did not
  rank for those two queries. Treat it as a prompt to check, not a verdict.
- **Response time is measured from your machine**, so it reflects your
  connection as much as your server.
- **The crawler fetches one page.** It does not render JavaScript, so a page
  that builds its content client-side will look thin to it — the same way it
  can look thin to a crawler that does not wait for hydration.
- **AI visibility measures the API, not the app.** ChatGPT's API answers differ
  from what the consumer app shows a customer, so treat those numbers as
  indicative rather than as a screenshot of someone's screen.
- **Small samples are small.** Three draws separates "always" from "never" and
  little else. Do not read a move from 33% to 66% as a trend; read it as noise
  until the history says otherwise.
- **Google AI Overviews are English-only** and limited to a set of countries
  neither SERP provider enumerates, so this returns nothing in many locales.
- **Only the AI plan and the live LLM surfaces are untestable offline.**
  `npm run smoke` covers every other module against fixtures. The Anthropic,
  Perplexity and OpenAI calls need real keys.
- Local SEO advice is not a ranking guarantee, and the tool deliberately does
  not promise timelines.
