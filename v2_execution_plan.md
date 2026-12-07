# V2 execution plan

**What this is:** the step-by-step plan for building V2 (`architecture.md` is the design; this file is the order of work). **One phase per session.** Each session starts with the session prompt in section 3, works on one phase only, and ends by updating this file (status table and session log) in its last commit.

**Last updated:** 7 Dec 2026 · **Current phase:** P8 (code done; push and production check next)

---

## 1. Status

Update this table in the commit that finishes a phase. Only one phase is "In progress" at a time.

| Phase | Name | Status | Finished (commit) |
|---|---|---|---|
| P0 | Foundations: tag V1, dependencies with zero audit warnings, Zod 4 | Done | 4 Dec 2026 (`e2873d1`) |
| P1 | Safety net: committed smoke tests, run in CI; unused V1 routes removed | Done | 4 Dec 2026 |
| P2 | Database expand: new tables and columns, lessons from videos, V1 builder writes lessons | Done | 4 Dec 2026 (`0fc07c9`) |
| P3 | Database functions: items, per-question checks, points, new question types, partial credit | Done | 4 Dec 2026 (`d2a9bab`) |
| P4 | File storage: buckets, server variables, signed URLs | Done | 4 Dec 2026 (`b4cce78`) |
| P5 | Learner API (additive): items, checks, points, new types | Done | 4 Dec 2026 (`4d6a8f3`) |
| P6 | Learner screens switch to V2 | Done | 4 Dec 2026 (`1bd3a08`) |
| P7 | Admin API (additive): builder, uploads, preview, publish checks, results | Done | 4 Dec 2026 (`0eb6d4a`) |
| P8 | Admin screens switch to V2: Manage courses, Create course, results | In progress (code done) | |
| P9 | Clean-up: remove V1 paths, docs rewritten, full regression | Not started | |
| P10 | Pilot content and launch: the real course, clearing test data, test round | Not started | |

---

## 2. Decisions locked for V2 (don't reopen without the team)

Decided with Darshan, 1–3 Dec 2026. The full design is `architecture.md`; these are the points that shape the build.

| Area | Decision |
|---|---|
| Release | **V2 is the pilot.** No separate pilot after V2 |
| Branching | **Build straight on `main`**, one phase at a time, each push leaving the live site fully working (section 4). Nothing is deleted before V2 is built (the old branch `claude/charming-ramanujan-tuqr83` stays) |
| V1 freeze | No new V1 features during the build; only fixes |
| Dependencies | Zod 4; **`npm audit` shows 0 warnings** in the API and `web/` at the end of every phase |
| Wording | "Level" in the database, API and code; "Module" on every screen |
| Items | Video (YouTube link, 80% watched), slides (PDF, 15 MB), document (PDF, 5 MB), reading (plain text), link. Non-video items: opened, then Mark as done. No minimum time, no "every slide viewed" |
| Question types | Single, multiple, true/false, scenario (no branching), match pairs, order the steps, fill the blank. No hints, no quick check |
| Module quiz | One question at a time; fix and re-check until right; cleared when every question is right; per-part feedback, never the correct answer |
| Final test | One attempt, no checking, score only; partial credit for match pairs and order the steps |
| Points | Video 10, other item 5, question right first check 10 / later 5, module +20, final test = score %, course +50. Ranks: Starter 0, Learner 100, Contributor 300, Achiever 600, Expert 1000. Values may change later (management) |
| Not in V2 | Leaderboards, leagues, streaks; uploaded videos; Word/PowerPoint; more categories than Communication; manager role; emails; retakes |
| Builder | 4 steps (Basics, Modules & content, Quizzes & final test, Review & publish); drag and drop with `@dnd-kit`; remembers the furthest step; Preview as learner; Import questions with type tags (`architecture.md` 9.14) |
| Files | Private Supabase Storage buckets, signed URLs only |
| V1 quiz tries | Not converted. During the build, a module counts as cleared if either V2 checks or a V1 passed try say so; P9 removes the V1 part |
| Smoke tests | Committed, run locally and in CI (P1, `tests/smoke/`) |
| Hosting | Vercel Hobby (internal tool, not commercial) |
| Database pausing | Unpaused by hand when it happens |
| After the pilot | Clearing all test data, turning test sign-in off everywhere, WorkOS Production keys, WorkOS DPA. **Before** that: once one proper V2 test course exists (P10), remind Darshan to clear the old test courses |

---

## 3. Session prompt (paste this to start every session)

> Continue the V2 build of the internal assessment tool. Read `AGENTS.md`, then `v2_execution_plan.md` sections 1–5, then the phase **P_** section and the `architecture.md` sections it lists. Work only on phase **P_**. Before writing code, tell me in a few lines what this phase will change, anything that differs from the plan, and anything you need from me. Follow the phase's steps and checks. Ask before any change to hosted Supabase or Vercel. At the end, update this plan's status table and session log, and ask me who is committing and whether to push.

Fill in the phase number (for example P0). If the previous phase isn't "Done" in the status table, the session stops and says so.

---

## 4. How every phase works (safe building on `main`)

### 4.1 Rules
1. **Every push leaves the live site fully working**, for V1 screens and for whatever V2 parts are live. If a phase can't be split safely, stop and ask.
2. **Database changes in three moves:** expand (add only), switch (code uses the new parts), clean up (remove old parts later, never in the same push). Code pushed before a migration is applied must work with both the old and the new schema. So a migration and the code that needs it never share a push: push and apply the migration first (`AGENTS.md` hard rule 15; P2 broke this, see the session log).
3. **Migrations:** a new file per change, never an edit to a committed one. Applied to Supabase only after the commit is pushed, from an up-to-date `main`, with the person's OK, and after the backup in 4.4.
4. **New screens sit beside the old ones** until they are complete; the menu or route switches in one push.
5. **Learner responses never contain the answer key** in any form (AGENTS.md rule 6). Every new learner endpoint gets a smoke-test assertion for this.
6. Stay inside the phase. A problem that belongs to another phase goes into the session log, not into this phase's code.

### 4.2 Start of session
1. `git status` (leave other people's changes alone and mention them), `git fetch origin main`, `git pull --rebase origin main` if `main` moved.
2. Read the status table and the **last session log entry**. Confirm the previous phase is Done.
3. Set up locally (4.5), then run the full check list (4.3) **before** changing anything, so problems already on `main` are known.

### 4.3 Checks (run before every commit, all must pass)
| Check | Command |
|---|---|
| API typecheck, lint | `npm run typecheck && npm run lint` (repo root) |
| Web typecheck, lint, build | `cd web && npm run typecheck && npm run lint && npm run build` |
| Audit, both | `npm audit` and `cd web && npm audit`: **0 vulnerabilities** |
| Database | Fresh Postgres: `scripts/ci-supabase-roles.sql`, every migration in order, `scripts/check-rls.sql`, every `supabase/tests/*.sql`, `supabase/seed.sql` |
| Smoke tests (from P1) | `DATABASE_URL=<local Postgres URL> npm run test:smoke` (repo root; `AGENTS.md` section 8). In cloud sessions: `DATABASE_URL=postgres://postgres@localhost:54329/postgres` |
| By hand, locally | Run the API and site with test sign-in and click through the flows the phase touches, as a learner and as an admin, on desktop and phone width |

After pushing: CI green on the commit, the Vercel deployment Ready, `GET /api/health` returns `ok: true`, then the phase's "person checks on production" list (the agent can't sign in to production; a person does these).

### 4.4 Hosted changes (ask every time)
- **Before applying a migration:** copy the tables it changes into a private backup schema, for example `create schema if not exists backup_p2; create table backup_p2.questions as table public.questions;`. Revoke all on that schema from `anon` and `authenticated`. Drop the backup schema in the next phase once everything is fine.
- **Apply** through the Supabase connector (never `supabase db push`). Then check: `list_migrations` shows it, the security advisor has no new warnings beyond "RLS enabled, no policy", V1 pages still load.
- **Vercel variables and Storage buckets** are set by a person (P4); the agent says exactly what to set.
- **Rollback:** code with Vercel's instant rollback (with the person's OK); database with a new migration, or by restoring from the backup schema.

### 4.5 Local setup (fresh cloud containers)
- `npm ci` at the root and in `web/`.
- Postgres: Docker has no daemon in cloud sessions and `initdb` refuses to run as root, so run Postgres 16 as the `postgres` user in its home folder:
  ```bash
  mkdir -p /home/postgres && chown postgres /home/postgres
  B=/usr/lib/postgresql/16/bin; D=/home/postgres/pgtest
  su postgres -c "rm -rf $D && $B/initdb -D $D/data -U postgres --auth=trust >/dev/null && $B/pg_ctl -D $D/data -o '-p 54329 -k $D' -l $D/log start"
  export PGHOST=$D PGPORT=54329 PGUSER=postgres PGDATABASE=postgres
  ```
  CI and Supabase use Postgres 17; anything version-sensitive is confirmed by CI.
- `.env` for the local API (copy `.env.example`): `DATABASE_URL=postgres://postgres@localhost:54329/postgres` (Postgres also listens on localhost), `TEST_SIGNIN=on`, `ALLOWED_EMAIL_DOMAINS=transfunnel.com`, `APP_BASE_URL=http://localhost:5173`. Never commit `.env`.
- Run: `npm run dev:api` (port 8787) and `cd web && npm run dev` (port 5173); sign in with Test sign-in as `darshanj@transfunnel.com` (admin in the seed) or any `@transfunnel.com` learner.
- Playwright and Chromium are pre-installed in cloud sessions for browser checks (`require('playwright')`); use them for the by-hand checks when no person is clicking.

### 4.6 End of session
1. All checks pass; `progress.md` gets its V2-log row (naming the phase); this file gets its status update and a session log entry (section 6).
2. `architecture.md`: remove the phase's rows from 0.3 when the phase ships; fix any section that now says something untrue.
3. Ask who is committing and whether to push (AGENTS.md section 6). After a push: CI, deploy, health, then tell the person the production checks to do.
4. Hosted migration (if the phase has one): after the push, ask, back up, apply, check.

---

## 5. Where we started (verified 3 Dec 2026)

- `main` at `bc32b60`, CI green, production deploy Ready, Supabase active (Postgres 17) with the 5 committed migrations applied.
- All checks pass locally: API and web typecheck, lint and build; migrations, RLS check, function tests, seed.
- `npm audit`: 11 warnings in the API (1 critical `cross-spawn`, 1 high Zod 3, 9 moderate: Hono, `@hono/node-server`, lint packages) and 11 in `web/` (1 critical `cross-spawn`, 2 high React Router 7.6, 8 moderate: Vite, lint packages). **A trial on a scratch copy** (in-range updates plus `zod@4`) gave **0 warnings in both** with typecheck, lint and build passing and no code changes; runtime behaviour of Zod 4 still has to be checked.
- Live data is test data only: 4 users (1 admin), 5 courses (3 published, 1 draft, 1 archived), 9 levels, 8 videos, 50 questions (49 single, 1 multiple), 4 enrollments, 13 level-quiz tries, 2 final tests.
- Vercel: one harmless runtime warning in 7 days ("TimeoutNegativeWarning" from the `postgres` driver 3.4.5 just after the database was unpaused).
- Not committed by design: there are no automated tests for the API or screens (only the database functions); the 16 Nov regression scripts were temporary and are gone.
- Unused V1 code: `PUT /admin/courses/:id/videos` and `PUT /admin/courses/:id/questions` (no screen calls them; `saveVideos`/`saveQuestions` in `web/src/api/adminApi.ts`).
- Things V2 touches that are easy to miss: course list and results counts (videos, levels), duplicate (copies levels and videos only), publish checks, CSV columns, the report's `score_points`/`max_points` (become decimals), `enrollments.status = 'videos_done'` (now "all items done").

---

## 6. Session log

Newest first. One entry per session: date, phase, who, what was done, what differs from the plan, open issues for the next session.

| Date | Phase | Who | Done | Differs from plan / open issues |
|---|---|---|---|---|
| 2026-12-07 | P8 | Darshan | **Code (several commits, one push).** **API:** `GET /admin/courses/:id/publish-check` (agreed 7 Dec): the publish checks without publishing, `{ checks, problems }` exactly as `POST /publish` would answer, drafts only (409 `not_draft`), in a read-only transaction, nothing logged; `publish.ts` shares one `publishProblems` between the two (`architecture.md` 7.3). Smoke tests: the dry run equals the publish 422 for the 25-problem course and the V1 course, is empty before the full course publishes, 409 after, 404 for an unknown course, 403 for learners; a mutation (always empty) failed 2 tests. **Web:** `@dnd-kit/core`, `/sortable`, `/utilities` added (audit 0). Manage courses (`/admin`): tiles, All / Published / Drafts / Archived tabs with counts, search, modules, items, questions, enrolled, completed, average score, **Continue building** ("Draft · step N of 4") or **Results**. Create course (`/admin/create`): Blank, Copy a course, Paste an outline. Builder (`/admin/courses/:id/build?step=1…4`, `pages/admin/builder/`): left rail of the 4 steps (free to move, `build_step` raised when a later step is opened), Preview as learner and Save draft always visible, unsaved-changes warning; step 1 title, outcome, due date, cover (shrunk in the browser to 1600 px JPEG, uploaded straight to Storage); step 2 outline with + Add module, module title, goal, move up/down, remove, items with type, source, "done when" and points, drag to reorder (mouse, touch, keyboard), "⋯" menu with Move to module… and Remove, add Video (checked, length read from YouTube or typed), Slides and Document (PDF upload), Reading, Link; step 3 every module quiz and the final test, questions dragged to reorder, a type picker and an editor for each of the seven types with a learner preview and Check, **Import questions** with type tags (9.14, `parseImport.ts` rewritten) and **Copy format guide**; step 4 pass mark, summary, the checks from the dry-run route with "Fix in step N" links that open the module, item or question, Publish. Preview as learner (`/admin/courses/:id/preview`): every item opens, quiz and final-test questions as learners see them, checked in the browser with the admin's key. Published or archived course (`/admin/courses/:id`): read-only summary, pass mark, Results & assign, Preview, Duplicate as new draft, Archive; a draft there opens the builder. Results: modules cleared and items done per person, modules with cleared and % right first time, module-quiz questions right first time, final-test questions fully right and average credit. Report: items per module with opened and done dates, module cleared dates, each quiz question's checks and right first time, final-test answers for every type with partial credit. Navigation: Create course, Manage courses, Users after a divider. **The V1 `CourseEditor` route is gone** (its code stays until P9; `parseQuestions` keeps it compiling). Every admin screen says "Module". All 4.3 checks pass (65 smoke tests, audit 0 in both). **By hand** in Chromium with the API on a separate local database, a local Storage stand-in the browser uploads to, and YouTube's check answered locally: created a course from an outline, uploaded a cover (stored 1600×800 JPEG), added a reading, link, video (length typed, since YouTube is blocked here), document and slides, reordered by keyboard drag, moved an item to module 2, Save was refused while the video had no length; added all seven types in the editor (preview Check right), imported 4 and 5 questions (a bad tag listed and left out), Review showed ready, published; summary, preview (Check right for single choice and match pairs), assigned a learner, results and report after two items done; a broken draft listed 3 problems and "Fix in step 2" opened the link item; a copy of the V1 sample course opened with its videos and questions; phone width (390) has no sideways scroll on Manage courses, the builder and results; no console errors apart from the cover `<img>` under test sign-in (401, a header an image can't send) and YouTube being blocked | **Differs:** the dry-run route is new (agreed). No mockups are in the repo, so the screens follow `architecture.md` 8 and 9.13–9.14. Items can only be saved complete (the API needs a title, a video length, an uploaded PDF and an `http(s)` link), so Save draft lists what to fix first; empty options, pairs, steps and accepted answers are dropped on save. Pass mark edits on step 4 must be saved before the checks run and Publish is offered. A builder save replaces the path, so ids change and problems link by the latest saved ids. **Not checked locally:** cover images and PDF views through the cookie (test sign-in can't send its header from `<img>`/iframes), the YouTube player and length read. **After the push:** CI, deploy Ready, health; production check (person): build a small course with every item kind and question type, preview it, publish it, assign it, take it as a learner, check results and CSV |
| 2026-12-04 | P7 | Darshan | **Code.** `server/admin/course.ts` (shared: lock a course; `loadCourse` with each module's goal and items, options with `match_text`, `category`, `cover_path`, `has_cover`, `build_step`; the V1 `videos` fields kept). `server/admin/routes/content.ts`: `PUT /admin/courses/:id/content` takes the V1 `{ levels }` body (unchanged) or the V2 `{ modules }` body: every item kind, all seven question types stored as in 9.10 (true/false normalised to True/False, accepted blanks `is_correct`, steps in order, pairs with `match_text`); drafts may be incomplete; PDF paths must be this course's uploads or already in the course (422 `file_not_in_course`); a V2 save sets `build_step` to at least 2. `server/admin/routes/publish.ts`: the 9.13 checks for V2 content, each problem `{ message, step, level_id, item_id, question_id }` (videos embeddable, PDFs actually in their bucket, readings not empty, links valid, module titles, items, quiz 3–10, final 5–40, every type's rules); V1 content keeps its V1 checks and string messages. `courses.ts`: `POST` with `outline` (default module now "Module 1"), `PUT` with only the fields sent changing (category, cover checked against the course, `build_step` never down), `GET /admin/courses` with `summary`, `build_step`, level and item counts, cover; `GET /admin/courses/:id/preview` (learner shape, any status, all unlocked, no key, readings, links and `file_url`s); duplicate copies goals, every item kind, file paths, cover, category, `build_step` and `match_text`. `files.ts`: the view route also serves files the course refers to (a copy's shared files), as the P4 log asked. `tracking.ts`: tracking `items_done`, `items_total`, `levels_cleared`; head item and module counts; stats `items_done`, per module `cleared` and `first_time_pct`, `level_questions` first-time rates, final questions `avg_credit_pct`; report `items` (opened and done dates), per module `cleared`, `cleared_at` and each question's checks and right first time, answers with `credit`, `response`, `match_text`; CSV columns "Items done" and "Modules cleared". `adminApi.ts`: V2 types and calls for P8, unused (the web bundle is byte-identical). **Tests:** `tests/smoke/v2-admin.test.ts` (10 tests): outline, details, covers, a full V2 course with every item kind and type saved and read back, 14 refused saves changing nothing, preview with no key and files opening, 25 publish problems with where to fix them, V1 versus V2 checks, publish and read-only, duplicate (shared files open through the copy, other courses' files 404, the copy re-saves and publishes), and a learner through the course with tracking, report, stats and CSV checked; `security.test.ts` adds preview and the V2 content body. Four mutations (preview served the admin questions, any file path accepted, file route not widened, duplicate dropping `match_text`) each failed the tests. All 4.3 checks pass (65 smoke tests, audit 0 in both). By hand in Chromium (desktop and phone): the V1 editor duplicates a V1 course, saves content (lessons in step) and Publish lists the V1 problems as text (YouTube can't be reached from the sandbox); Manage courses, results, report and the editor load the V2 course with no console errors | **Differs:** split into `course.ts`, `content.ts`, `publish.ts` (preview stays in `courses.ts`). Which checks apply until P9: V2 when `build_step` ≥ 2 or the course holds V2-only content (9.13). Extra publish checks: distinct pair sides and step texts, exactly one `___`, PDFs present in Storage. The admin file view route is widened rather than a new route. `PUT /admin/courses/:id` now leaves out fields unchanged (the V1 editor sends all four, so nothing changes for it). The CSV switches to the V2 columns now (same values for V1 courses). The default first module is "Module 1" (was "Level 1"). No migration and no hosted change, so P7 ships in one push. **For P8:** the Review & publish step needs the checks before Publish is pressed; today they come only from a publish attempt (422), so either compute them in the browser or agree a dry-run route; the V1 editor would wipe V2 items if it saved a V2 course (no such course exists until the P8 builder; the V1 route goes in the same push). The seed's sample videos (`SAMPLE_VIDEO_1`) aren't valid 11-character ids, so the V1 editor can't re-save that local sample (seed only, existing). **After the push (`0eb6d4a`):** CI green on all three jobs, production deploy Ready, `/api/health` ok. **Darshan's production check (4 Dec):** the V1 editor still saves and publishes a draft |
| 2026-12-04 | P6 | Darshan | **Two commits.** (1) `fix`, from the P5 review: `server/learner/questions.ts` reshuffles an "order the steps" question's steps whenever they land in the correct order (2+ steps), so the correct order is never served; the smoke test now fails on any fetch in the correct order (40 fetches of a 4-step quiz question, plus a new test with 2-step questions: 30 fetches each of a module quiz and the final test); a mutation (reshuffle removed) failed both. (2) **P6 screens:** header points chip (refreshed whenever points are earned, `useRefreshMe` in `lib/session.tsx`); "My learning"; dashboard with points, rank and progress to the next, modules cleared and how many all right first time, courses completed, a Continue card (module, points, the next item with type, length and points), my courses with points, "How you earn points"; catalog with covers (`<img src="/api/courses/:id/cover">`), modules, items and points; course page with points earned of available, Resume, cleared modules folded ("Show items", Practise), the current module's items and quiz, later modules locked with their counts, the final test "up to 100 pts"; new item page `/courses/:id/items/:lessonId` (PDF in the page on computers and "Open PDF" on phones, the link refreshed every 8 minutes; reading as plain text with paragraphs, line breaks and http(s) links; link opens in a new tab; Mark as done, then the next step; read-only after the due date); video page through items ("80% finishes this item", points, the next step); module quiz one question at a time with Check, Skip for now, progress, per-type feedback marking only the learner's own answer (ruled-out options, picks right or wrong and "you missed some", pairs, positions, fill the blank), Next question, "Module cleared" with points, practice after clearing; final test with every type (radio, checkboxes, a select per pair, move up/down for steps, a text box for the blank), saved answers restored, score and points. Shared code: `coursePath.ts` (paths, current and next step, `moduleDone`), `questionAnswers.ts` and `QuestionInput.tsx`. **API:** `GET /levels/:id/quiz` answers `items_not_done` (was `videos_not_done`); `GET /courses` adds `levels_first_time` and its `levels_cleared` now needs the module's items done too. Smoke tests: 55 pass. All 4.3 checks pass (audit 0 in both). **By hand** in Chromium with the API run from environment variables (no `.env`), a local Storage stand-in serving a PDF, and a V2 course with every item kind and question type written to a separate local database: a new learner went through everything at desktop (1280) and phone (390) width (reading, link, document, every quiz type wrong then right, module 2, the final test with a reload part way, score 76.14% with partial credit, 236 points shown in the header and dashboard), no console errors; a V1-built course (videos only, no module quiz) shows its videos to do and opens the video page | **Differs:** `levels_first_time` is a new field (the dashboard needs it, `architecture.md` 8). The "How you earn points" panel writes out the 9.11 values; the points on items, modules and courses come from the API. An order-the-steps answer in the final test counts as answered once a step is moved (an untouched one is sent as unanswered and scores 0, as the warning says); in the module quiz it can be checked as shown. Match pairs in the final test send the pairs chosen so far (partial credit). **Found and fixed:** a module with no quiz questions counts as cleared in the database from the start (`level_cleared`), so V1 courses made before levels (one level of videos, no quiz) showed as cleared with nothing to resume; the screens now treat a module as done only when it is cleared and its items are done, and so does `levels_cleared` in the course list (the final test was already guarded by `start_attempt`). Also: a final-test answer now shows "Saving…" from the moment it changes (before, during the 0.5-second save delay it counted as saved, so a reload right then lost it; a V1 issue too). **Not checked locally:** cover images (test sign-in sends a header an `<img>` can't; on production the cookie works, and no course has a cover until P7); the YouTube player (blocked in the sandbox). **After the push:** CI, deploy Ready, health; production check: a learner goes through a V1-built test course end to end on the V2 screens (videos, points, final test), on a phone and a computer. No hosted changes. **After the push (`f430d3d`, `1bd3a08`):** CI green on all three jobs, production deploy Ready, `/api/health` ok. **Production check (4 Dec, Darshan):** a learner went through a V1-built test course end to end on the V2 screens; working |
| 2026-12-04 | P5 | Darshan | **New routes:** `server/learner/routes/lessons.ts` with `POST /lessons/:id/open` (records opened through `open_lesson`; returns a 10-minute signed URL for slides and documents, the web address for links, the text of readings, plus `done` and `read_only`) and `POST /lessons/:id/done` (`complete_lesson`, `{ done, points_earned }`, idempotent); `POST /levels/:id/quiz/check` (`check_quiz_question`: `{ correct, parts, points_earned, module_cleared, practice }`). **Extended, nothing removed:** `GET /me` (`points`: total, last 7 days, rank, next rank); `GET /courses` (`has_cover`, `item_count`, `level_count`, `points_available`; enrollment `items_done`, `levels_cleared`, `points_earned`, `next_item`); `GET /courses/:id` (`has_cover`, `points`, and per level `goal`, `cleared`, `points`, `items` in order with done, unlocked, points and the video's progress, quiz `solved_count` and `cleared`); `GET /levels/:id/quiz` (questions in an order fixed per learner, `solved`, `cleared`, `practice`, `goal`); `GET /attempts/:id` (new types, saved `response`); `PUT /attempts/:id/answers` (`response`, checked with `mark_answer(..., false)` so a saved answer can't block submit; true/false and scenario take one option); `POST /attempts/:id/submit` (`points_earned`: the final test's points and the completion bonus, the same on a second submit); `POST /videos/:id/progress` (`points_earned` on the completing report, 7.2). `server/learner/questions.ts` builds questions with no answer key in any form: no options for fill the blank, right-hand texts in a separate shuffled `choices` list for match pairs (never `match_text`), options and steps reshuffled on every request. `server/lib/points.ts`: ranks, point values, points available. `isPdfPath` in `storage.ts`. The V1 lock fields on the course page now come from the database's own `lesson_locked` / `level_cleared` (same results for V1 courses). `learnerApi.ts`: types and calls for all of it, unused by screens. **Tests:** `tests/smoke/v2-learner.test.ts` (14 tests) on a course whose reading, link, document, slides and new-type questions are written straight to the local database (the admin API can't until P7): points and ranks, course list and page, item locks and refusals (`lesson_is_video`, `lesson_locked`, `not_opened`), open and done with points once, the signed PDF URL works, strangers 404, quiz order fixed per learner, no accepted blanks or `match_text` in any response and steps never in the correct order, every refusal of a check, every type checked wrong then right with `parts` of the learner's own answer and points 10/5 and the module bonus, practice, final test with every type, refused saves, partial credit 6.83/8 = 85.38% and 135 points, after the due date items open read-only and nothing is recorded. The leak scan now also refuses `match_text` (except in the learner's own saved `response`), `accepted`, `accepted_answers` and `correct_order`; security tests add the new routes signed out. Three mutations (options for fill the blank, steps unshuffled, `match_text` sent) each failed the tests. All 4.3 checks pass (54 smoke tests, audit 0 in both). By hand in Chromium at desktop and phone width, with the API run from environment variables (no `.env`): V1 dashboard, catalog, course, video and level quiz pages load with no console errors, for a finished V1 course, a V2 course part way and a new enrollment | **Decided (Darshan's session, 4 Dec):** after the due date or once archived, an item the learner could reach still opens to view; nothing is recorded and Mark as done is refused (`architecture.md` 7.2, 9.5). **Differs:** no migration (everything comes from the P2/P3 tables), so P5 ships in one push. `GET /levels/:id/quiz` still answers `videos_not_done` when items are left (the V1 quiz page shows a message for that code); **for P6** switch to `items_not_done`. Page counts for PDFs are not known (not stored), so items carry only `duration_seconds` (videos). The extra shared file `server/learner/questions.ts` is in `architecture.md` 12. A V2 course with non-video items shows on the V1 course page as "watch the videos first" until P6 (expected; no such course exists on production). **Known:** `points_earned` on video progress is read after the call, so two reports completing the same video at once could both show 10 on screen (the ledger still pays once). **After the push:** CI, deploy Ready, health; Darshan's production check: V1 learner screens unchanged. No hosted changes. **After the push (`4d6a8f3`):** CI green on all three jobs, production deploy Ready, `/api/health` ok, `/api/me` signed out answers 401. **Production check (4 Dec, learner `shivaraja@transfunnel.com`):** a video and the final test worked on the V1 screens as before; `/api/me` returned `points` (total 60, last 7 days 60, rank Starter, next Learner at 100) |
| 2026-12-04 | P4 | Darshan | **Set up by Darshan:** buckets `covers` (JPEG, PNG, WebP, 5 MB), `documents` (PDF, 5 MB), `slides` (PDF, 15 MB), all private with no Storage policies (checked read-only through the connector); Vercel `SUPABASE_URL` (all environments) and `SUPABASE_SECRET_KEY` (Sensitive; Production, Preview, Development), both new. **Code:** `server/lib/storage.ts` (Storage REST API with `fetch`: signed upload and read URLs, bucket rules, paths `<course id>/<uuid>.<ext>`, type and size checked before Storage is asked); `storageSettings()` in `config.ts`; `server/admin/routes/files.ts` with `POST /admin/courses/:id/files` (draft only, 201 `{ bucket, path, upload_url }`, logs `file.upload_started`), `GET /admin/courses/:id/files/:bucket/:name` and `GET /admin/courses/:id/cover` (302 to a 10-minute signed URL, `no-store`); learner `GET /courses/:id/cover` (302, courses I can see, `private, max-age=300`). `HttpError` takes 502 (`storage_failed`) and 503 (`storage_not_configured`). **Tests:** `tests/smoke/storage-stub.ts` answers Storage in the test process (upload and read signing, bucket type and size limits on upload, missing objects, the key only in `apikey`); `files.test.ts` (8 tests): a link per bucket and type with the path shape and log, upload then view, 8 type and size refusals and 5 bad bodies with no Storage call, limits exactly allowed, the bucket catching a false size or type, `not_draft`, unknown course, 7 bad or missing names, covers for published, draft, archived and enrolled, a bad stored cover path, learners 403 and signed-out 401 on the admin routes, Storage down 502, not configured 503, wrong key 502; `security.test.ts` lists the three admin routes. A mutation (size check off) failed the tests, as it should. All 4.3 checks pass (40 smoke tests, audit 0 in both) | **Differs:** the signed upload URL lasts 2 hours, not "a few minutes": Storage fixes it, but it writes one path, once, and the bucket limits still apply. The secret key goes only in the `apikey` header (Supabase docs: an `sb_secret_` key is not a JWT, so not a bearer token). No migration (P2 added `cover_path` and `lessons.file_path`), so the code ships in one push. Nothing can save `cover_path` until P7, so the cover routes answer 404 on production for now; the tests set a cover in the database. The admin file route reads `<course id>/<name>` from the URL's course: **for P7**, a duplicated course shares the original's files (9.12), so the builder must view them with the original course's id (or P7 widens the check to files the course refers to). By hand: the local run of the API with a `.env` was skipped (writing `.env` needs a person's OK); the smoke tests run the real API in-process. **Hosted:** no migration. `backup_p3` still to drop on Supabase (with OK). **After the push:** CI, deploy Ready, health; then an admin uploads one test PDF on production (steps in the session) and opens it through the view route; a learner is refused. Darshan's P3 production check (V1 learner flow and admin results) is also still open. **After the push (`b4cce78`):** CI green on all three jobs, production deploy Ready, `/api/health` ok, the learner cover route answers 401 signed out. **Darshan's production check (4 Dec):** in the browser console as an admin, a new draft course "P4 storage test (delete me)" got an upload link and a 45-byte PDF was uploaded straight to Storage (200); a PNG to `documents` and a 6 MB PDF were refused (422); the view link opened the file. Read-only check: the object is in `documents` under that course's folder and the upload is in `activity_log`. **For later:** the test course and its file can go with the test data cleanup (P10); `backup_p3` dropped on Supabase with Darshan's OK (no backup schemas left; `answers` 20 and `attempts` 2 rows unchanged) |
| 2026-12-04 | P3 | Darshan | Migration `20261204130000_v2_functions.sql`: `answers.points_awarded` and `attempts.score_points` to `numeric(6,2)`; helpers `level_cleared` (V2 checks, or a V1 passed try until P9), `item_done`, `lesson_locked`, `level_quiz_locked`, `all_items_done`, `award_points` (`on conflict do nothing`, returns what it paid), `jsonb_uuid_list`, `normalize_blank`, `mark_answer` (all seven types: credit 0..1 and `parts`); new `open_lesson`, `complete_lesson`, `check_quiz_question`; `record_video_progress` locks by lesson order and cleared modules and pays 10; `start_attempt` needs every item done and every module cleared; `submit_attempt` scores all seven types with partial credit and pays the score % and the +50 bonus; `level_passed` wraps `level_cleared`. Revoke on every new function. No server or web code changed: every function the running code calls keeps its arguments and results, so the push is safe before and after the migration is applied (hard rule 15). Function tests: a second block covers item order, `not_opened`, `lesson_is_video`, every response shape and refusal, `parts` for multiple/matching/ordering never naming the key (a mutation that leaked the missed option failed the test), points 10/5 and each source paying once, module bonus and `module.cleared` once, practice storing and earning nothing, `videos_done` after every item, partial credit 2.83/5 = 56.60% with pass/fail on decimals (fails 57%, passes 56%), final-test points 57 + 50 once, a V1 passed try clearing a module. The V1 block's tests now give their videos lessons, as the builder does. Smoke: the report reads a decimal score (0.5, 2.5) as numbers. All 4.3 checks pass (32 smoke tests, audit 0 in both). **Upgrade rehearsal:** V1 + P2 migrations, smoke-test data, then P3: stored scores, percentages, answer points and levels passed identical; smoke tests pass again on the mixed data. By hand in Chromium (desktop and phone): enroll, level quiz wrong then right, level 2 unlocks, final test 66.67%, admin results and report as before, no console errors | **Differs:** `auto_submit_overdue` unchanged (it calls `submit_attempt`, so due-date submits score and pay the same). `check_quiz_question` also returns `practice`; re-checking an already solved question is practice too (nothing stored or earned). `videos_done` means every item done (as section 5 says); `architecture.md` 6.1.1's comment said "and every module cleared", which would change V1's "Videos done" status, so it was corrected. `open_lesson` refuses after the due date (`past_due`), like video progress; P5 decides whether files stay viewable read-only after the due date. The V1 level quiz pays no points (unchanged until P9), so V1-path learners get video, final-test and course points only. Existing data gets no backfilled points. **Hosted (after the push, with OK):** back up `answers` and `attempts` into `backup_p3`, drop `backup_p2`, apply, then check `list_migrations`, that scores and percentages match the backup, the advisor, V1 pages load. **For P5:** call `mark_answer(..., false)` when autosaving new-type answers so a bad shape can't block submit later; add `match_text`, accepted blanks and correct order to the smoke leak scan. **After the push (`d2a9bab`):** CI green on all three jobs, production deploy Ready, `/api/health` ok. **Hosted:** backed up `answers` (20 rows) and `attempts` (2) into `backup_p3` (no access for public roles), dropped `backup_p2`; every video had its lesson (8 of 8); applied `v2_functions` (Supabase version `20261204091021`): every stored score, percentage, answer point and correctness identical to the backup, both columns `numeric(6,2)`, no points backfilled, no function executable by `anon` or `authenticated`, RLS on everywhere with no policies, advisor shows only "RLS enabled, no policy", health ok. The connector answered 502 twice before the backup; a read-only check showed nothing had run, then it was retried. **For P4:** drop `backup_p3` once all is fine; Darshan's production check (V1 learner flow with a level quiz and the final test on a test course, admin results) still to do |
| 2026-12-04 | P2 | Darshan | Migration `20261204100000_v2_expand.sql`: `courses.category`, `cover_path`, `build_step`; `levels.goal`; tables `lessons`, `lesson_progress`, `quiz_checks`, `point_values` (six rows), `points_ledger`, each with RLS on, no policies and revokes (also on the `points_ledger` sequence); `questions.type` takes all seven types; `options.match_text`, `answers.response`; one video lesson per existing video. The V1 builder's content save and duplicate write a lesson for every video. The admin report casts `score_points`, `max_points`, `points_awarded` to `float8`. `seed.sql` gives its videos lessons. Smoke tests: `lessonProblems()` in `helpers.ts` compares a course's lessons with its videos after save, re-save (reordered and smaller) and duplicate; the report's score fields must be numbers. Function tests: one lesson per video, the lesson checks (video needs its video, reading has only a body, links only `http(s)`), cascades from video and level, six point values, a new question type accepted, points paid once. All 4.3 checks pass (32 smoke tests, audit 0 in both); by hand in Chromium at desktop and phone width: reordering videos in the V1 editor and saving reorders the lessons, the learner catalog loads, no console errors | **Differs:** `scripts/check-rls.sql` has no table lists (it already checks every table in `public`), so it gained a check that all 17 expected tables exist; add new tables to that list. The SQL tests start from an empty database, so the **backfill was checked by hand**: V1 migrations, then V1-shaped data (two courses, levels with gaps in video positions, an empty level, watch progress), then P2: every video got one lesson numbered 1..n inside its level, in video order. The migration adds three indexes on the new foreign keys and `quiz_checks.check_no >= 1`, which 6.1.2 didn't list (now noted there). The type change to `numeric(6,2)` stays in P3, as planned. **Hosted (after the push, with OK):** back up `courses`, `levels`, `questions`, `options`, `answers`, `videos` into `backup_p2`, apply, then check `list_migrations`, no video without a lesson, the security advisor, V1 pages load. **After the push:** CI green, deploy Ready, health ok. Backed up the six tables into `backup_p2` (no access for public roles), applied `v2_expand` (Supabase version `20261204084337`): every video has one lesson numbered in order, 6 point values, RLS on everywhere, no policies or public grants, advisor shows only "RLS enabled, no policy". **Mistake:** the migration and the builder code that writes `lessons` went out in one commit, so for about 2 minutes (08:42–08:44 IST) production code wrote to a table that didn't exist yet: Save course content and Duplicate would have failed (no real users, test data only). Rule 4.1.2 already forbade it; P2 step 2 bundled both and neither the plan nor the checks caught it, since local and CI tests run with every migration applied. `AGENTS.md` hard rule 15 now says: migration first, apply, then the code. **For P3:** split every schema change from the code that uses it, per rule 15; drop `backup_p2` once all is fine; `submit_attempt` etc. must keep the report's casts working (the smoke test asserts numbers) |
| 2026-12-04 | P1 | Darshan | `tests/smoke/` (Node's test runner through `tsx`, no new package): 32 tests in three files that start the real API on a spare local port and sign in with `x-test-user`. **Learner:** course list, enroll (idempotent), locks, the 2× video rule (first report credits 1 segment; 2.6 real seconds later, 2 more), level quiz fail then pass, final test locked until every level is passed, start and resume, autosave, refused saves, submit, double submit, no attempts left. **Admin:** create, details, content, publish checks (missing parts, a level with no quiz, wrong correct-option count, non-embeddable videos), publish, read-only after publishing, assign (good, wrong domain, malformed, already enrolled), tracking, report, stats, CSV (byte-order mark, formula escaping), pass mark changing who passed, duplicate, archive, roles. **Security:** signed-out 401s, every admin route 403 for a learner, wrong or missing `Origin` 403, another learner's attempt 404, a stranger gets 404 from a course's videos, quizzes and attempt, drafts invisible; every learner response scanned for `is_correct`, `points_awarded`, `pass_percentage`, `score_points`, `max_points`, and `passed` outside levels. `npm run test:smoke`; CI's database job runs it after the function tests. Removed `PUT /admin/courses/:id/videos` and `/questions` and `saveVideos`/`saveQuestions`. All 4.3 checks pass; the smoke run takes about 5 seconds | **Differs:** no SQL seed: the tests build their courses through the admin API (20-second videos), and only two set-up steps go straight to the database (making the test admin an admin, setting a name for the CSV escaping check). YouTube's oEmbed check is answered inside the test process (ids starting `ok` are embeddable), so publishing doesn't need the network; the server code is unchanged. The tests refuse any database that isn't on localhost and never read `.env`. Every run uses new emails, so it can run again on the same database. `tsconfig.json` now includes `tests/`. **Bug found and fixed (separate commit):** starting the final test with every video watched but the last level's quiz not passed answered 500; it now answers 409 `levels_not_passed` (the screens never offered the button in that state). A mutation check (`is_correct` added to the learner attempt) made 3 tests fail, as it should. **For P2 onwards:** add V2 flows to `tests/smoke/` as each phase lands; the leak scan in `helpers.ts` (`learnerLeaks`) needs the new answer-key fields (`match_text`, accepted blanks, correct order) when P5 adds them. **After the push (`394fa63`, `d736cd3`):** CI green on all three jobs (the smoke tests ran in CI), production deploy Ready, `/api/health` ok; Darshan's production check OK (4 Dec) |
| 2026-12-04 | P0 | Darshan | `npm audit` now 0 in the API and `web/`. API: in-range updates (Hono 4.13.23, `@hono/node-server` 2.1.11, `postgres` 3.4.10, lint packages), Zod 4.6.7; web: in-range updates (React Router 7.18.7, Vite 6.4.6, lint packages). Zod 4 forms in code: `ZodType`, `z.email()`, `z.uuid()`, `z.iso.datetime()`; the email check trims and lower-cases before validating, as before. All 4.3 checks pass; every route in step 5 tried locally with real and bad inputs, and learner and admin pages loaded at desktop and phone width with no console errors | **Tag:** V1 is tagged **`v1.0.0`** on `8f92e5c` (an immutable GitHub release, made by Darshan on github.com), not `v1-final` as step 1 said; this cloud session cannot push tags. **Differs:** validation messages are worded by Zod 4 (for example "Too small: expected string to have >=1 characters"); the `{ error, details: [{ path, message }] }` shape is unchanged. **Later updates (`npm outdated`):** `@workos-inc/node` 12, `postgres` 4, `typescript` 5.9 / 7, `eslint` and `@eslint/js` 10, `globals` 17, `@types/node` 26, `tsx` 4.23, `vite` 8, `@vitejs/plugin-react` 6, `eslint-plugin-react-hooks` 7, `eslint-plugin-react-refresh` 0.5. **After the push:** CI green, production deploy Ready, `/api/health` ok; Darshan's production checks OK (4 Dec). **For later sessions:** cloud sessions can push commits but not tags, and their network blocks the production site, so check production health with the Vercel connector (`web_fetch_vercel_url`) |
| 2026-12-03 | Planning | Darshan | This plan written after verifying the codebase and live setup (section 5) | Import-questions design (`architecture.md` 9.14) committed with it |

---

## 7. Phases

Each phase lists: goal, `architecture.md` sections to read, steps, files, hosted changes, checks beyond 4.3, person checks on production, rollback, done when.

### P0 — Foundations

**Goal:** a fixed V1 reference point and a clean, current dependency base.
**Read:** `architecture.md` 0, 2.

**Steps**
1. Tag the current `main` as `v1-final` and push the tag (`git tag v1-final <sha> && git push origin v1-final`), after asking. *(Done as `v1.0.0`, an immutable release on `8f92e5c`; see the session log.)* Nothing is deleted.
2. API (root): `npm audit fix` (in-range updates), then `npm install zod@^4`; also update `postgres` to the latest 3.4.x (fixes the TimeoutNegativeWarning). Don't take other major versions (`@workos-inc/node` 12, `typescript` 6/7, `eslint` 10, `vite` 7/8, `@vitejs/plugin-react` 5/6) unless needed for 0 warnings; list them in the session log as later updates.
3. Web: `npm audit fix` (React Router 7.18.x, Vite 6.4.x, lint packages).
4. Zod 4 code updates, even where Zod 4 still accepts the old form: `ZodTypeAny` → `ZodType` in `server/lib/http.ts`; `z.string().email()` → `z.email()` (`server/lib/email.ts`, `server/admin/routes/tracking.ts`); `z.string().uuid()` → `z.uuid()`; `z.string().datetime({ offset: true })` → `z.iso.datetime({ offset: true })`. Keep the error format the API returns (`{ error: 'validation', details: [{ path, message }] }`) the same.
5. Check every Zod-validated route still accepts real inputs: course create/update with and without a due date, assign by email (good, wrong-domain and malformed addresses), answer save and submit, level quiz submit, video progress, role change.

**Files:** `package.json`, `package-lock.json`, `web/package.json`, `web/package-lock.json`, `server/lib/http.ts`, `server/lib/email.ts`, the route files using Zod.
**Hosted:** none (the tag is in GitHub only).
**Extra checks:** `npm audit` 0 in both; a by-hand run of every route in step 5 locally; `npm outdated` noted in the session log.
**Person checks on production:** sign in, open a course, watch a few seconds of a video, open admin Manage courses and a results page.
**Rollback:** revert the commit (Vercel instant rollback if the deploy misbehaves).
**Done when:** audit 0 in both, all checks pass, production checks OK, `architecture.md` 2 lists the new versions where it names them, `AGENTS.md` unchanged except if a command changed.

### P1 — Safety net

**Goal:** automated smoke tests that walk the app through its API, so every later push to `main` is checked by machine, locally and in CI. Unused V1 routes removed under that net.
**Read:** `architecture.md` 7, 9.2–9.8, 13.

**Steps**
1. Add `tests/smoke/` using Node's built-in test runner (`node --test`, run through `tsx`; **no new package**). A helper starts the Hono app in-process (or `server/dev.ts` on a spare port) against the local database with `TEST_SIGNIN=on` and sends requests with the `x-test-user` header and a matching `Origin`.
2. Cover V1 as it is today:
   - **Learner:** list courses, enroll, the course page locks, video progress until complete (the 2× rule credits at most what could have played: post segments over a few real seconds against short seeded videos; no test-only shortcuts in the server), level quiz fail then pass, final test start, autosave, submit, double submit.
   - **Admin:** create, save content, publish checks, publish, assign, tracking, report, stats, CSV, duplicate, archive, pass mark, roles.
   - **Security:** every learner response checked for `is_correct`, `points_awarded`, `pass_percentage`, `passed` of the final test; another learner's data refused; admin routes refused to learners; a POST without the right `Origin` refused.
3. A seed for the tests (`tests/smoke/seed.sql` or setup code), separate from `supabase/seed.sql`, with short videos (20 seconds) so tracking can complete quickly.
4. CI: a step in the database job (Postgres 17 is already running there) that installs the API dependencies and runs the smoke tests after the function tests.
5. Remove the unused `PUT /admin/courses/:id/videos` and `PUT /admin/courses/:id/questions` and `saveVideos`/`saveQuestions` in `adminApi.ts`; the smoke tests must still pass.
6. `AGENTS.md` section 8: the smoke-test command; section 4.3 of this plan points to it.

**Files:** `tests/smoke/*`, `package.json` (a `test:smoke` script), `.github/workflows/ci.yml`, `server/admin/routes/courses.ts`, `web/src/api/adminApi.ts`, `AGENTS.md`, `architecture.md` (7.3 drops the two legacy rows; 12 adds `tests/`; 0.3 updated).
**Hosted:** none.
**Extra checks:** the smoke tests pass locally and in CI; the run takes under 2 minutes.
**Person checks on production:** none beyond a quick sign-in (nothing user-visible changed).
**Rollback:** revert.
**Done when:** CI runs the smoke tests green; every V1 flow in step 2 is covered.

### P2 — Database expand

**Goal:** every new table and column from `architecture.md` 6.1.2 exists on Supabase, with existing videos copied into `lessons`, while V1 keeps working unchanged.
**Read:** `architecture.md` 6.1, 6.2, 9.9–9.11.

**Steps**
1. New migration `supabase/migrations/<timestamp>_v2_expand.sql`:
   - `courses.category` (default `'communication'`), `courses.cover_path`, `courses.build_step` (default 1); `levels.goal`.
   - Tables `lessons`, `lesson_progress`, `quiz_checks`, `point_values` (with its rows), `points_ledger`, with indexes, RLS on, no policies, revokes.
   - Widen `questions.type`; add `options.match_text`, `answers.response`.
   - Backfill: one `lessons` row (`kind = 'video'`) per existing video, `position` = its order inside its level.
   - **Not in this migration:** the column type change to decimals (P3), any function change (P3).
2. **V1 builder writes lessons too** (so lessons stay in step while V1 screens are used): `PUT /admin/courses/:id/content` and `POST /admin/courses/:id/duplicate` insert a lesson for every video they insert. Deleting a level or video already cascades.
3. **Decimal-safe reads, before P3 changes the type:** every place that reads `score_points`, `max_points` or `points_awarded` casts to `float8` in SQL (the report in `server/admin/routes/tracking.ts`), so it works with `int` now and `numeric` later.
4. `scripts/check-rls.sql`: the five new tables in its lists. `supabase/tests/functions_test.sql`: checks that the backfill gives every video exactly one lesson in order, and that saving content in V1 keeps lessons in step.
5. Smoke tests: V1 flows still pass; after saving content, lessons match videos.

**Files:** the new migration, `server/admin/routes/courses.ts`, `server/admin/routes/tracking.ts`, `scripts/check-rls.sql`, `supabase/tests/functions_test.sql`, `tests/smoke/*`, `supabase/seed.sql` (lessons for its videos), `architecture.md` (0.3, 6.1.2 says "applied").
**Hosted:** after the push and with OK: back up (4.4: `courses`, `levels`, `questions`, `options`, `answers`, `videos`), apply the migration, check that every video has a lesson (`select count(*) from videos v where not exists (select 1 from lessons l where l.video_id = v.id)` = 0).
**Person checks on production:** V1 learner flow and the V1 course editor (save a draft) still work.
**Rollback:** the migration only adds; leaving it in place is safe. Code: revert.
**Done when:** applied on Supabase, V1 unchanged for users, lessons in step with videos.

### P3 — Database functions

**Goal:** the database can do everything V2 needs, while V1 behaviour stays the same for V1 data.
**Read:** `architecture.md` 6.1.2, 6.1.3, 9.1–9.3, 9.8–9.11.

**Steps**
1. New migration `<timestamp>_v2_functions.sql`:
   - Decimals: `answers.points_awarded` and `attempts.score_points` to `numeric(6,2)`.
   - `level_cleared(enrollment, level)`: true if the level has no quiz questions, **or** every quiz question has a correct `quiz_checks` row, **or** (transition only, removed in P9) a V1 passed `level_quiz_attempts` row exists.
   - `item_done(enrollment, lesson)` and the lock rules of 6.1.3 as SQL helpers.
   - `award_points(user, enrollment, source_kind, source_id, points)`: inserts into `points_ledger` with `on conflict do nothing`.
   - New: `open_lesson`, `complete_lesson`, `check_quiz_question` (9.8: response shapes 9.10, `parts`, points 10/5, module bonus, `module.cleared` log, practice after clearing).
   - Updated: `record_video_progress` (lock by lesson order and `level_cleared`; on completion award video points); `start_attempt` (every module cleared); `submit_attempt` and `auto_submit_overdue` (all seven types, partial credit 9.3, final-test points and course bonus).
   - `level_passed` stays (V1 code calls it) and becomes a wrapper around `level_cleared`; `submit_level_quiz` stays unchanged until P9.
   - Revoke execute on every new function.
2. `supabase/tests/functions_test.sql` grows to cover every new rule: each response shape, wrong-check `parts` never containing the key, first-check vs later points, each source paying once, module bonus once, practice earns nothing, lesson order and "done refused before opened", partial credit maths and pass/fail on decimals, V1 passed try counting during the transition.
3. Smoke tests: V1 flows unchanged; the report shows decimals correctly.

**Files:** the migration, `supabase/tests/functions_test.sql`, `scripts/check-rls.sql`, `tests/smoke/*`, `architecture.md` (0.3, any rule clarified while writing SQL, with the person's OK).
**Hosted:** after the push and with OK: back up `answers`, `attempts`; apply; run a read-only check that existing scores and percentages are unchanged.
**Person checks on production:** V1 learner flow including a level quiz and the final test (on a test course), admin results page.
**Rollback:** a new migration restoring the previous function bodies (kept in the V1 migration files) and types.
**Done when:** applied; all function tests pass in CI; V1 unchanged for users.

### P4 — File storage

**Goal:** private buckets and signed URLs work end to end on the server, with nothing visible to users yet.
**Read:** `architecture.md` 2 (variables), 6.2, 6.3, 9.12, 10.

**Steps**
1. Tell the person exactly what to set up, and wait for them:
   - Supabase dashboard: buckets `covers` (JPEG, PNG, WebP, 5 MB), `documents` (PDF, 5 MB), `slides` (PDF, 15 MB), all private, no policies.
   - Vercel (Production and Preview): `SUPABASE_URL`, and `SUPABASE_SECRET_KEY` (Sensitive; a Supabase secret API key). First check whether the unused `PROJECT_URL` and `SUPABASE_SECRET` already hold the right values; reuse only with the person's OK.
   - Never ask for the key in chat.
2. `server/lib/storage.ts`: create signed upload URLs and signed read URLs through the Storage REST API with `fetch`; build paths `<course id>/<random uuid>.<ext>`; check content type and size against 6.3 before asking Storage. `server/lib/config.ts` reads the two variables.
3. Admin routes (additive): `POST /admin/courses/:id/files`, `GET /admin/courses/:id/files/:bucket/:name`, `GET /admin/courses/:id/cover`. Learner: `GET /courses/:id/cover`.
4. Locally: the smoke tests use a stand-in for the Storage API (a small fetch stand-in written in this phase and kept in `tests/smoke/`), since the sandbox can't reach Supabase Storage directly.
5. `scripts/check-rls.sql` can't see Storage; add the Storage items of the 6.2 checklist to the release checklist instead.

**Files:** `server/lib/storage.ts`, `server/lib/config.ts`, `server/admin/routes/files.ts` (new), `server/learner/routes/courses.ts` (cover), `tests/smoke/*`, `.env.example` (names only, no values), `architecture.md` (0.3, 6.3 "set up").
**Hosted:** the person sets the buckets and variables; after the push, the agent checks through the production API (as far as it can without signing in) and asks the person to upload one test PDF through a temporary admin check or the next phase.
**Person checks on production:** the site still works; `/api/health` OK.
**Rollback:** revert; buckets can stay.
**Done when:** signed upload and read URLs work on production for one test file, refused for wrong types and sizes, refused for non-admins.

### P5 — Learner API (additive)

**Goal:** every V2 learner endpoint works, while the V1 screens keep using the fields they use today.
**Read:** `architecture.md` 7.2, 9.4, 9.8–9.11.

**Steps**
1. New: `POST /lessons/:id/open`, `POST /lessons/:id/done`, `POST /levels/:id/quiz/check`.
2. Extended (fields added, none removed): `GET /me` (points, rank), `GET /courses` (items, modules cleared, points), `GET /courses/:id` (modules with items and quiz state, points), `GET /levels/:id/quiz` (shuffled order, solved state, new types with no key), `GET /attempts/:id` and `PUT /attempts/:id/answers` (`response` for the new types), `POST /attempts/:id/submit` (`points_earned`).
3. `server/lib/points.ts`: ranks (9.11).
4. Smoke tests for every endpoint, including the answer-key assertions for every type and `parts`.
5. `web/src/api/learnerApi.ts`: types for the new fields (no screen uses them yet).

**Files:** `server/learner/routes/*` (new `lessons.ts`), `server/lib/points.ts`, `web/src/api/learnerApi.ts`, `tests/smoke/*`, `architecture.md` (0.3).
**Hosted:** none.
**Person checks on production:** V1 learner screens unchanged.
**Rollback:** revert.
**Done when:** all V2 learner endpoints pass the smoke tests; V1 screens unaffected.

### P6 — Learner screens switch to V2

**Goal:** learners use V2: Module wording, items, the module quiz one question at a time, the final test with every type, points and ranks.
**Read:** `architecture.md` 8, 9.4, 9.8–9.11, 11.

**Steps**
1. Dashboard (`/`), Catalog, Course page, header points chip, navigation wording ("My learning").
2. Item page `/courses/:id/items/:lessonId` (PDF in page or "Open PDF" on phones, reading, link) and the video page's "next" action through items.
3. Module quiz page: one question at a time, Check, per-type feedback, practice mode after clearing.
4. Final test: inputs for match pairs (select per row), order the steps (move up/down buttons; drag is admin-only), fill the blank, true/false, scenario.
5. Every screen at phone width; empty, locked and error states.
6. The V1 whole-quiz route stays on the server until P9 but no screen calls it.

**Files:** `web/src/pages/learner/*`, `web/src/components/*`, `web/src/index.css`, `web/src/App.tsx`, `tests/smoke/*` (if API calls change), `architecture.md` (0.3).
**Hosted:** none.
**Person checks on production:** a learner goes through a test course built with the V1 editor (videos only) end to end in V2 screens: items, quiz checks, points, final test. Phone and desktop.
**Rollback:** Vercel instant rollback to the P5 deploy.
**Done when:** learners see only V2 screens; V1-built courses work in them.

### P7 — Admin API (additive)

**Goal:** every V2 admin endpoint works, while the V1 editor keeps working.
**Read:** `architecture.md` 7.3, 9.6, 9.7, 9.12–9.14.

**Steps**
1. `POST /admin/courses` with `outline`; `PUT /admin/courses/:id` with category, cover, `build_step`.
2. `PUT /admin/courses/:id/content` accepts **both** shapes during the transition: V1 `{ levels, final_questions }` and V2 `{ modules: [{ title, goal, items, questions }], final_questions }` (every item kind and question type, sizes from 9.10).
3. `GET /admin/courses/:id` adds modules with items, goals, answer keys for the new types; `GET /admin/courses/:id/preview`.
4. Publish checks (9.13) for V2 content; V1 content keeps its current checks until P9.
5. Duplicate copies items, goals, cover, file references and new question fields.
6. Results: tracking, report, stats and CSV add modules cleared, items done, first-time rates, partial credit (fields added; V1 fields kept until P8).
7. Smoke tests for all of it.

**Files:** `server/admin/routes/courses.ts` (likely split: `content.ts`, `publish.ts`), `server/admin/routes/tracking.ts`, `web/src/api/adminApi.ts`, `tests/smoke/*`, `architecture.md` (0.3).
**Hosted:** none.
**Person checks on production:** the V1 editor still saves and publishes a draft.
**Rollback:** revert.
**Done when:** a full V2 course (every item kind and question type) can be created, saved, previewed, published, duplicated and reported on through the API in the smoke tests.

### P8 — Admin screens switch to V2

**Goal:** admins use V2: Manage courses, Create course (4 steps), results.
**Read:** `architecture.md` 8, 9.13, 9.14, and the mockups only as a reference.

**Steps**
1. Add `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` (approved 1 Dec); `npm audit` stays 0.
2. Manage courses (`/admin`): tiles, tabs, search, columns, Continue building / Results.
3. Create course (`/admin/create`, `/admin/courses/:id/build?step=N`): Basics (start modes, cover upload with resizing), Modules & content (outline, drag, Move to module, every item kind, PDF upload), Quizzes & final test (seven editors, Import questions with tags and the Copy format guide, learner preview), Review & publish (pass mark, checks with links).
4. Preview as learner (`/admin/courses/:id/preview`), published-course summary (`/admin/courses/:id`).
5. Results and report pages show the V2 fields.
6. Navigation: Create course, Manage courses, Users. The V1 `CourseEditor` route goes away in the same push; its code is deleted in P9.

**Files:** `web/src/pages/admin/*` (new `builder/`), `web/src/components/*`, `web/src/api/adminApi.ts`, `web/package.json`, `web/package-lock.json`, `architecture.md` (0.3).
**Hosted:** none.
**Person checks on production:** build a small course with every item kind and question type, preview it, publish it, assign it, take it as a learner, check results and CSV.
**Rollback:** Vercel instant rollback to the P7 deploy.
**Done when:** admins only see V2 screens and can build every kind of content.

### P9 — Clean-up and full regression

**Goal:** no V1-only code left, docs describe what is built, everything re-checked.
**Read:** `architecture.md` 0.3, 6.2 checklist, 10, 11.

**Steps**
1. Migration `<timestamp>_v2_cleanup.sql`: `level_cleared` without the V1 `level_quiz_attempts` branch; drop `submit_level_quiz` and `level_passed` (once no code calls them). `level_quiz_attempts` stays as history (6.1.1).
2. Remove V1 code: `POST /levels/:id/quiz`, the V1 shape of `PUT /admin/courses/:id/content`, V1 publish checks, V1 result fields, `CourseEditor.tsx`, the old quiz page parts, unused API client functions and types.
3. Drop the backup schemas from P2 and P3 (after asking).
4. Docs: `architecture.md` rewritten wherever it still describes V1 (0.3 emptied; 9.8's V1 paragraph removed; 13.1 kept as history); `README.md`; `AGENTS.md` read-first box says V2 is built.
5. Full regression: every smoke test, the RLS checklist (6.2), the edge cases (11) by hand, every page on desktop and phone, production runtime errors, `npm audit` 0.

**Files:** the migration, `server/*`, `web/src/*`, `tests/smoke/*`, `architecture.md`, `README.md`, `AGENTS.md`.
**Hosted:** after the push and with OK: apply the clean-up migration; drop backup schemas.
**Person checks on production:** the whole learner and admin journey once more.
**Rollback:** revert code; the migration is only applied after the code that no longer needs the V1 parts is live.
**Done when:** 0.3 is empty, all checks and the regression pass.

### P10 — Pilot content and launch

**Goal:** the real course is live and the pilot can start.
**Read:** `architecture.md` 1, 13.3.

**Steps**
1. The team gives the content for *Workplace Communication* (video links, PDFs, readings, questions); questions can be pasted with Import questions. The agent helps build and check it in the builder; no transcript feature.
2. **Reminder for Darshan:** once one proper V2 test course works end to end, decide on clearing the old test courses ("Email Etiquettes", "email 2", "Workplace Communication" (V1), "test 3", "test4") and their test enrollments. Nothing is deleted without his OK.
3. Test round: 4–5 people take the course on production; fix what they find (each fix its own commit).
4. Pilot go-live items still open stay as decided: test data fully cleared, test sign-in off everywhere, WorkOS Production keys and DPA **after** the pilot; the database is unpaused by hand if needed.

**Files:** content only (through the app); fixes as needed; `progress.md`; this plan.
**Hosted:** course data through the app; any data clearing only with OK.
**Done when:** the course is published, the test round passed, and the team says the pilot starts.
