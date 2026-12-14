# SciPlan

An interactive website that teaches and enables students to plan clinical and
epidemiological research — step by step, from the research question through to
the statistical analysis plan — with a sample-size calculation and feasibility
check that follow the study design, a final AI review (Anthropic Claude), and a
generated study protocol.

Sign-in is required to use the site (Google, Microsoft, or the built-in admin
account). Administrators get a dashboard to manage users.

## The seven sections

The wizard is mostly **dropdown-driven** — students choose from sound, named
options rather than writing free text. Nothing in it is mandatory: every
question can be answered, drafted by the AI, or removed, and whole sections can
be skipped (see **Making the wizard your own** below).

1. **Research question** — discipline, question type, the building blocks of the
   question (PICO, or exposure / index test / phenomenon, depending on the type),
   and hypothesis framing.
2. **Literature search** — databases, links, pasted abstracts or full text, and
   the gap the study fills. The AI review checks the plan against this evidence.
3. **Study design** — one of 24 designs (below), data source, time structure,
   comparison group, allocation, randomization and blinding.
4. **Participants & setting** — setting, sites, eligibility criteria, how
   participants are selected and approached, consent, ethics approval and
   registration.
5. **Variables & definitions** — exposure or intervention, the primary outcome
   and its **type**, how and when it is measured, and confounders.
6. **Sample size & feasibility** — the calculation that fits the design and
   outcome, the number in each group, and whether that number can be reached.
7. **Statistical methods** — primary analysis, analysis population, adjustment,
   missing data, multiplicity and software.

### The questions follow the study design

Choosing a design changes what the rest of the wizard asks, what the groups are
called, which reporting guideline is named, and which sample-size calculation is
suggested. A diagnostic accuracy study is asked about its index test and
reference standard; a case-control study about where its controls come from; a
systematic review about its search and its risk-of-bias tool. Questions that do
not apply to the chosen design are not shown and are not sent to the AI.

| Group | Designs |
| --- | --- |
| Randomized trials | parallel groups, crossover, cluster, stepped-wedge, factorial |
| Non-randomized intervention studies | single-arm trial, non-randomized controlled study, before–after study, interrupted time series |
| Observational studies | prospective cohort, retrospective cohort, case-control, nested case-control or case-cohort, cross-sectional study or survey, self-controlled study, ecological study, case series |
| Tests, measurements and prediction | diagnostic accuracy, prediction model, reliability and agreement |
| Reviews, qualitative and preparatory studies | systematic review or meta-analysis, qualitative study, mixed-methods study, pilot or feasibility study |

The catalog is in `src/lib/designs.ts`; each design carries its reporting
guideline (SPIRIT and CONSORT with their extensions, STROBE, RECORD, STARD,
TRIPOD+AI, GRRAS, PRISMA-P, COREQ / SRQR, TREND, CARE).

### Sample size and feasibility

Section 6 works in three steps:

1. **Which calculation fits your study?** SciPlan suggests one from the design
   and the type of the primary outcome, and says why. Any other calculation can
   be chosen instead.
2. **How many do you need?** The inputs are asked in plain words, each with a
   note on where to find a defensible value, and an example can be loaded. The
   result shows the number **in each group**, both for the analysis and to
   recruit after allowing for dropout, a paragraph of wording for the protocol,
   and a table of how the number moves if the assumptions are wrong.
3. **Can you get that many?** For a study that recruits: sites × eligible people
   per month × the share who take part × the months available. For a study of
   existing records: the number of records available. The verdict says whether
   the target is reachable, what power the reachable sample would give, the
   smallest effect it could detect, and what could be changed to close the gap.

Designs that are not sized by a formula (qualitative and mixed-methods studies,
reviews, case series, interrupted time series, self-controlled studies and
reliability studies) get the considerations that apply to them instead of a
number. A pilot study is sized to estimate a feasibility measure, such as the
recruitment rate, with useful precision.

### Making the wizard your own

The seven sections are a starting point, not a fixed form:

- **Draft with AI** — every question has a *Draft* action that fills just that
  answer from the rest of the plan, and each section has a *Draft the N
  unanswered* action that answers its remaining questions in one consistent
  pass. Drafts are marked in the interface until the student accepts or undoes
  them, and for dropdowns the model can only pick options the wizard actually
  offers.
- **Remove a question** — anything irrelevant can be removed. Removed questions
  keep their answers (restoring is lossless), drop out of the progress count,
  and are named to the AI as deliberate omissions so the review doesn't flag
  them as gaps.
- **Skip a section** — the same, for a whole step.
- **Add your own question** — students can append their own short-answer or
  paragraph questions to any section; they are stored with the plan and sent to
  the AI like any other answer.

### Starting from a paper

A student planning a study like one they have read can upload the PDF of the
article, preprint or protocol (up to 20 MB) from the top of a plan, or with
**Start from a paper (PDF)** on the home page. The AI reads the document and
answers the questions that apply to its study; the student then changes what
their own study will do differently and generates the protocol as usual.

A reading is three requests about the same document, which is cached after the
first so that the later ones read it at a fraction of the cost:

1. **Framing.** The answers that decide what else is asked and which
   sample-size calculation fits (the kind of question, the design, the data
   source, the unit of allocation, the types of the outcome and exposure),
   with a citation, a working title, and the primary outcome and the two groups
   compared, which the next two requests are held to.
2. **The questions** that apply to that study, under the wording for its
   design, and
3. **the inputs of the sample-size calculator**, side by side with them.

A request whose reply fails part-way through is made once more (one that fails
before its reply begins has been retried by the SDK already). The questions are
asked a second time if the reply was cut short or brought further questions
into the plan, and the calculator's inputs again if the answers change which
calculation fits. A reading normally takes a minute or two and is stopped after
four and a half.

- Every answer arrives as a draft, marked **From the paper** or **Not in the
  paper — suggested**, until the student edits or accepts it. The marks are
  saved with the plan, which goes on saying how many are still to check.
- The sample-size calculator is set up with the numbers the paper gives: the
  assumptions of its own calculation or, failing those, what it observed. Each
  is listed above the calculator with where the paper gives it. The AI is told
  to use only numbers that are in the paper, every one is checked against what
  the calculator accepts, and the sample size itself is always worked out by
  the calculator, never by the AI. Nothing is guessed: a bare 0.3 for a
  percentage, which could be 0.3% or thirty per cent, is left out, and a
  significance level is used only with whether it is one- or two-sided where
  the comparison is made in one direction.
- A paper's ethics approval and registration are not copied into the plan:
  approval starts at "not yet submitted" and, for trials and reviews,
  registration at "planned". Where the student searched the literature is left
  for them to say.
- On a plan that already has answers, the student chooses between keeping them
  and filling only what is unanswered, or replacing them. The import can be
  undone as a whole, during the visit and across the plan's first save;
  answers the student has changed since are kept. A plan that is not saved
  yet cannot be saved while a paper is being read into it, since the first
  save moves it to a page of its own.
- For dropdowns the model can only pick options the wizard offers, as with
  *Draft with AI*.
- The PDF is sent to the AI for reading and is not stored; the answers drawn
  from it are saved with the plan. The server logs how long each request took
  and how many tokens it used, never anything from the document.
- The upload is not seen by the sign-in middleware, which would hold any
  request's body in memory before knowing who sent it. Its route checks
  sign-in, the account, the rate limit and the room for another reading before
  reading the upload, and reads no more than 20 MB and the plan sent with it.
  At most two papers are read at once for one person, and 48 MB of documents
  in all.

### Final AI review

The student never chats with the AI. After completing the steps, they submit on
the **Review & finalize** step and the site passes every selected option and
note to Claude, together with the sample-size calculation, the feasibility
check and a checklist for the chosen design. Claude **reviews the choices,
corrects anything inconsistent, and returns a finalized study with a summary**.

The AI is told not to recalculate sample sizes: the numbers come from the
calculator, and if a method or an input is wrong the review says which input to
change and asks the student to re-run the calculation.

### Generated protocol

Once the review is finished, **Generate the protocol** turns the finalized study
into the full protocol document a supervisor or ethics committee expects. Its
sections follow the reporting guideline for the design: a trial protocol has a
section on randomization, allocation concealment and blinding; a case-control
protocol one on bias; a diagnostic accuracy protocol one on test methods; a
review protocol one on the search strategy. The review page lists the sections
before the protocol is generated. The protocol can be copied, downloaded as
Markdown, or printed to PDF.

Both documents are written in the background, so the student can leave the
page. A document that is cut off, declined or empty is reported as an error and
nothing partial is saved; a job left running by a server restart is reported as
failed after 20 minutes so it can be started again. If the plan is edited after
the review, or the review is redone after the protocol, the page says that the
document is out of date.

## Statistics

The calculations live in `src/lib/stats` and run in the browser, so results
appear as the student types.

| Calculation | Method |
| --- | --- |
| Two groups — means | two-sample t-test, exact power from the noncentral t distribution; superiority, non-inferiority or equivalence |
| Two groups — proportions | chi-squared test with optional continuity correction; effect given as a percentage, relative risk or odds ratio; superiority, non-inferiority or equivalence |
| Two groups — time to an event | log-rank test, Schoenfeld's formula for the number of events, with recruitment and follow-up periods |
| Two groups — event rates | negative binomial model, with over-dispersion |
| Three or more groups — means | one-way ANOVA, exact power from the noncentral F distribution |
| Case-control study | odds ratio, with any number of controls per case |
| Before–after or crossover — means | paired t-test |
| Paired yes/no outcome, 1:1 matched case-control | McNemar's test |
| One group against a known value | one-sample t-test |
| Single-arm study against a benchmark | exact single-stage binomial design |
| Correlation | Fisher's z transformation |
| Multiple regression | F test for the variance explained |
| Prediction model, yes/no outcome | the criteria of Riley et al. (BMJ 2020) |
| Estimate a percentage or a mean | precision of a confidence interval, with finite-population correction and design effect |
| Diagnostic accuracy | Buderer's method for sensitivity and specificity |

On top of these: unequal allocation, several intervention arms against one
control (with an optional Bonferroni correction), a design effect for cluster
designs that allows for unequal cluster sizes and rounds up to whole clusters,
and an allowance for dropout applied as n ÷ (1 − dropout).

### How the numbers are checked

```bash
npm test
```

runs three kinds of check:

- **Reference software.** The distribution functions, the power functions and
  90 whole calculations are compared with values from SciPy and statsmodels,
  with Monte Carlo simulation of the actual test where those packages have no
  equivalent, and with exact enumeration for the binomial designs. The reference
  values are stored in `src/lib/stats/__fixtures__` and are regenerated with the
  scripts in `scripts/`:

  ```bash
  pip install scipy statsmodels
  python scripts/stats_reference_distributions.py
  python scripts/stats_reference_power.py
  python scripts/stats_reference_calculator.py
  ```

- **Published studies.** `src/lib/stats/published.test.ts` takes the inputs of
  26 sample-size statements in published protocols and papers (among them the
  DAPA-HF and DAPA-CKD trials) and checks what SciPlan returns for them. Where
  SciPlan's number differs from the paper's, the test names the reason.
- **The wizard's own logic.** Which questions each design gets, which
  calculation is suggested, what the AI is told, and what the browser may and
  may not change in a stored plan.

## Users & administration

- **Sign-in required**: Google, Microsoft (Entra ID), or the built-in
  administrator. Each is switched on by its own settings; none is on by default.
- **Administrators** are the addresses in `ADMIN_EMAILS`, once they sign in with
  Google or Microsoft, and the built-in administrator, who signs in with
  `ADMIN_USERNAME` (default `admin`) and `ADMIN_PASSWORD`.
- **Admin dashboard** (`/admin`): list users and how each one signs in,
  block/unblock (single or all), delete (single or all), and view any user's
  plans and summaries read-only.
- **Blocked users** can still sign in and view plans they already created, but
  cannot create, edit, or finalize new plans.

### How sign-in is protected

- **Nothing has a default.** The built-in administrator exists only while
  `ADMIN_PASSWORD` is set to a password of your own: at least 12 characters, and
  not the example password that older versions of this repository carried.
  Otherwise that sign-in does not exist and the username form is not shown.
  `ADMIN_EMAILS` is empty unless you set it.
- **A built-in administrator's session lasts only as long as its password.**
  Change or remove `ADMIN_PASSWORD` and every session opened with the old one
  ends at its next request. Restarting or redeploying with the same password
  signs nobody out.
- **Wrong passwords are limited** to five from one address in 15 minutes and 30
  from everywhere together; after that the form says how long to wait. A
  correct sign-in clears the count for its address. The password is compared in
  constant time. The price of the overall limit is that someone hammering the
  form can keep the username sign-in locked for as long as they keep at it;
  Google and Microsoft sign-in are not affected, which is a reason to set one
  of them up for yourself as well.
- **Accounts are not joined by email address.** If an address already has an
  account through one provider, signing in with the other is refused with an
  explanation instead of being attached to that account. Each person keeps
  signing in the way they first did; the admin dashboard shows which way that
  is.
- **An address in `ADMIN_EMAILS` becomes an administrator only when the provider
  vouches for it.** Google does when it reports the address as verified.
  Microsoft does when `AUTH_MICROSOFT_TENANT` is your own directory's tenant ID
  (the GUID, not a domain name), or when its token says the address's domain
  owner is verified.
  With `AUTH_MICROSOFT_TENANT=common`, or left empty, any Microsoft directory
  can sign in, and a directory's owner decides what address its accounts
  report — so name your own tenant if you can. Someone who is already an
  administrator stays one.
- **AI requests are limited per user**, administrators included: 40 drafts in
  10 minutes and 400 a day, 20 reviews an hour and 60 a day, the same for
  protocols, and 6 papers read in 10 minutes and 30 a day. Over a limit the
  wizard says when to try again; asking again while a review or protocol is
  already running is not counted. These cap what one account can spend, not
  what the site spends in total: set a monthly spend limit in the Anthropic
  Console for that.

The limits are counted in the server's memory, which suits the single instance
SciPlan runs as: they start again when the server restarts, and would need a
shared store if the app were ever run as several instances. The numbers are in
`src/lib/limits.ts`.

### Upgrading a site that relied on the old defaults

Earlier versions fell back to an administrator password and address written in
the source code. If your site never set its own:

1. Set `ADMIN_PASSWORD`, and `ADMIN_EMAILS` if you sign in with Google or
   Microsoft, in the host's variables **before** deploying this version. If you
   deploy first, nothing breaks, but the username sign-in stays switched off
   until the password is set.
2. Nothing needs doing about sessions opened with the published password.
   This version ends every built-in administrator session that was not opened
   with the current `ADMIN_PASSWORD`, so anyone who got in that way is signed
   out by the upgrade itself, and so are you: sign in again with the new
   password.
3. If Microsoft sign-in is on with `AUTH_MICROSOFT_TENANT=common` (or empty),
   look through `/admin` for administrators you do not recognise, and for
   anyone shown as signing in with both Google and Microsoft whom you do not
   expect to. Older versions made an administrator of any Microsoft account
   that reported a listed address, and attached a second provider to an
   existing account whenever the addresses matched. Neither is undone by
   upgrading, and the dashboard deliberately cannot change administrators: set
   the `role` back to `USER` in the `User` table, and delete the unwanted row
   from the `Account` table. Then set a new `AUTH_SECRET`. A session opened
   with Google or Microsoft keeps the role it was opened with, and a new
   secret signs everyone out so that the corrected roles take effect.

## Design

SciPlan is styled as a **lab notebook rather than a dashboard**: bone paper with
a faint printed grid, near-black ink, hairline rules, hard offset shadows, an
editorial serif for headings, monospaced micro-labels, and a single citron
highlighter used for progress, marks, and anything the AI drafted. The palette,
radii, shadows, and type stacks are defined once in `tailwind.config.ts` (the
stock Tailwind `slate`/`brand`/`emerald`/`red`/`amber` scales are redefined
there), with shared component classes in `src/app/globals.css`.

### The planning journey

Inside a plan, the seven sections and the final review are laid out as a
**journey**. A route map across the top shows every stop, how complete it is
and where the student stands; each stop opens with a banner in its own colour,
with its own emblem and paper texture; and beside the questions each stop draws
a **sketch from the student's own answers**, which fills in as they type:

| Stop | Colour | What is drawn from the answers |
| --- | --- | --- |
| Research question | indigo | the building blocks of the question, joined into one sentence that can be taken as the draft |
| Literature search | burgundy | an evidence shelf: sources searched, key papers, and the gap the study fills |
| Study design | blueprint blue | a schematic of the chosen design and a specification of the decisions that go with it; before a design is chosen, the designs that usually answer this kind of question |
| Participants & setting | plum | the path from setting to sample as a funnel, with ethics and registration as stamps |
| Variables & definitions | teal | a map from exposure to outcome with the factors that could distort the link |
| Sample size & feasibility | violet | the calculation, the number as people, and whether it is within reach |
| Statistical methods | olive | the path from data to answer, with the form the result will take |
| Review & finalize | ink and citron | the whole route looked back on, as the AI will read it |

The sketches only read the plan: they never change an answer unless the student
presses a button that says so, and they leave the stored data and the AI prompts
untouched. A figure that illustrates rather than shows the student's data says
so in the figure itself. Stage colours are CSS variables set by the
`.stage-<id>` classes in `src/app/globals.css` and read through the `step-*`
colours in `tailwind.config.ts`; small text is only ever set in a stage's `deep`
shade or in the neutral inks, and state (complete, feasible, to decide) is
never carried by hue alone: a shape, an icon, a fill or a word says it too. The
home page repeats the route in miniature on every plan card.

## Tech stack

- **Next.js 15** (App Router) + **React 19** + **TypeScript**
- **Tailwind CSS**
- **Prisma** + **PostgreSQL**
- **@anthropic-ai/sdk** (Claude `claude-opus-4-8`, streaming, adaptive thinking)

## Local development

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
#   - set DATABASE_URL to a local or hosted Postgres
#   - set AUTH_SECRET (openssl rand -base64 32)
#   - set ANTHROPIC_API_KEY (from https://console.anthropic.com)
#   - set ADMIN_PASSWORD to a password of your own, at least 12 characters
#     (there is no default: without it the username sign-in is switched off)
#   - optionally set AUTH_GOOGLE_* / AUTH_MICROSOFT_* for OAuth sign-in

# 3. Create the database schema
npm run db:push

# 4. Run the dev server
npm run dev
# open http://localhost:3000

# 5. Run the tests
npm test
```

Without OAuth credentials you sign in as the built-in administrator, with the
username `admin` and the `ADMIN_PASSWORD` you set. With neither configured the
sign-in page says that sign-in has not been set up. Without `ANTHROPIC_API_KEY`
the wizard, the sample-size calculator and
the feasibility check all work; the AI draft, review and protocol report that
AI is not configured.

## Deploying on Railway

1. Push this repo to GitHub.
2. In Railway, **New Project → Deploy from GitHub repo**, pick this repo.
3. Add a **PostgreSQL** plugin to the project.
4. In the web service **Variables**, set:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (reference the plugin)
   - `AUTH_SECRET` = a random secret (`openssl rand -base64 32`)
   - `ANTHROPIC_API_KEY` = your Claude API key
   - `ANTHROPIC_MODEL` = `claude-opus-4-8` (optional)
   - `ADMIN_PASSWORD` = a password of your own, at least 12 characters
     (`openssl rand -base64 24`). There is no default: leave it out and nobody
     can sign in with a username. `ADMIN_USERNAME` is optional (default `admin`).
   - `ADMIN_EMAILS` = the addresses that should be administrators when they
     sign in with Google or Microsoft (optional, comma-separated)
   - `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` (optional, for Google sign-in)
   - `AUTH_MICROSOFT_ID` / `AUTH_MICROSOFT_SECRET` / `AUTH_MICROSOFT_TENANT`
     (optional, for Microsoft sign-in; set the tenant to your own directory's
     tenant ID rather than `common` if you can)
5. Configure each OAuth provider's redirect URI to
   `https://YOUR_DOMAIN/api/auth/callback/<google|microsoft-entra-id>`.
6. Deploy. `railway.json` builds the app and runs `prisma db push` on start to
   sync the schema, then starts Next.js.

Set the variables before the first deploy: at least one way to sign in has to
be configured, or the sign-in page can only say that sign-in has not been set
up.

The schema sync on start never deletes data. If a later change to
`prisma/schema.prisma` would drop a column or a table, the start stops with
Prisma's warning instead of going ahead, and the previous deployment can be
restored from Railway while you decide. Apply such a change deliberately, by
running `npx prisma db push --accept-data-loss` against the production database
once you have checked what it removes, or by moving the project to Prisma
migrations.

Railway sets `PORT` automatically; `next start` reads it.

The review and the protocol run after the request that starts them has been
answered, which needs a server that keeps running (as on Railway). They are not
suited to a serverless host that stops the process once the response is sent.

## Project layout

```
prisma/schema.prisma      User / Account / Session / Plan models
scripts/                  Python scripts that regenerate the statistical reference values
src/auth.ts               Auth.js config (Google, Microsoft, built-in administrator)
src/auth.config.ts        Edge-safe auth config (used by the middleware)
src/middleware.ts         Gates every route behind sign-in (the paper upload checks it itself)
src/lib/admin.ts          Who is an administrator, and how long the built-in one's session lasts
src/lib/adminPassword.ts  When the built-in administrator is switched on; the password check
src/lib/rateLimit.ts      In-memory rate limiter
src/lib/limits.ts         The limits on wrong passwords and on AI requests
src/lib/steps.ts          The wizard: sections, questions, and which apply to which design
src/lib/designs.ts        The study designs, their group names and reporting guidelines
src/lib/stats/            Sample-size, power and feasibility calculations, with their tests
src/lib/planCalc.ts       Which calculation fits which design; what the AI is told about it
src/lib/journey.ts        What each stop's sketch reads from the plan (no React), with its tests
src/lib/planText.ts       The plan as text for the AI, and the fingerprints that detect edits
src/lib/designPrompts.ts  Review checklist and protocol outline for each kind of study
src/lib/anthropic.ts      Claude client + system prompts
src/lib/paperImport.ts    Starting from a paper: what is asked, and how a reading goes into the plan
src/lib/paperPrompts.ts   The requests made about a paper, word for word
src/lib/paperReader.ts    The order of those requests, and what becomes of the replies
src/lib/paperCalc.ts      The calculator's inputs as questions; the paper's numbers checked and applied
src/lib/aiJobs.ts         Runs the review and the protocol; turns failures into usable messages
src/lib/planStore.ts      Locked reads and writes of a stored plan
src/app/signin            Sign-in page (OAuth + admin login)
src/app/admin             Administrator dashboard
src/app/api/admin/users   Admin user management API
src/app/api/plans/[id]/finalize   Final AI review/finalization endpoint
src/app/api/plans/[id]/protocol   Full study-protocol generation
src/app/api/ai/fill       Draft one answer, or a whole section
src/app/api/ai/import     Read an uploaded paper (PDF) and answer the wizard from it
src/app/api/plans         Save / load / delete plans (per user)
src/components/Wizard.tsx  The step wizard + final review (client)
src/components/SampleSizePlanner.tsx  The sample-size and feasibility section (client)
src/components/PaperImport.tsx  The upload panel, and the note that follows an import (client)
src/components/journey/   The route map, stage banners and emblems, and one sketch per stop
```

> SciPlan is an educational aid, not a substitute for a supervisor,
> statistician, or ethics board.
