# Learning Platform — Architecture

**Version:** V2 (being built) · **Last updated:** 4 Dec 2026

---

## 0. Read first

### 0.1 Versions

| Name | What it is | State |
|---|---|---|
| **V1** | Sign-in, courses as levels of YouTube videos with level quizzes, a final test, admin builder, results | **Built and live** (4–16 Nov 2026). Summary in 0.3 |
| **V2** | Modules with mixed content (videos, PDF slides and documents, readings, links), seven question types, module quizzes checked one question at a time, learner points, a 4-step Create course builder, file storage | **Being built now** (decided 1 Dec 2026). **This document describes V2** |
| **Pilot** | **V2 itself**, released to 60–80 employees | When V2 is built and the test round passes (plan phase P10) |
| **V3** | HRMS integration | Later (section 15) |

### 0.2 How to use this document

- **This document is the V2 design and the source of truth.** Sections 1–15 describe the platform as it will be once V2 is built.
- **The code is still V1 until each V2 phase ships.** 0.3 lists every place where today's code differs from this document, and which phase of `v2_execution_plan.md` changes it. When fixing existing code that no phase has touched yet, follow 0.3 and the code; don't half-build V2 inside a fix.
- **V2 is built phase by phase** following **`v2_execution_plan.md`** (phases P0–P10, one per session), in order, and **each phase only when a person asks for it**. The plan holds the status of every phase and a session log. When a phase ships, update its status there and remove its rows from 0.3.
- **Naming:** "level" in the database, API paths and code (`levels`, `level_id`, `/levels/:id/quiz`); **"Module"** on every screen. They are the same thing.
- Section numbers stay stable because code comments and committed migrations refer to them (for example "architecture.md 9.1").

### 0.3 V1 as built: where the code still differs from this document

V1 is on production at https://internal-assessment-tool.vercel.app (last V1 commit `e3872bd`, 16 Nov 2026). Since P4 the private Storage buckets (6.3) and the file routes (`POST /admin/courses/:id/files`, `GET /admin/courses/:id/files/:bucket/:name`, `GET /admin/courses/:id/cover`, `GET /courses/:id/cover`) are live on the server; no screen uses them until P7 and P8 save covers and file items. Since P5 **every V2 learner route in 7.2 is live** (items, module-quiz checks, points and ranks, the new question types in the final test), and since P6 **the learner screens use them** (section 8: My learning, catalog, course page, item page, module quiz one question at a time, final test with every type, the header's points); the V1 learner fields stay in the API beside the V2 ones until P9. Since P7 **every V2 admin route in 7.3 is live** (outline, details with cover and `build_step`, content with every item kind and question type, preview, the V2 publish checks, duplicate with everything, the V2 results fields); the V1 admin screens still use the V1 requests and fields, which keep working until P8 switches the screens. Everything in sections 2–15 that is not listed below is already built: sign-in (4), RLS (6.2), video watch tracking (9.1), the final test's attempt, autosave, submit and due-date rules (9.2, 9.5), pass/fail from the current pass mark (9.3), assign by email, users and roles, CSV escaping (9.6), read-only published courses (9.7).

| Area | V1 code today | V2 (this document) | Changed by |
|---|---|---|---|
| Module quiz | The V1 whole-quiz route (`POST /levels/:id/quiz`, `submit_level_quiz`, `level_quiz_attempts`) is still on the server but no screen calls it; a V1 passed try still clears a module | One question at a time only (9.8) | P9 |
| Question types | `single` and `multiple` only in the admin screens. The database (P3), the learner API and screens (P5, P6) and, since P7, the admin API handle all seven | Seven types (9.10) | P8 |
| Course builder | One page, `/admin/courses/:id` (`CourseEditor`): details, levels with videos and quiz questions, final test, Import questions box, one Save (`PUT /admin/courses/:id/content` in the V1 shape, still accepted beside the V2 shape since P7). Content the V1 editor saves keeps the V1 publish checks (9.13) | Create course, 4 steps (9.13) | P8 (screens), P9 (V1 shape and checks removed) |
| Manage courses | `/admin`: course list with an inline "New course" box | Tiles, tabs, search, more columns (8) | P8 |
| Results | The admin screens show level quiz tries, first-try passes, average tries. Since P7 the API also returns the V2 fields (7.3) and the CSV has the V2 columns (9.6) | Modules cleared, % right first time (7.3, 9.6) | P8 |
| Screen wording | "Level" on the admin screens (the learner screens say "Module" since P6) | "Module" | P8 |

**Known V1 issues:**
- The free Supabase plan pauses the database after about a week without activity. The daily Vercel Cron call to `/api/health` did not prevent a pause around 30 Nov 2026. For now a developer unpauses the project in the Supabase dashboard when it happens; a lasting fix is decided before the pilot (13.3).
- WorkOS uses the Staging keys until go-live.
- The logo is text until the logo file arrives.

---

## 1. Overview

An internal learning platform. Employees sign in with their company email, see a dashboard of their courses and points, enroll (or are assigned a course by an admin), and work through each course as a path of **modules**:
1. Each module's **items** come in order: videos, PDF slides or documents, short readings and links.
2. Then comes a **module quiz**, where each question is checked as it is answered and fixed until it is right.
3. Then the next module unlocks.
4. A **final test** at the end gives the recorded score.

Learners earn **points** for what they finish and climb **ranks**. They see their final-test score, never pass/fail. Admins build courses in a guided **Create course** section, assign them by email, and track progress and results.

The first course is *Workplace Communication* (five modules: speaking clearly, email, Microsoft Teams chat, meetings and video calls, listening and feedback, then a final test), rebuilt in V2 (plan phase P10).

Why V2: a product review with senior management on 23 Nov 2026 found V1 too simple for learners (YouTube plus multiple choice) and course creation too automated. They asked for course creation as its own section, more than videos inside a module, more answer types, and points. The UI mockups from that review were a reference only; this document is what the team agreed on 1 Dec 2026.

### In scope (V2, the pilot)

- Sign-in with the company email through **WorkOS AuthKit** (a 6-digit code by email; section 4.3)
- Course catalog, self-enrollment, and admin assignment by email
- Courses made of modules, each with ordered items (video, slides, document, reading, link) and a module quiz; one final test per course (9.8, 9.9)
- Seven question types: single choice, multiple choice, true/false, scenario, match pairs, order the steps, fill the blank (9.10)
- Watch tracking for videos (80%, in order); "opened, then marked as done" for the other items
- Final test: one attempt, autosave and resume, automatic scoring with partial credit where it applies; learners see their score only
- Learner points and ranks (9.11)
- Cover images and PDFs stored in private Supabase Storage (9.12)
- Admin: Manage courses, a 4-step Create course builder with drag-and-drop ordering and a learner preview, assign by email, tracking, per-person reports, stats, CSV export, users and roles
- Basic activity log

### Out of scope (pilot)

- Any email we send ourselves (invites, reminders). Sign-in codes are sent by WorkOS
- Employee CSV upload; teams, departments and a manager role (V3; managers are made admins for the pilot)
- Retakes of the final test (kept as a setting, fixed at 1)
- Uploaded videos, video hosts other than YouTube, Word or PowerPoint files (PDF only)
- Free-text answers, question pools, branching scenarios, hints, a mid-module "quick check" item
- Minimum reading time or "every slide viewed" rules for items
- Leaderboards, leagues, streaks and badges
- Showing learners pass/fail, the pass mark, correct answers, or which final-test questions they got wrong
- Categories other than Communication
- HRMS integration (V3, section 15)

---

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React + Vite + TypeScript, React Router | One app: employee pages and `/admin/*` |
| Look | Plain CSS matched to the Transfunnel HRMS brand (teal gradient nav bar, white cards on light grey), font Exo 2 from Google Fonts, inline line icons | Theme variables in `web/src/index.css`; shared blocks in `web/src/components/`. No UI or icon packages |
| API | Node + TypeScript, built with Hono, running as Vercel Functions | Same domain as the site, under `/api/*`. Zod 4 validates every request body |
| Database | Supabase managed Postgres | RLS on every table, no direct browser access, no Supabase Data API, Realtime or `supabase-js` |
| File storage | Supabase Storage, private buckets (from P4) | Cover images and PDFs. The browser reaches a file only through a short-lived signed URL the API creates (9.12). The API calls the Storage REST API with `fetch` (no package) |
| Database driver | `postgres` (postgres.js) over Supabase's connection pooler | Plain SQL; works with any Postgres host |
| Sign-in | WorkOS AuthKit, Magic Auth only (`@workos-inc/node` in the API) | WorkOS hosts the sign-in page and emails the codes from its own domain, so no DNS is needed. Behind one "who is this?" step in the API |
| Video | YouTube embedded player (IFrame Player API, `youtube-nocookie.com`) | Watch progress is read from the player |
| Hosting | Vercel (one project, one domain), function region `bom1` (Mumbai) | Same region as the database. Hobby plan (decisions, 4 Nov and 2 Dec 2026): it is an internal, non-commercial tool, which Hobby's terms allow |
| Migrations | Supabase CLI (`supabase/migrations/`) | Plain SQL files |

### Dependencies (approved)

| Package | Where | Purpose |
|---|---|---|
| `hono` | API | Routing and middleware |
| `postgres` | API | Postgres driver |
| `zod` | API | Request validation (Zod 4, from P0) |
| `@workos-inc/node` | API | WorkOS sign-in |
| `@hono/node-server`, `tsx` | API, dev only | Run the API locally |
| `react`, `react-dom`, `react-router-dom`, `vite`, `typescript`, `eslint` | Frontend | Installed |
| `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` | Frontend | Drag-and-drop ordering in the course builder (approved 1 Dec 2026; added in phase P8). Works with mouse, touch and keyboard |

Any other package needs approval first (`AGENTS.md` section 5).

**Portability:** the Hono app in `server/` uses only web-standard `Request`/`Response` and plain SQL. Only `api/index.ts` knows about Vercel. Moving host means a new entry file and new connection settings, not a rewrite.

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | Vercel, server only, Sensitive | Supabase pooler connection string (transaction mode, port 6543). Full database access. **Never** in the frontend |
| `APP_BASE_URL` | Vercel, server only | The site's public URL |
| `ALLOWED_EMAIL_DOMAINS` | Vercel, server only, all environments | Company domains allowed to sign in (comma-separated). Set to `transfunnel.com` |
| `WORKOS_API_KEY` | Vercel, server only, Sensitive | WorkOS secret key (`sk_…`) |
| `WORKOS_CLIENT_ID` | Vercel, server only | WorkOS client id (`client_…`) |
| `WORKOS_COOKIE_PASSWORD` | Vercel, server only, Sensitive | 32+ random characters; encrypts the session cookie |
| `TEST_SIGNIN` | Vercel **Preview only**, and local | `on` enables test sign-in (section 4.2). Ignored in production |
| `SUPABASE_URL` | Vercel, server only (from P4) | The Supabase project URL, for the Storage API |
| `SUPABASE_SECRET_KEY` | Vercel, server only, Sensitive (from P4) | A Supabase secret API key, used only by the API to create signed Storage URLs. Full project access, like `DATABASE_URL` |

All server variables are set by a person in Vercel, never pasted in chat or committed. `ADMIN_PASSWORD`, `SUPABASE_SECRET`, `PUBLISHABLE_KEY` and `PROJECT_URL` also exist in Vercel and are unused (decision, 4 Nov 2026). In P4 the two Storage variables were added fresh rather than reusing `PROJECT_URL` and `SUPABASE_SECRET`, whose values couldn't be checked. `SUPABASE_SECRET_KEY` is sent only in the Storage API's `apikey` header (a secret key is not a JWT, so never as a bearer token). Without either variable the file routes answer 503 `storage_not_configured`.

The frontend needs **no** environment variables. Anything prefixed `VITE_` is bundled into the browser, so never give a server variable a `VITE_` prefix.

---

## 3. System diagram

```mermaid
flowchart LR
    Emp["Employee browser"] -->|"signed-in session"| API["API /api/* (Hono on Vercel, bom1)"]
    Admin["Admin browser /admin"] -->|"signed-in session, admin role"| API
    Emp -->|"embedded player"| YT["YouTube"]
    API -->|"DATABASE_URL"| DB[("Supabase Postgres, Mumbai<br/>RLS on, no policies")]
    API -->|"SUPABASE_SECRET_KEY: create signed URLs"| ST[("Supabase Storage<br/>private buckets")]
    Emp -->|"signed URL for one file"| ST
    Admin -->|"signed upload URL for one file"| ST
    Emp -->|"sign-in page, 6-digit code"| WOS["WorkOS AuthKit"]
    WOS -->|"redirect with one-time code"| API
    API -->|"exchange code, refresh session"| WOS
```

```
Employee:  Sign in ─► Dashboard ─► Enroll ─► Module 1: items in order ─► module quiz (check each question) ─► Module 2 ─► … ─► Final test ─► Score + points
Admin:     Sign in ─► Create course (Basics ─► Modules & content ─► Quizzes & final test ─► Review & publish) ─► Assign by email ─► Track ─► Report / Export
```

The browser never reads or writes database tables. Every data request goes through the API, which first works out who the signed-in user is (section 4). The one direct connection is to Supabase Storage, only through a signed URL for a single file (9.12).

---

## 4. Identity and sign-in

Built in V1; unchanged in V2.

### 4.1 One "who is this?" step

Every API request (except `GET /api/health`) first calls `getCurrentUser()` in `server/lib/identity.ts`. It returns the signed-in user's row from `users`, or nothing.

- Employee routes require a user. Admin routes require a user with `role = 'admin'`.
- No other code knows how sign-in works. Changing sign-in method later (for example, adding Microsoft sign-in) means changing only `identity.ts` and the `server/auth/` routes.
- The browser never sends a user id. Everything is scoped to the user `getCurrentUser()` returns.

**Users are ours, not WorkOS's.** The `users` table holds email, name and role. The WorkOS user id goes into `users.auth_subject`. On first sign-in a user is matched by email (trimmed, lower-case); after that, by `auth_subject`.

- Only addresses in `ALLOWED_EMAIL_DOMAINS` can sign in or be assigned.
- A person assigned by email before they ever sign in gets a `users` row straight away. Their enrollment is waiting for them when they first sign in.
- The first admin (`darshanj@transfunnel.com`) is created by migration `20261104130000_first_admin.sql`; real sign-in attaches to that row by email. After that, admins promote others from the admin screens. For the pilot, managers are made admins.

### 4.2 Test sign-in (previews and local only)

So the team can build and test everything without WorkOS. Until the pilot goes live, commits go straight to `main`, so there are no preview deployments and test sign-in is used **locally**; it also works on preview deployments if branches are used again (their addresses change, so they can't be registered with WorkOS):

- **Enabled only when both are true:** `TEST_SIGNIN = on`, and the deployment is not production (`VERCEL_ENV` is `preview`, or the app is running locally). In production it is off whatever the variables say.
- The sign-in page offers "Test sign-in": enter an allowed email address. The browser keeps it in `sessionStorage` and sends it on every API call as the `x-test-user` header; `identity.ts` loads (or creates) that user. There is no test-sign-in route and no cookie.
- Preview deployments are behind Vercel login (Standard Protection), so only the team can reach them.
- **Known risk:** previews and production share one database, so test sign-in can act as any user on preview. That is acceptable only while there is no real data. **Decision: one Supabase project.** Test sign-in never works in production. During the pilot the old test data stays; once one proper V2 test course exists (phase P10), Darshan decides on clearing the old test courses. Clearing all test data and turning `TEST_SIGNIN` off everywhere happen **after the pilot** (decision, 2 Dec 2026).

### 4.3 Real sign-in: WorkOS AuthKit

**Decision:** WorkOS AuthKit with **Magic Auth only** (no passwords, no social sign-in for now). The person enters their email on the WorkOS-hosted page, WorkOS emails a 6-digit code (valid 10 minutes), and the person types it in. A code is not used up by email scanners the way a one-time link is.

Chosen because we can't add DNS records to `transfunnel.com`, so we can't send email ourselves. Rejected: Resend or Supabase Auth email (need DNS or are capped at about 2 emails/hour), Clerk (production needs our own domain's DNS), Firebase (5 sign-in emails/day on the free plan), email and password without verification (anyone could sign in as anyone).

**Flow**

```
/signin ─► GET /api/auth/signin ─► WorkOS page: email ─► code by email ─► enter code
       ─► GET /api/auth/callback?code&state ─► API exchanges the code with WorkOS
       ─► domain check ─► upsert users ─► encrypted session cookie ─► redirect to /
```

1. `GET /api/auth/signin` creates a random `state`, stores it in a short-lived HttpOnly cookie (path `/api/auth`), and redirects to the WorkOS authorization URL (provider `authkit`, redirect `{APP_BASE_URL}/api/auth/callback`).
2. `GET /api/auth/callback` checks `state` against the cookie, then calls `authenticateWithCode` with sealing on. WorkOS returns the user (id, email, name, email verified) and an encrypted ("sealed") session.
3. **Domain check:** the email's domain must be in `ALLOWED_EMAIL_DOMAINS`, and the email must be verified. Otherwise no session is created, `user.signin_refused` is logged (domain only), the person's WorkOS session is ended (so they can try another email) and they land on the sign-in page with "Use your company email address to sign in".
4. The API upserts the `users` row (match `auth_subject`, else email), sets `auth_subject` and `first_signed_in_at`, and logs `user.signed_in`.
5. It sets the session cookie `wos-session`: HttpOnly, Secure, `SameSite=Lax`, `Path=/`, and redirects to `/`.
6. On every request, `getCurrentUser()` opens the sealed session with `WORKOS_COOKIE_PASSWORD`. If the access token has expired it refreshes it with WorkOS and re-sets the cookie; if the refresh fails, that request is treated as signed out (the cookie is left alone, because two requests can race to refresh and the other may have succeeded; the browser retries a failed GET once). A tampered or unreadable cookie counts as signed out. It then loads the `users` row by `auth_subject`.
7. `POST /api/auth/signout` (a form post from the site) clears the cookie and redirects to WorkOS's logout URL, which ends the WorkOS session too and returns to `/signin`.

The session cookie lasts up to 30 days in the browser; the WorkOS session length (dashboard) still decides when a refresh stops working. Package: `@workos-inc/node` 11.x.

**Rules**

- The browser never sees WorkOS tokens; it only holds the encrypted, HttpOnly cookie.
- Because the session is a cookie, every non-GET API request must carry an `Origin` header whose host matches the host the request was sent to (the site's own domain), or it is refused (protection against cross-site requests), on top of `SameSite=Lax`.
- Roles live in our `users` table, not in WorkOS.
- WorkOS may create its own user record for someone outside the allowed domains before our callback refuses them. They get no access to our app; such records can be deleted in the WorkOS dashboard.
- WorkOS stores names and emails, likely in the US. Confirm this, and accept WorkOS's DPA, after the pilot (decision, 2 Dec 2026).

**WorkOS dashboard setup (done 6 Nov 2026, Staging environment)**

- Authentication methods: **Magic Auth on**; passwords, passkeys and social sign-in off.
- Redirect URI: `https://internal-assessment-tool.vercel.app/api/auth/callback`. The app uses the **Staging** keys until go-live; at go-live the same settings go into the WorkOS **Production** environment. For local testing of real sign-in, add `http://localhost:5173/api/auth/callback` in Staging and use its keys locally.
- Sign-out redirect: `https://internal-assessment-tool.vercel.app/signin`.
- Branding: company name and logo on the hosted page.
- Session length: set in the WorkOS dashboard; a person who leaves can't receive new codes once their mailbox is closed, and their session ends at that limit.

**Later:** "Sign in with Microsoft" can be switched on in WorkOS once IT registers an app in Microsoft Entra. Nothing else changes.

---

## 5. How it works

| # | Step | Screen | API | Tables |
|---|---|---|---|---|
| 1 | Admin starts a course: blank, a copy of another course, or a pasted outline (each line becomes a module); fills in title, outcome ("what will people be able to do"), optional due date and cover image | Create course › 1 Basics | `POST /admin/courses`, `POST /admin/courses/:id/duplicate`, `PUT /admin/courses/:id`, `POST /admin/courses/:id/files` | `courses`, `levels` |
| 2 | Admin builds the modules: title, goal, items in order (videos checked as embeddable, PDFs uploaded, readings typed, links), drag to reorder | Create course › 2 Modules & content | `POST /admin/videos/check`, `POST /admin/courses/:id/files`, `PUT /admin/courses/:id/content` | `levels`, `lessons`, `videos` |
| 3 | Admin writes each module quiz and the final test, in any of the seven types, and previews them as a learner | Create course › 3 Quizzes & final test | `PUT /admin/courses/:id/content`, `GET /admin/courses/:id/preview` | `questions`, `options` |
| 4 | Admin sets the pass mark, fixes anything the publish checks list, and publishes (the course becomes read-only except its pass mark) | Create course › 4 Review & publish | `PUT /admin/courses/:id`, `POST /admin/courses/:id/publish` | `courses` |
| 5 | Admin assigns the course by email | Manage courses › course › Assign | `POST /admin/courses/:id/assign` | `users`, `enrollments` |
| 6 | Employee signs in and sees the dashboard: points, rank, the course to continue, their courses | Dashboard | `GET /me`, `GET /courses` | `users`, `courses`, `enrollments`, `points_ledger` |
| 7 | Employee enrolls in a published course | Course catalog, course page | `POST /courses/:id/enroll` | `enrollments` |
| 8 | Employee works through a module's items in order: videos are watched to 80%; slides, documents, readings and links are opened, then marked as done. Each finished item earns points | Course › item | `GET /courses/:id`, `POST /videos/:id/progress`, `POST /lessons/:id/open`, `POST /lessons/:id/done` | `video_progress`, `lesson_progress`, `points_ledger` |
| 9 | When every item in the module is done, the module quiz unlocks. Each question is checked as it is answered and fixed until right; when every question is right the module is cleared and the next module unlocks | Course › Module quiz | `GET /levels/:id/quiz`, `POST /levels/:id/quiz/check` | `quiz_checks`, `points_ledger` |
| 10 | When every module is cleared, the final test unlocks; each answer saves immediately | Course › Final test | `POST /courses/:id/attempt`, `GET /attempts/:id`, `PUT /attempts/:id/answers` | `attempts`, `answers` |
| 11 | Employee submits; the score is calculated and shown, with the points earned | Course › Result | `POST /attempts/:id/submit` | `attempts`, `answers`, `enrollments`, `points_ledger` |
| 12 | Admin tracks enrollments, modules cleared, items done and scores; views reports and stats; exports CSV | Manage courses › Results, Reports | `GET /admin/courses/:id/tracking`, `GET /admin/enrollments/:id/report`, `GET /admin/courses/:id/stats`, `GET /admin/courses/:id/export` | all |

---

## 6. Database

Twelve tables in V1; V2 adds five (`lessons`, `lesson_progress`, `quiz_checks`, `points_ledger`, `point_values`) and changes some columns (6.1.2).

```
users ──┐                                   ┌──< levels (modules) ──┬──< lessons (items) ──o videos
        │                                   │                       └──< questions (module quiz) ──< options
        ├──< enrollments >── courses ───────┤
        │        │                          └──< questions (final test, no level) ──< options
        │        ├──< video_progress >── videos
        │        ├──< lesson_progress >── lessons
        │        ├──< quiz_checks >── questions
        │        ├──< attempts ──< answers
        │        └──< points_ledger (also → users)
point_values (one row per kind of award)
activity_log (references users / courses / enrollments by id)
level_quiz_attempts (V1 only; no new rows once P6 ships)
```

### 6.1 Schema

#### 6.1.1 Tables as built in V1

```sql
-- gen_random_uuid() is built into Postgres 13+, so no extension is needed.

-- People. Ours, not the sign-in provider's (section 4.1).
create table users (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null unique check (email = lower(btrim(email))),
  full_name           text,
  role                text not null default 'learner'
                      check (role in ('learner', 'admin')),
  employee_code       text unique,                   -- optional; HRMS join key later (section 15)
  auth_subject        text unique,                   -- WorkOS user id, set on first real sign-in
  first_signed_in_at  timestamptz,
  created_at          timestamptz not null default now()
);

-- To change a published course, duplicate it (9.7).
create table courses (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  description      text,                              -- V2: "what will people be able to do after this course?"
  pass_percentage  int  not null check (pass_percentage between 1 and 100),  -- admin-only; editable after publishing (9.3)
  max_attempts     int  not null default 1 check (max_attempts >= 1),       -- 1 for the pilot
  due_at           timestamptz,                       -- optional
  status           text not null default 'draft'
                   check (status in ('draft', 'published', 'archived')),
  created_by       uuid references users(id),
  published_at     timestamptz,
  created_at       timestamptz not null default now()
);

-- A course is a path of levels ("modules" on screen). Every course has at least one.
create table levels (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references courses(id) on delete cascade,
  position   int  not null,
  title      text not null,
  unique (course_id, position)
);

-- YouTube videos. In V2 each video is also a lesson (6.1.2), which gives its place in the module.
create table videos (
  id                uuid primary key default gen_random_uuid(),
  course_id         uuid not null references courses(id) on delete cascade,
  level_id          uuid not null references levels(id) on delete cascade,
  position          int  not null,                   -- V1 order across the course; kept unique, but V2 orders by lessons.position
  title             text not null,
  youtube_video_id  text not null,
  duration_seconds  int  not null check (duration_seconds > 0),
  unique (course_id, position)
);

-- A question with a level is in that level's quiz; with none, in the final test.
create table questions (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references courses(id) on delete cascade,
  level_id   uuid references levels(id) on delete cascade,
  position   int  not null,
  text       text not null,
  type       text not null check (type in ('single', 'multiple')),   -- widened in V2 (6.1.2)
  points     int  not null default 1 check (points > 0),             -- final-test weight; the builder uses 1
  unique (course_id, position)
);

create table options (
  id           uuid primary key default gen_random_uuid(),
  question_id  uuid not null references questions(id) on delete cascade,
  position     int  not null,                        -- V2 "order the steps": the correct order
  text         text not null,
  is_correct   boolean not null default false,       -- never sent to learners
  unique (question_id, position)
);

-- One row per person per course.
create table enrollments (
  id               uuid primary key default gen_random_uuid(),
  course_id        uuid not null references courses(id),
  user_id          uuid not null references users(id),
  source           text not null check (source in ('self', 'admin')),
  assigned_by      uuid references users(id),
  status           text not null default 'enrolled'
                   check (status in ('enrolled', 'videos_done', 'assessment_in_progress', 'completed')),
                   -- V2: 'videos_done' means every item of the course is done (P3)
  attempts_used    int not null default 0,
  best_score_pct   numeric(5,2),
  completed_at     timestamptz,
  created_at       timestamptz not null default now(),
  unique (course_id, user_id)
);

-- Watch progress per person per video (9.1).
create table video_progress (
  enrollment_id          uuid not null references enrollments(id),
  video_id               uuid not null references videos(id),
  watched                bit varying not null,         -- one bit per 5-second segment
  watched_segments       int  not null default 0,
  last_position_seconds  int  not null default 0,
  last_reported_at       timestamptz,
  completed_at           timestamptz,                  -- set once watched_segments reach 80%
  primary key (enrollment_id, video_id)
);

-- V1 level-quiz tries (whole quiz per try). No new rows once P6 ships; kept for history.
create table level_quiz_attempts (
  id              uuid primary key default gen_random_uuid(),
  enrollment_id   uuid not null references enrollments(id),
  level_id        uuid not null references levels(id) on delete cascade,
  attempt_no      int  not null,
  answers         jsonb not null default '[]',
  correct_count   int  not null,
  question_count  int  not null,
  passed          boolean not null,
  submitted_at    timestamptz not null default now(),
  unique (enrollment_id, level_id, attempt_no)
);

create table attempts (
  id             uuid primary key default gen_random_uuid(),
  enrollment_id  uuid not null references enrollments(id),
  attempt_no     int  not null,
  status         text not null default 'in_progress'
                 check (status in ('in_progress', 'submitted')),
  submit_reason  text check (submit_reason in ('learner', 'due_date')),
  started_at     timestamptz not null default now(),
  submitted_at   timestamptz,
  score_points   int,                                -- numeric(6,2) in V2 (partial credit)
  max_points     int,
  score_pct      numeric(5,2),
  unique (enrollment_id, attempt_no)
);

-- At most one open attempt per enrollment: blocks duplicates from refreshes and extra tabs
create unique index one_open_attempt_per_enrollment
  on attempts (enrollment_id) where status = 'in_progress';

create table answers (
  id                   uuid primary key default gen_random_uuid(),
  attempt_id           uuid not null references attempts(id),
  question_id          uuid not null references questions(id),
  selected_option_ids  uuid[] not null default '{}',
  is_correct           boolean,                       -- set at submit; admin-only
  points_awarded       int,                           -- set at submit; admin-only; numeric(6,2) in V2
  saved_at             timestamptz not null default now(),
  unique (attempt_id, question_id)
);

create table activity_log (
  id             bigint generated always as identity primary key,
  actor_user_id  uuid,                                -- null for 'system'
  action         text not null,    -- e.g. 'course.published', 'enrollment.created', 'video.completed', 'attempt.submitted'
  course_id      uuid,
  enrollment_id  uuid,
  details        jsonb,
  created_at     timestamptz not null default now()
);
create index activity_log_course_idx on activity_log (course_id, created_at);
```

V1 migrations (never edit them):
- `20261104120000_initial_schema.sql`: the first ten tables and the functions in section 9.
- `20261104130000_first_admin.sql`.
- `20261105100000_compute_pass_fail.sql`: drops the stored `attempts.passed`; pass/fail is computed (9.3).
- `20261105120000_foreign_key_indexes.sql`.
- `20261116100000_levels_and_level_quizzes.sql`: `levels`, `level_quiz_attempts`, `level_id` columns, `level_passed`, `submit_level_quiz`, and the level rules in `record_video_progress`, `start_attempt` and `submit_attempt`.

#### 6.1.2 V2 changes (new migrations in phases P2 and P3)

V2 runs before the pilot, on test data only, so its migration also moves existing rows into the new tables (every existing video gets a lesson in its current order). It is still a **new** migration file; V1 migrations are never edited.

- **P2: `20261204100000_v2_expand.sql`** adds everything below **except** the two `numeric(6,2)` type changes, and backfills one `kind = 'video'` lesson per existing video (`position` = its order inside its level). It also adds indexes on `lesson_progress (lesson_id)`, `quiz_checks (question_id)` and `points_ledger (enrollment_id)`, and `quiz_checks.check_no >= 1`. Until P6, the V1 builder (`PUT /admin/courses/:id/content`, duplicate) writes a lesson for every video it writes, so lessons stay in step with videos. The admin report already casts `score_points`, `max_points` and `points_awarded` to `float8`, so it works before and after the type change.
- **P3: `20261204130000_v2_functions.sql`** changes `answers.points_awarded` and `attempts.score_points` to `numeric(6,2)`, together with the functions: helpers `level_cleared`, `item_done`, `lesson_locked`, `level_quiz_locked`, `all_items_done`, `award_points`, `mark_answer` (marks one answer of any type: credit 0..1 and `parts`); new `open_lesson`, `complete_lesson`, `check_quiz_question` (also returns `practice`: re-checking a solved question or a cleared module stores and earns nothing); updated `record_video_progress`, `start_attempt`, `submit_attempt` with the same arguments and results as before; `level_passed` wraps `level_cleared`. `auto_submit_overdue` is unchanged (it calls `submit_attempt`). Refusals: `lesson_locked`, `not_opened`, `lesson_is_video`, `items_not_done`, `level_locked`, `question_not_in_quiz`, `bad_response`, `option_not_in_question`.

```sql
-- Courses: builder step, category, cover image
alter table courses add column category   text not null default 'communication'
                                           check (category in ('communication'));   -- the only category in the pilot
alter table courses add column cover_path text;                                    -- object path in the 'covers' bucket
alter table courses add column build_step int  not null default 1
                                           check (build_step between 1 and 4);     -- furthest builder step reached

-- Modules: a one-line goal
alter table levels add column goal text;

-- Items in a module, in order (9.9)
create table lessons (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references courses(id) on delete cascade,
  level_id   uuid not null references levels(id) on delete cascade,
  position   int  not null,                                   -- order inside the module
  kind       text not null check (kind in ('video', 'slides', 'document', 'reading', 'link')),
  title      text not null,
  video_id   uuid unique references videos(id) on delete cascade,  -- kind 'video'
  file_path  text,                                            -- kinds 'slides', 'document': object path in that bucket
  url        text check (url ~ '^https?://'),                 -- kind 'link'
  body       text,                                            -- kind 'reading': plain text
  unique (level_id, position),
  check ((kind = 'video')                     = (video_id  is not null)),
  check ((kind in ('slides', 'document'))     = (file_path is not null)),
  check ((kind = 'link')                      = (url       is not null)),
  check ((kind = 'reading')                   = (body      is not null))
);
create index lessons_course_idx on lessons (course_id);

-- Opened / done for items that are not videos (videos complete through video_progress)
create table lesson_progress (
  enrollment_id  uuid not null references enrollments(id),
  lesson_id      uuid not null references lessons(id) on delete cascade,
  opened_at      timestamptz not null default now(),
  completed_at   timestamptz,                                 -- "Mark as done"; refused before opened_at
  primary key (enrollment_id, lesson_id)
);

-- Seven question types (9.10)
alter table questions drop constraint questions_type_check;
alter table questions add constraint questions_type_check
  check (type in ('single', 'multiple', 'true_false', 'scenario', 'matching', 'ordering', 'fill_blank'));
alter table options add column match_text text;           -- 'matching': the correct right-hand side; never sent to learners
alter table answers add column response jsonb;            -- 'matching', 'ordering', 'fill_blank' answers (shapes in 9.10)
alter table answers  alter column points_awarded type numeric(6,2);   -- partial credit (9.3)
alter table attempts alter column score_points  type numeric(6,2);

-- Every check of a module-quiz question (9.8)
create table quiz_checks (
  id             uuid primary key default gen_random_uuid(),
  enrollment_id  uuid not null references enrollments(id),
  question_id    uuid not null references questions(id) on delete cascade,
  check_no       int  not null,                             -- 1 = first check
  response       jsonb not null,                            -- the learner's answer (shapes in 9.10)
  correct        boolean not null,
  parts          jsonb,                                     -- which parts of the learner's own answer were right (9.8)
  checked_at     timestamptz not null default now(),
  unique (enrollment_id, question_id, check_no)
);

-- Points (9.11)
create table point_values (
  kind    text primary key check (kind in ('video', 'item', 'question_first', 'question_later',
                                           'module_cleared', 'course_completed')),
  points  int  not null check (points >= 0)
);
insert into point_values values
  ('video', 10), ('item', 5), ('question_first', 10), ('question_later', 5),
  ('module_cleared', 20), ('course_completed', 50);
-- The final test pays its score % (rounded), so it has no row here.

create table points_ledger (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references users(id),
  enrollment_id  uuid not null references enrollments(id),
  source_kind    text not null check (source_kind in ('lesson', 'question', 'module', 'final_test', 'course')),
  source_id      uuid not null,                             -- the lesson, question, level, attempt or course
  points         int  not null check (points >= 0),
  created_at     timestamptz not null default now(),
  unique (user_id, source_kind, source_id)                  -- each thing pays once
);
create index points_ledger_user_idx on points_ledger (user_id, created_at);
```

Every new table gets RLS on with no policies and the revokes in 6.2; every new function gets `revoke execute`. `scripts/check-rls.sql` and `supabase/tests/functions_test.sql` are extended in the same step.

#### 6.1.3 Values shown in the UI that are not stored

- **Item done:** a video lesson whose `video_progress.completed_at` is set; any other lesson whose `lesson_progress.completed_at` is set.
- **Item locked:** an earlier item in the same module is not done, or an earlier module is not cleared.
- **Question solved:** the learner has a `quiz_checks` row for it with `correct = true`. **Right first time:** that row has `check_no = 1`.
- **Module quiz locked:** an item in the module is not done (or an earlier module is not cleared).
- **Module cleared:** every question in the module's quiz is solved. A module with no quiz questions counts as cleared (V1 courses); publishing a V2 course requires a quiz in every module (9.13).
- **Final test locked:** any module is not cleared.
- **Overdue:** a due date is set, `now() > due_at`, and the enrollment is not `completed`.
- **Points total:** the sum of the user's `points_ledger` rows. **Points available** in a course: worked out from its items, questions and modules with `point_values`, plus 100 for the final test and the completion bonus.
- **Rank:** from the points total (9.11).
- **Pass/fail:** computed from the score and the current pass mark (9.3), admin views only.

### 6.2 Row Level Security

**Rule: the public (anon) key can read and write nothing.** RLS is enabled on every table and **no policies are created on purpose**. Only the API can access data. It connects with `DATABASE_URL` as the owner role (`postgres`), which owns the tables and bypasses RLS, so `DATABASE_URL` is as sensitive as a service role key. The app never uses Supabase's Data API or the anon key; keep the Data API off in Supabase settings, and keep the revokes below anyway.

```sql
-- 1. Enable RLS on every table (V1 tables shown; every V2 table too). No policies = no access for anon/authenticated.
alter table users          enable row level security;
alter table courses        enable row level security;
alter table videos         enable row level security;
alter table questions      enable row level security;
alter table options        enable row level security;
alter table enrollments    enable row level security;
alter table video_progress enable row level security;
alter table attempts       enable row level security;
alter table answers        enable row level security;
alter table activity_log   enable row level security;

-- 2. Belt and braces: remove table and sequence privileges from the public roles.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- 3. Make future tables and functions private by default.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
```

**Database functions are the most common RLS leak.** Postgres lets everyone execute a new function by default, and Supabase's Data API exposes functions as endpoints. For every function you create:

```sql
revoke execute on function start_attempt(uuid) from public, anon, authenticated;
-- repeat for every function. No grant is needed: the API connects as the owner role.
```

**Storage (from P4):** the three buckets (6.3) are private and have **no policies** on `storage.objects`, so the anon and authenticated keys can't list, read or write any file. Files are reached only through signed URLs that the API creates with `SUPABASE_SECRET_KEY`.

#### RLS verification checklist (run before every release)

- [ ] Supabase dashboard › Advisors › Security shows no "RLS disabled" warnings.
- [ ] Using only the anon key, `select * from <table>` returns an error or zero rows for **each** table.
- [ ] Using only the anon key, `insert`/`update`/`delete` fails on each table.
- [ ] Using only the anon key, calling each database function through `rpc()` returns *permission denied*.
- [ ] Using only the anon key, listing or downloading from each Storage bucket fails.
- [ ] Supabase dashboard › Storage: the three buckets of 6.3 are private, have exactly the types and size limits listed there, and have **no policies** (`scripts/check-rls.sql` can't see Storage, so this is checked by hand, or with `select id, public, file_size_limit, allowed_mime_types from storage.buckets` and `select count(*) from pg_policies where schemaname = 'storage'`, which must be 0).
- [ ] As a learner, `POST /api/admin/courses/<id>/files` and `GET /api/admin/courses/<id>/files/...` answer 403.
- [ ] The frontend build contains no server secrets (search the built JS for `postgres://`, `DATABASE_URL` and `sb_secret`).
- [ ] In the browser network tab during a course, no response contains `is_correct`, `match_text`, `points_awarded`, `pass_percentage`, the final test's pass/fail, a correct order or an accepted blank.
- [ ] Signed in as learner A, no request returns learner B's enrollments, progress, checks, points or attempts.
- [ ] On the production URL, test sign-in is refused.
- [ ] Signing in with an email outside `ALLOWED_EMAIL_DOMAINS` creates no session.
- [ ] A POST to the API from another origin is refused.

### 6.3 File storage buckets (set up 4 Dec 2026, P4)

| Bucket | Holds | Allowed types | Max size |
|---|---|---|---|
| `covers` | Course cover images | JPEG, PNG, WebP | 5 MB (the browser also shrinks the image before upload) |
| `documents` | Document items | PDF | 5 MB |
| `slides` | Slides items (decks saved as PDF) | PDF | 15 MB |

Type and size limits are set **on each bucket**, so Storage itself refuses anything else. The API checks the same limits first (`server/lib/storage.ts`, `BUCKETS`; 5 MB = 5,242,880 bytes): the wrong type answers 422 `file_type_not_allowed`, too large 422 `file_too_large`, both with the limit. Object paths are chosen by the API: `<course id>/<random uuid>.<ext>`, never the uploader's file name. Supabase Free allows 50 MB per file and 1 GB in total for the organisation (this is its only project), plus about 10 GB of downloads a month. How upload and viewing work: 9.12.

---

## 7. API

One Hono app (`server/app.ts`), run on Vercel through a single entry file, `api/index.ts`. Shared code lives in `server/lib/` (`db.ts`, `identity.ts`, `workos.ts`, `youtube.ts`, `csv.ts`, and in V2 `storage.ts` and `points.ts`).

- **Sign-in routes:** `/api/auth/*`, in `server/auth/`. No sign-in required.
- **Learner routes:** `/api/*`, in `server/learner/`. Middleware: a signed-in user is required.
- **Admin routes:** `/api/admin/*`, in `server/admin/`. Middleware: a signed-in user with `role = 'admin'` is required.
- Each group has a thin `index.ts` that runs its check once, then hands off to a handler in its `routes/` folder (one file per area). No handler runs before the check.
- Every route validates its request body with Zod.
- Learner routes **never** return the answer key in any form (`options.is_correct`, `options.match_text`, correct option ids, the correct order, accepted blanks), `answers.is_correct`, `answers.points_awarded`, the final test's pass/fail or `courses.pass_percentage` (9.4).
- The site and the API share one domain, so no CORS headers are sent. Every non-GET request must have an `Origin` matching the site's own host (`server/lib/origin.ts`).

In the tables below, **V2 new** and **V2 changed** mark what phases P5 (learner) and P7 (admin) build; unmarked routes are built and stay as they are.

### 7.1 Public

| Method & path | Purpose |
|---|---|
| `GET /api/health` | `{ ok, db, testSignin }`: checks the database connection (503 when it is down) and says whether test sign-in is on. No user data. Also called once a day by a Vercel Cron job (`vercel.json`), which did not stop the database pausing (0.3) |

### 7.1a Sign-in (`/api/auth`)

| Method & path | Purpose |
|---|---|
| `GET /auth/signin` | Redirect to the WorkOS sign-in page (section 4.3) |
| `GET /auth/callback` | WorkOS returns here; exchange the code, check the domain, create the session cookie, redirect to `/` |
| `POST /auth/signout` | Clear the session cookie and redirect to WorkOS's logout URL |

### 7.2 Learner (`/api`)

| Method & path | Purpose |
|---|---|
| `GET /me` | **V2 changed.** The signed-in user (name, email, role) and `points: { total, last_7_days, rank: { name, min }, next_rank: { name, min } \| null }` |
| `GET /courses` | **V2 changed.** Published courses, plus archived ones I'm enrolled in (I keep my results), each with: my enrollment state, modules cleared of total (a module counts once its quiz is cleared and its items are done) and how many of them had every question right at the first check, items done of total, points earned and available, the next item to continue, whether it has a cover, my score if completed. First submits any of my open attempts that are past their due date |
| `GET /courses/:id/cover` | **V2 new.** Redirects (302) to a short-lived signed URL for the course's cover image; 404 if none. Allowed for courses I can see |
| `POST /courses/:id/enroll` | Enroll myself in a published course that isn't past its due date. Idempotent. An unpublished course I'm not in answers 404 |
| `GET /courses/:id` | **V2 changed.** A published course (or one I'm enrolled in): points earned and available; modules in order, each with title, goal, unlocked, cleared, points, its items in order (id, kind, title, length or page count when known, done, unlocked, points; for videos also the video id and resume position) and its quiz (question count, solved count, unlocked, cleared); the final test (state: not enrolled / locked / available / in progress / completed / closed, question count, my score). Anything else answers 404 |
| `POST /videos/:id/progress` | Body: `{ segments: int[], position: int }`. Records watched segments (9.1). Returns my progress for that video, and in V2 the points earned if this report completed it |
| `POST /videos/:id/error` | Body: `{ code: int }`. The player couldn't play this video; logs `video.unavailable` with the YouTube error code (9.1) |
| `POST /lessons/:id/open` | **V2 new.** For a slides, document, reading or link item that is unlocked: records "opened" and returns `{ kind, url }` (a signed URL valid about 10 minutes for PDFs, the web address for links) or `{ kind, body }` for readings, with `done` and `read_only`. Refused for videos and locked items. After the due date, or once the course is archived, an unlocked item still opens to view (`read_only: true`) but nothing is recorded (decided 4 Dec 2026, P5) |
| `POST /lessons/:id/done` | **V2 new.** "Mark as done" for an opened, non-video item. Idempotent. Returns `{ done, points_earned }` |
| `GET /levels/:id/quiz` | **V2 changed.** A module quiz I can take (earlier modules cleared, this module's items done): the questions in my shuffled order, each with its type, text and what to answer (9.10: options, right-hand choices or steps, all shuffled; **no answer key**), and whether it is solved; whether the module is cleared (then the quiz is practice) and the next module |
| `POST /levels/:id/quiz/check` | **V2 new.** Body: `{ question_id, response }` (shapes in 9.10). Checks one question (9.8). Returns `{ correct, parts, points_earned, module_cleared, practice }`, never the correct answer |
| `POST /levels/:id/quiz` | **V1 only.** Whole-quiz try; no screen uses it after P6; removed in P9 |
| `POST /courses/:id/attempt` | Start the final test, or return the open attempt. Refused unless every module is cleared and attempts remain |
| `GET /attempts/:id` | Final-test questions (all types, options shuffled; **no answer key**) and my saved answers |
| `PUT /attempts/:id/answers` | Body: `{ question_id, selected_option_ids?, response? }` (**V2:** `response` for match pairs, order the steps and fill the blank). Upserts one answer. Refused once the attempt is submitted or past the due date, if an option or step isn't from that question, or if a single-answer question gets more than one option |
| `POST /attempts/:id/submit` | Body: all answers (final snapshot). Scores and returns `{ score_pct, points_earned }` only |

Every route checks that the course, item, question or attempt belongs to an enrollment of the signed-in user.

### 7.3 Admin (`/api/admin`)

| Method & path | Purpose |
|---|---|
| `GET /courses` | **V2 changed.** `summary` (published, drafts, learners enrolled, completions) and every course with status, `build_step`, modules, items, questions, enrolled, completed, average score |
| `POST /courses` | **V2 changed.** Body: `{ title, outline?: string[] }` (also `description`, `pass_percentage`, `due_at`). Creates a draft with one module ("Module 1"), or one empty module per non-empty outline line (at most 20, else 422 `too_many_modules`). ("Copy a course" uses duplicate.) |
| `GET /courses/:id` | **V2 changed.** The course with its modules (each with goal, items and quiz questions), the final-test questions, all with options and answer keys (`is_correct`, `match_text`), cover, `build_step` |
| `PUT /courses/:id` | **V2 changed.** Title, description, due date, category, `cover_path`, pass mark, `build_step` (draft only; `build_step` never goes down). Only the fields sent change. `cover_path` must be a cover uploaded for this course (`<course id>/<uuid>.<ext>`) or the one it already has (a copy keeps the original's); otherwise 422 `file_not_in_course` |
| `PUT /courses/:id/pass-mark` | Change the pass mark of a published course; pass/fail updates for everyone straight away; logged as `course.pass_mark_changed` |
| `GET /courses/:id/cover` | **V2 new.** Redirect to a signed URL for the cover (drafts included) |
| `POST /courses/:id/files` | **V2 new.** Body: `{ bucket: 'covers' \| 'documents' \| 'slides', content_type, size }`. Draft courses only (409 `not_draft`); checks the type and size against 6.3 (422), picks the path and returns 201 `{ bucket, path, upload_url }`. The signed upload URL writes that one path only, once; Storage fixes its lifetime at 2 hours. Logged as `file.upload_started` |
| `GET /courses/:id/files/:bucket/:name` | **V2 new.** Redirect (302, `no-store`) to a 10-minute signed URL for the file in that bucket, for the builder and the preview: the course's cover or item PDF whose path ends in `/<name>` (a copied course's files sit under the original's folder, 9.12), or else `<course id>/<name>` (a new upload not saved yet). `name` must be `<uuid>.<ext>` with an extension the bucket accepts; 404 otherwise or when the file isn't there |
| `POST /videos/check` | Body: `{ url }`. Returns the YouTube id and title, and whether the video can be embedded |
| `PUT /courses/:id/content` | **V2 changed.** Body: `{ modules: [{ title, goal, items[], questions[] }], final_questions[] }`. Replaces the whole path in one transaction (draft only): modules in order, each module's items in order (`{ kind, title }` plus `youtube_video_id` and `duration_seconds`, `file_path`, `body` or `url`) and quiz questions of any type (`{ type, text, points, options: [{ text, is_correct, match_text }] }`, stored as in 9.10; true/false takes the options True and False), and the final test. A draft may be incomplete (empty module titles or question texts, too few options); the publish checks catch it. A PDF's `file_path` must be uploaded for this course or already be in the course (422 `file_not_in_course`). Saving in this shape sets `build_step` to at least 2. The builder saves through this. **Until P9** the V1 body `{ levels: [{ title, videos, questions }], final_questions }` is accepted too |
| `GET /courses/:id/preview` | **V2 new.** The course as a learner would see it (the learner shape of 7.2), any status, everything unlocked, nothing recorded: points, modules with items (with each reading's text, link's address and PDF's `file_url` through the admin file route) and their quiz questions, and the final test's questions, all in the learner shape with **no answer key**. The preview checks answers in the browser with the admin's own copy of the key |
| `POST /courses/:id/publish` | Validate (9.13) and lock. Problems answer 422 `cannot_publish`; for V2 content each problem is `{ message, step, level_id, item_id, question_id }` (where to fix it), for V1 content a list of messages (until P9) |
| `GET /courses/:id/publish-check` | **V2 new** (P8). The publish checks without publishing, for the builder's Review & publish step: `{ checks: 'v1' \| 'v2', problems }`, the same problems `POST /publish` would answer with (empty when it can be published). Drafts only (409 `not_draft`); read-only, nothing logged |
| `POST /courses/:id/duplicate` | Copy as a new draft: modules, items, questions, cover and file references (the files themselves are shared). The only way to change a published course |
| `POST /courses/:id/archive` | Hide from the course list; enrolled learners keep their results |
| `POST /courses/:id/assign` | Body: `{ emails[] }` (up to 500). Published courses that aren't past their due date only. Creates missing users (allowed domains only) and enrollments with `source = 'admin'`. Returns `{ enrolled, already_enrolled, rejected[] }`, each rejected entry with its reason |
| `GET /users` | Search and list users |
| `PUT /users/:id/role` | Make a user an admin or a learner. An admin can't change their own role; logged as `user.role_changed` |
| `GET /courses/:id/tracking` | **V2 changed.** Enrollments with person, source, modules cleared, items done, status, score, pass/fail |
| `GET /enrollments/:id/report` | **V2 changed.** Each item's done date; each module quiz question's number of checks and whether it was right first time; module cleared dates; every final-test attempt with every answer, its credit and correctness |
| `GET /courses/:id/stats` | **V2 changed.** Enrolled, items done, completed, pass rate, average score; per module: cleared, and % of its questions right first time; per module-quiz question: % right first time; per final-test question: average credit |
| `GET /courses/:id/export` | CSV of results (9.6) |

Points are not shown on admin screens; HR results stay score %, pass/fail and the CSV.

---

## 8. Frontend

**Navigation:** My learning, Course catalog; then, for admins only, after a divider: **Create course**, **Manage courses**, **Users**. The header shows the signed-in person's points (for example "340 pts"), admins included, since they can also take courses. Every screen says "Module", never "Level".

| Route | Screen |
|---|---|
| `/signin` | "Sign in with your company email" button (goes to `/api/auth/signin`); locally, test sign-in. Shows "Use your company email" after a refused domain |
| `/` | Dashboard: "Welcome back" and "N more points to reach *rank*"; tiles for total points (+ last 7 days), rank with a progress bar, modules cleared (and how many with every question right first time), courses completed; a **Continue** card with the module path, points earned of available and the next item (type, length, points); My courses with points and status; a "How you earn points" panel |
| `/courses` | Course catalog: published courses with cover and outcome; enroll |
| `/courses/:id` | Course page: points earned of available with a bar; cleared modules collapsed to one line; the current module's items with type, done state and points, Resume on the next one, later items and the quiz locked; later modules with item counts; the final test with its question count and "up to 100 pts" |
| `/courses/:id/videos/:videoId` | Video item: player with progress ("Watched 64% — 80% finishes this item"); afterwards points the way to the next item or the module quiz |
| `/courses/:id/items/:lessonId` | Slides or document item: the PDF in the page on computers, "Open PDF" on phones, then **Mark as done**. Reading item: the text, then Mark as done. Link item: "Open link" (new tab), then Mark as done |
| `/courses/:id/levels/:levelId/quiz` | Module quiz, one question at a time with a progress bar: answer, **Check**, see right or which parts are wrong (9.8), fix and check again; points shown as earned; "Module cleared" at the end. A cleared module's quiz opens as practice |
| `/courses/:id/assessment` | Final test: every question type, autosave, unanswered warning, submit confirmation, score and points |
| `/admin` | Manage courses: tiles (published, drafts, learners enrolled, completions); tabs All / Published / Drafts / Archived and search; table of course, status, modules, items, questions, enrolled, completed, average score and an action: **Continue building** (drafts, with "Draft · step N of 4") or **Results**; a **Create course** button |
| `/admin/create` | Create course, step 1 for a new course: start from Blank, Copy a course (pick one) or Paste an outline |
| `/admin/courses/:id/build?step=1…4` | The builder for a draft (9.13): a left rail with the four steps (free to move between); **Preview as learner** and **Save draft** always visible |
| `/admin/courses/:id/preview` | Preview as learner (read-only; nothing recorded) |
| `/admin/courses/:id` | A published or archived course: read-only summary, pass mark, assign, duplicate, archive, link to results |
| `/admin/courses/:id/results` | Stats, assign by email, everyone's modules cleared, items done, score and pass/fail, module and question first-time rates, final-test question credit, CSV download |
| `/admin/enrollments/:id` | One person's report (7.3) |
| `/admin/users` | Search users, make someone an admin or a learner |

All server calls go through `web/src/api/learnerApi.ts` and `web/src/api/adminApi.ts`. The only other network calls are the YouTube player and uploads and file views through signed Storage URLs that those API calls return.

---

## 9. Core rules

### 9.1 Video watch tracking

Built in V1; unchanged in V2, except that completion also finishes the video's item and awards its points.

- **Segments:** each video is split into 5-second segments. `videos.duration_seconds` is read from the YouTube player in the admin's browser when the video is added; if YouTube can't be reached from that browser (e.g. a blocked network), the admin types the length (minutes:seconds).
- **Browser:** while the video is playing and the tab is visible, the page records which segments the playhead passes through. It reports them every ~15 s, on pause, on end, and when the page is hidden or closed (`fetch` with `keepalive`).
- **Server (`record_video_progress` function, one transaction):**
  1. Rejects the report if the video's item is locked (9.9) or the course is past its due date.
  2. Credits only **new** segments, and at most as many as could have been played since the last report at 2× speed, plus one. A script cannot post "everything watched" in one call. The first report for a video credits at most one segment, so the player sends a report as soon as playback starts.
  3. Saves the resume position and the report time.
  4. Sets `completed_at` once `watched_segments * 100 >= 80 * total_segments`. Once complete, it stays complete. **80% for every video**; there is no per-video setting.
  5. On completion: logs `video.completed` and (V2) awards the video's points (9.11).
- **Seeking is allowed** (no hidden controls; YouTube forbids covering its player). Skipped parts simply aren't credited. The page shows how much is watched and that 80% finishes the item.
- **Not counted:** playback in a hidden tab. Muted playback **is** counted (people watching with captions).
- **Player settings:** `youtube-nocookie.com`, `rel=0`, `playsinline=1`, `enablejsapi=1`.
- **Referrer:** YouTube refuses to play embeds without a `Referer` header (error 153). The site uses `Referrer-Policy: strict-origin-when-cross-origin`, which sends only our domain to YouTube.
- **Unavailable video:** if the player reports an error, the page shows "This video is unavailable. Contact HR." and the API logs it. Publishing re-checks that every video is still embeddable.

### 9.2 Final-test attempts

Starting and submitting are Postgres functions that the API calls with plain SQL. Each runs as one transaction.

**`start_attempt(enrollment_id)`**

1. If an `in_progress` attempt exists, return it (resume).
2. Otherwise check: course is `published`, not past `due_at`, every module cleared (V1: every video complete and every level passed), `attempts_used < max_attempts`.
3. Insert the attempt with `attempt_no = attempts_used + 1`, increment `attempts_used`, and set the enrollment to `assessment_in_progress`.
4. The unique index on open attempts guarantees two simultaneous Start clicks create only one attempt.

**Saving answers:** the browser saves each answer as soon as it changes (debounced ~500 ms) and shows *Saved / Saving… / Not saved*. Failed saves retry. The server rejects saves unless the attempt is `in_progress` and not past the due date, and checks every option or step belongs to that question.

**`submit_attempt(attempt_id, answers)`**

1. Lock the attempt row (`select … for update`).
2. If already `submitted`, return the stored score (double-clicks and second tabs are harmless).
3. Upsert the final answers. Only final-test questions (no level) are accepted and scored.
4. Score every final-test question (9.3) and write `is_correct` and `points_awarded`.
5. Write `score_points`, `max_points`, `score_pct`, `submitted_at`, `status = 'submitted'`.
6. Update the enrollment: `best_score_pct`, `status = 'completed'`, `completed_at`.
7. (V2) Award the final-test points (the score %, rounded) and the course-completion bonus (9.11).
8. Insert an `activity_log` row.

There is no checking during the final test and no feedback per question; the learner sees only the score (9.4).

### 9.3 Scoring the final test

Every final-test question is worth its `points` (the builder uses 1, so every question weighs the same).

| Type | Credit |
|---|---|
| Single choice, true/false, scenario | Full if the one selected option is the correct one, else 0 |
| Multiple choice | Full only if the selected set exactly equals the correct set (all-or-nothing) |
| Match pairs | **Partial:** points × (right pairs ÷ pairs) |
| Order the steps | **Partial:** points × (steps in the right position ÷ steps) |
| Fill the blank | Full if the typed answer matches an accepted answer after lower-casing, trimming and collapsing spaces; a typo is wrong |
| Unanswered | 0. The UI warns "*N* questions unanswered — submit anyway?" |

- `points_awarded` is rounded to 2 decimals; `is_correct` is true only for full credit.
- `score_pct = round(score_points * 100.0 / max_points, 2)`.
- **Pass/fail is not stored.** Admin views compute it when they read results: `score_points * 100 >= pass_percentage * max_points`, using the course's **current** pass mark. The default pass mark is 70%. Admins can change it at any time, even after publishing; scores never change, only who counts as passed. Learners never see pass/fail.
- With retakes turned on later, the enrollment's result is its **best** attempt.

### 9.4 What learners see

- **Final test:** their score % and the date, and the points it earned. **Never** pass/fail, the pass mark, which questions were right or wrong, or any correct answer.
- **Module quizzes:** whether each check is right and, when it isn't, which parts of **their own** answer are right or wrong (9.8). Never the correct option, the correct matches, the correct order or the accepted blanks, in any form.
- **Progress and points:** items done, modules cleared, points and rank.
- All of this is enforced by the API, not just hidden in the UI.

### 9.5 Due dates and auto-submit

Due dates are optional. When set: after `due_at`, items, module quizzes and the final test are read-only and the learner sees their results only. Items they could reach still open to view, but opening is not recorded and Mark as done is refused (the same once a course is archived). An attempt left open at the due date is submitted automatically **on demand** with its saved answers (`submit_reason = 'due_date'`, points awarded as on a normal submit), by `auto_submit_overdue(course_id)`, which runs at the start of learner requests for that course and admin tracking, report, stats and export requests. No scheduled job.

### 9.6 Export

One row per enrollment: name, email, employee code, source, enrolled at, items done, modules cleared, status, score %, passed, completed at. (Until P7 the CSV had "Videos completed" and "Levels passed" in their place; for V1 courses the values are the same.) Dates are India time (`YYYY-MM-DD HH:MM`). Any cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with `'`, so Excel won't treat it as a formula. The file starts with a UTF-8 byte-order mark so Excel reads names correctly. Points are not exported.

### 9.7 Editing after publishing

Published courses are read-only, except the pass mark (9.3). To change items, files or questions, duplicate the course, edit the copy, publish it and assign it. Archive the old one. This keeps every stored score explainable.

### 9.8 Modules (levels) and module quizzes

V1 (16 Nov 2026) made courses a Duolingo-like path of levels. V2 (1 Dec 2026) renames them **modules** on screen and changes how their quizzes work.

- A course is an ordered list of modules. Each module has a title, a one-line goal, its items (9.9) and a **module quiz** of 3–10 questions (5 suggested). Questions with no level form the **final test**.
- The module quiz unlocks when every item in the module is done. The next module unlocks when the quiz is cleared. The final test unlocks when every module is cleared.
- **One question at a time.** The learner answers and presses **Check**; `check_quiz_question(enrollment, question, response)` runs as one transaction:
  1. checks the course is open and not past due, and the module's quiz is unlocked;
  2. checks the response belongs to that question (its own options or steps) and has the right shape (9.10);
  3. marks it, stores a `quiz_checks` row (`check_no` counts up), and works out `parts`;
  4. if this check solves the question for the first time, awards 10 points (right at check 1) or 5 (right later) (9.11);
  5. if every question in the module is now solved, awards the module bonus and logs `module.cleared`;
  6. returns `correct`, `parts`, `points_earned` and `module_cleared`.
- **A wrong check never shows the correct answer.** It shows only which parts of the learner's own answer are right:

| Type | After a wrong check |
|---|---|
| Single choice, true/false, scenario | The chosen option is marked wrong and can't be picked again |
| Multiple choice | Each selected option is marked right or wrong; "You missed some" if a correct option wasn't selected |
| Match pairs | Each pair is marked right or wrong; the learner re-pairs the wrong ones |
| Order the steps | Each step in the right place is marked right, the others wrong |
| Fill the blank | Marked wrong; try again |

- The learner fixes the answer and checks again, **as often as needed**; there are no hints. The module is **cleared** when every question is solved, so every learner who finishes ends at 100%. What separates learners is **points** (right first time or not) and the admin's first-time statistics.
- Questions come in a shuffled order per learner; options, right-hand choices and steps are reshuffled every time a question is shown again.
- Leaving and coming back keeps solved questions solved.
- After clearing, the quiz can be taken again as **practice**: answers are checked the same way, nothing is stored and nothing is earned.
- **V1 (on screen until P6; its server code is removed in P9):** the whole quiz is answered, then checked once by `submit_level_quiz`; all correct in one try passes, otherwise the learner sees which questions were wrong and retries the whole quiz (`level_quiz_attempts`).

### 9.9 Items and when they are done (V2)

| Item | Source | Done when | Points |
|---|---|---|---|
| Video | YouTube link, checked as embeddable (9.1) | 80% watched | 10 |
| Slides | PDF upload, up to 15 MB (decks are saved as PDF first; PowerPoint: *Save as PDF → Minimum size*) | Opened, then **Mark as done** | 5 |
| Document | PDF upload, up to 5 MB (Word files saved as PDF first) | Opened, then **Mark as done** | 5 |
| Reading | Plain text typed in the builder | Opened, then **Mark as done** | 5 |
| Link | Any `http(s)` web page | Opened (new tab), then **Mark as done** | 5 |

- Items unlock in order inside a module.
- "Opened" is recorded by the server (`open_lesson`) when the learner opens the item; `complete_lesson` refuses **Mark as done** until then. There is no minimum time and no "every slide viewed" rule (decided 1 Dec 2026; may be revisited).
- **Readings are plain text:** paragraphs and line breaks, and web addresses starting `http://` or `https://` become links. No other formatting, no HTML and no Markdown, so nothing typed in the builder can run as code (React escapes the text).
- PDFs show inside the page on computers; on phones they may open in a new tab or the phone's PDF viewer. Word and PowerPoint files are not accepted (browsers can't show them without sending them to a third-party viewer).
- Videos stay YouTube links only.

### 9.10 Question types (V2)

| Type (`questions.type`) | Admin writes | Learner does | Sizes the builder enforces (suggested) |
|---|---|---|---|
| Single choice (`single`) | Question, options, one correct | Picks one | 3–6 options (**4**) |
| Multiple choice (`multiple`) | Question, options, several correct | Picks all that apply | 3–6 options (**4–5**, 2–3 correct) |
| True/False (`true_false`) | A statement and whether it is true | Picks True or False | Always 2 options, "True" and "False". Easy to guess: **1–2 per quiz** |
| Scenario (`scenario`) | A situation and question (in the question text), options, one correct | Reads, picks one | 3–6 options (**4**). Branching comes later |
| Match pairs (`matching`) | Left items, each with its correct right-hand match | Picks a right-hand match for each left item | 3–6 pairs (**4**) |
| Order the steps (`ordering`) | Steps in the correct order | Puts shuffled steps in order | 3–6 steps (**4–5**) |
| Fill the blank (`fill_blank`) | A sentence with one blank written as `___`, and 1–5 accepted answers | Types the missing word or words | One blank |

Module quizzes have 3–10 questions (5 suggested); the final test 5–40 (15–20 suggested). Shuffling stops learners remembering positions; the guess chance on a first check is what the sizes keep low (50% for true/false, 25% for four options, about 4% for four pairs or steps).

**Storage and answer shapes**

| Type | Stored as | Learner receives | Learner sends (`response` or `selected_option_ids`) |
|---|---|---|---|
| Single, true/false, scenario, multiple | `options` with `is_correct` | Options (id, text), shuffled | `selected_option_ids: [uuid]` |
| Match pairs | One option per left item, `options.match_text` = its correct right-hand side | Left items (option id, text) and the distinct right-hand texts as a separate shuffled list (not linked to ids) | `response: { pairs: [{ option_id, match_text }] }` |
| Order the steps | One option per step; `options.position` = correct order | Steps (option id, text), shuffled | `response: { order: [option_id, …] }` |
| Fill the blank | Each accepted answer is an option with `is_correct = true` | Only the sentence (nothing else) | `response: { text }` |

The `parts` returned by a module-quiz check: multiple choice `{ selected: { <option_id>: true/false }, missed: bool }`; match pairs `{ <option_id>: true/false }`; order the steps `[true/false per position]`; the other types none.

### 9.11 Points and ranks (V2; values to be fine-tuned)

Points are for learners only, a game-like layer. They never affect scores, pass/fail or HR results. Modelled on W3Schools (points for every finished item, counting towards a rank), Microsoft Learn (each item's points shown before you start) and Trailhead (fewer points after a wrong try).

| Earned for | `point_values` kind | Points |
|---|---|---|
| Finishing a video | `video` | 10 |
| Finishing slides, a document, a reading or a link | `item` | 5 |
| A module-quiz question right at its first check | `question_first` | 10 |
| A module-quiz question right after one or more wrong checks | `question_later` | 5 |
| Clearing a module | `module_cleared` | +20 |
| The final test | (none) | The score %, rounded (0–100) |
| Completing a course (final test submitted) | `course_completed` | +50 |

- **Ranks** by total points (in `server/lib/points.ts`): Starter 0, Learner 100, Contributor 300, Achiever 600, Expert 1000. A full five-module course is worth about 580 points.
- **Each thing pays once.** Points are written to `points_ledger` in the same transaction that completes the item, solves the question, clears the module or submits the final test; the unique key on (user, source) stops double awards. Practice earns nothing.
- Values live in `point_values`, so they can be tuned by a migration without code changes. Admins can't edit them in the pilot.
- No leaderboards, leagues or streaks in the pilot. Test users get no backfilled points.

### 9.12 Files (V2)

- **Upload (admins, draft courses only):**
  1. The builder asks `POST /admin/courses/:id/files` for an upload link, giving the bucket, type and size.
  2. The API checks the admin role, the draft, the type and the size (6.3), picks the path and returns a signed upload URL for that one path (Storage gives it a fixed 2-hour lifetime; it can be used once).
  3. The browser uploads the file straight to Storage. This also avoids Vercel's 4.5 MB request limit.
  4. The builder then saves the path in the course (`cover_path`) or the item (`file_path`). Covers are shrunk in the browser (canvas, longest side 1600 px, JPEG or WebP) before upload.
- **Viewing:**
  - **Learners:** `POST /lessons/:id/open` checks the enrollment and that the item is unlocked, then returns a signed URL valid about 10 minutes. Covers go through `GET /courses/:id/cover`, which redirects to a fresh signed URL.
  - **Admins:** they get signed URLs through the admin routes.
- **The one exception** to "the browser never talks to Supabase": the browser reaches **Storage only**, and only through a signed URL the API made for one file. Database tables stay unreachable (6.2).
- `server/lib/storage.ts` calls the Storage REST API with `fetch` and `SUPABASE_SECRET_KEY` (no package).
- **Copying a course** reuses its files. Files are never deleted while any course refers to them; cleaning up unused files (for example from removed draft items) comes later.

### 9.13 Course builder and publish checks (V2)

**Create course: four steps.**
- Admins can move between steps freely. `courses.build_step` stores the furthest step reached, shown in Manage courses as "Draft · step N of 4".
- **Preview as learner** and **Save draft** are always visible.

1. **Basics.** Start from **Blank**, **Copy a course** (duplicate) or **Paste an outline** (each non-empty line becomes an empty module). Then:
   - title;
   - "What will people be able to do after this course?" (the description, shown on the course card);
   - due date (optional);
   - cover image (optional upload; without one the card uses the category colour).

   The category is stored as Communication; its field stays hidden until there is a second category.
2. **Modules & content.** The course outline on the left: modules with item counts, the final test, and + Add module. For the selected module:
   - title, goal, move up or down, remove;
   - its items, each showing type, title, source, "done when" and points;
   - **drag to reorder** (`@dnd-kit`, also works by keyboard);
   - a "⋯" menu on each item with **Move to module…** and Remove;
   - add an item: Video, Slides, Document, Reading, Link.
3. **Quizzes & final test.** For each module quiz and the final test:
   - the question list with each type (drag to reorder);
   - a type picker for the seven types and an editor for each (match pairs: left and right columns with + Add pair; order the steps: steps in the correct order; fill the blank: the sentence with `___` and the accepted answers);
   - a learner preview of the question being edited.

   **Import questions** (decided 2 Dec 2026): paste plain text into a box, see a preview, then add the questions to the quiz being edited (9.14).
4. **Review & publish.** The pass mark (default 70%), then every publish check below with a link to the step and item that fixes it, then **Publish**.

**Publish checks**
- At least one module; every module has a title, at least one item, and a quiz of 3–10 questions.
- The final test has 5–40 questions.
- Every item is complete:
  - videos still embeddable;
  - PDFs uploaded;
  - readings not empty;
  - links valid `http(s)` addresses.
- Every question has text and meets its type's rules (9.10):
  - single, scenario and true/false have exactly one correct option;
  - multiple choice has at least one;
  - option, pair and step counts are in range;
  - match pairs have different texts on each side, and steps different texts (P7);
  - fill the blank has exactly one `___` and 1–5 accepted answers.
- PDFs uploaded means the file is in its bucket (checked with Storage at publish, P7); a link is valid when it parses as an `http(s)` address with a dotted host name.
- **Which checks apply (until P9):** these V2 checks run for a course with `build_step` 2 or more (the V2 builder, a V2-shape save) or with anything only V2 can hold (an item that isn't a video, a goal, a new question type). Other content, as the V1 editor saves it, keeps the V1 checks (at least one video and one final-test question, every level a video, a quiz on each level when there are several, one correct option for single choice).


### 9.14 Import questions (V2)

Decided 2 Dec 2026. Admins can paste questions as plain text instead of typing them one field at a time. The text can be written anywhere: Google Docs, Word, an email, a review doc. The app has no AI and no transcript-to-questions feature; a **Copy format guide** button gives admins the format below to write by hand or to hand to a tool they already use.

**Flow:** on step 3 of the builder, for a module quiz or the final test:
1. **Import questions** opens a box. The admin pastes text and sees a **preview**: each question found, with its type, and every problem listed by question number (for example "Question 4: needs 3–6 pairs").
2. **Add N questions** adds the questions without problems to the end of that quiz. Questions with problems are left out until the text is fixed.
3. Added questions then appear in the normal editor, where they can be changed. They are saved with the course (`PUT /admin/courses/:id/content`); there is no separate import endpoint.

**Format.** A question starts on a line with its number and a full stop (`1.`; `1)` also works, except inside an `[order]` question, where `1)` lines are its steps). An optional **tag** right after the number gives its type. Without a tag the V1 format applies: one option marked `(correct)` makes single choice, several make multiple choice.

```
1. What does email etiquette mean?
A. Replying within an hour
B. Using appropriate language (correct)
C. Writing short emails

2. [true/false] Teams chat is fine for a production outage.
Answer: false

3. [scenario] Your manager pings "quick call?" at 7 pm. What do you do?
A. Ignore it until morning
B. Reply with when you can talk (correct)
C. Call back straight away

4. [match] Match each situation to the best channel
Production is down for a client = Teams call
Weekly update to the client = Email
Quick yes/no from a teammate = Teams chat

5. [order] Put a status update in the right order
1) What I finished
2) What I'm doing next
3) What is blocking me

6. [blank] Reply to client emails within ___ hours.
Answer: 24 | twenty-four
```

| Tag | Type | Lines after the question |
|---|---|---|
| none, `[single]` or `[multiple]` | Single or multiple choice | Options `A.` to `F.`; `(correct)` after each right one |
| `[true/false]` | True/False | `Answer: true` or `Answer: false` |
| `[scenario]` | Scenario | Options `A.` to `F.`, exactly one `(correct)` |
| `[match]` | Match pairs | One pair per line: `left = right` |
| `[order]` | Order the steps | Steps in the correct order, as `1)`, `2)`, … |
| `[blank]` | Fill the blank | The question text holds `___`; `Answer:` lists 1–5 accepted answers separated by `\|` |

- Tags ignore case and spaces (`[True / False]` works).
- Headings, notes and blank lines are ignored. Bold markers and timestamps like `(0:47)` are removed, as today.
- The preview applies the same rules as the editor and the publish checks (9.10, 9.13): option, pair and step counts, one correct answer where required, a `___` in fill-the-blank questions.
- Inside an `[order]` question, `1)`, `2)`, … lines are its steps until the next line that starts a question with a full stop (`7.`).
- Built in phase P8 by extending `web/src/pages/admin/parseImport.ts`; no new package.

---

## 10. Security summary

| Area | Rule |
|---|---|
| Database access | RLS on all tables, no policies, privileges revoked from anon and authenticated (6.2) |
| Database functions | `execute` revoked from public, anon and authenticated; only the owner role used by the API can run them |
| File storage | Private buckets with no policies; type and size limits on each bucket; paths chosen by the API; access only through short-lived signed URLs created after the API checks the user (9.12) |
| Secrets | `DATABASE_URL`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` and `SUPABASE_SECRET_KEY` only in Vercel server variables; the frontend has none; the repo is public |
| Sign-in | WorkOS Magic Auth codes; company domains only; encrypted HttpOnly `SameSite=Lax` session cookie; `state` checked on callback; `Origin` checked on every non-GET request |
| Identity | One `getCurrentUser()` step on every request; learners only ever see their own data; admin routes need `role = 'admin'` |
| Test sign-in | Local (and preview) only; never in production; turned off everywhere, and test data cleared, after the pilot |
| Answer key | Never returned to learners in any form (correct options, matches, order, accepted blanks); all marking runs in the database |
| Results | Learners see their final-test score only; module-quiz checks show only which parts of their own answer are right (9.4, 9.8) |
| Points | Awarded only by database functions, once per source (unique key); never sent by the browser |
| Progress | Video credit limited per report; item and module order enforced on the server; "done" refused before "opened" |
| User text | Readings and all other admin-typed text are shown as plain text; links only `http(s)` |
| Files | CSV export escaped against formula injection; uploads PDF or images only |
| Transport | HTTPS only; `Referrer-Policy: strict-origin-when-cross-origin`; third parties: YouTube's player on video pages, the Exo 2 stylesheet from Google Fonts, Supabase Storage through signed URLs |
| Audit | `activity_log` records sign-in, publish, duplicate, archive, assign, enroll, role change, video completed, item completed, module cleared, file upload started, attempt start and submit, export |

---

## 11. Edge cases

| Case | Handling |
|---|---|
| Refresh or browser closed during a video | Playback resumes at the saved position; watched segments are kept |
| Skipping ahead in a video | Allowed; skipped parts aren't credited |
| Playing at 2× | Credited normally; faster than 2× is credited more slowly |
| Video left playing in a background tab | Not credited |
| Two tabs on the same video | Both report; segments are merged, the server limit still applies |
| PDF item on a phone | Opens in a new tab or the phone's viewer; Mark as done is on the item page |
| Signed file link expires while reading | Reopening the item gets a fresh link |
| Learner marks an item done without reading it | Accepted (decision, 1 Dec 2026); it earns 5 points |
| Link item's site is down | The item can still be marked done after opening; admins fix the link in a new version of the course |
| Module quiz left halfway | Solved questions stay solved; the rest are shown again |
| Module quiz guessed by elimination | Possible; the question earns 5 instead of 10, and admins see first-time rates. Only the final test is scored |
| Check sent twice (double click) | The second check of a solved question earns nothing |
| Cleared quiz taken again | Practice: checked, not stored, nothing earned |
| Two pairs share the same right-hand text | Allowed; the right-hand list shows it once and both pairs accept it |
| Upload too large or the wrong type | Refused by the builder and by the bucket; the message gives the limit and the "Save as PDF → Minimum size" tip |
| Draft item removed after its file was uploaded | The file stays in Storage, unused (cleanup later) |
| Course duplicated | The copy shares the original's files |
| Refresh during the final test | Resumes the same attempt with saved answers |
| Network drop | Video reports, checks and answers retry; submit sends all answers as a final snapshot |
| Double submit | `submit_attempt` returns the stored score; points are not awarded twice |
| Enroll twice | Idempotent; one enrollment |
| Admin assigns someone already self-enrolled | Counted as `already_enrolled`; nothing changes |
| Assigned email outside allowed domains | Rejected and listed in the response |
| Assigned person hasn't signed in yet | Their user row and enrollment wait for first sign-in |
| YouTube video removed or made private | Player error shows "Video unavailable. Contact HR."; publish re-checks embeddability |
| Course changed after enrollments | Not possible; published courses are locked |
| Learner tries another learner's data | Impossible through the API; every query is scoped to the signed-in user |
| Sign-in code expired or mistyped | Handled on the WorkOS page; the person requests a new code |
| Email outside allowed domains | No session; "Use your company email" |
| Sign-in code lands in junk | Tell staff in advance; IT can allowlist the WorkOS sender (a mail setting, no DNS) |
| WorkOS is down | Nobody can sign in; people already signed in continue until their access token needs refreshing |
| Session expires mid-test | Saved answers are kept; after signing in again the attempt resumes |
| Database paused by Supabase (free plan) | The site shows errors and `/api/health` answers 503; a developer unpauses the project in the Supabase dashboard (0.3) |

---

## 12. Folder structure

Items marked *(V2)* are added by the V2 steps.

```
/
├── AGENTS.md                     # rules for AI agents and commits; read first
├── CLAUDE.md                     # one line, "@AGENTS.md": makes Claude Code load AGENTS.md. Nothing else goes here
├── architecture.md               # this document
├── progress.md                   # log of every change: V2 log, then the V1 log
├── v2_execution_plan.md          # the V2 build plan: phases P0–P10, status, session log, session prompt
├── tests/smoke/                  # API smoke tests (Node's built-in test runner): learner, admin and security flows through the real API against a local database; npm run test:smoke, also run by CI
├── web/                          # React + Vite frontend
│   └── src/
│       ├── pages/
│       │   ├── learner/          # SignIn, Dashboard, Catalog, CoursePage, VideoPage, LevelQuizPage, AssessmentPage; (V2) ItemPage, QuestionInput + questionAnswers.ts (every question type), coursePath.ts (the path and the next step)
│       │   └── admin/            # AdminHome (Manage courses), CourseEditor (V1 builder), QuestionListEditor, ImportQuestions + parseImport.ts, CourseResults, EnrollmentReport, Users; (V2) builder/ (the four steps, item and question editors), CoursePreview
│       ├── api/                  # learnerApi.ts, adminApi.ts (fetch wrappers)
│       ├── components/           # AppShell (top bar + teal nav), ui.tsx (Card, StatTile, EmptyState, Badge, Logo), Icon, VideoPlayer, ...
│       └── lib/                  # session (who is signed in), helpers
├── api/
│   └── index.ts                  # Vercel entry: hands every /api/* request to the Hono app
├── server/                       # the Hono app; no Vercel-specific code
│   ├── app.ts                    # mounts health, auth, learner and admin routes
│   ├── auth/                     # signin, callback, signout
│   ├── learner/
│   │   ├── index.ts              # signed-in check, then routes to a handler
│   │   ├── questions.ts          # (V2) questions as learners see them: no answer key, options shuffled
│   │   └── routes/               # me, courses, videos, levels (module quizzes), attempts (final test); (V2) lessons
│   ├── admin/
│   │   ├── index.ts              # admin check, then routes to a handler
│   │   ├── course.ts             # (V2) shared: lock a course, load it as the builder sees it
│   │   └── routes/               # courses (list, details, preview, duplicate), videos, tracking (assign, results, reports, export), users; (V2) files, content (PUT content), publish (publish checks)
│   ├── dev.ts                    # local API server (Node), used by npm run dev:api
│   └── lib/                      # config.ts, db.ts, identity.ts, origin.ts, users.ts, workos.ts, youtube.ts, csv.ts, activity.ts, http.ts; (V2) storage.ts, points.ts
├── .github/workflows/ci.yml      # CI on every push to main: typecheck, lint, build, migrations + RLS check + function tests + smoke tests, repo rules
├── scripts/                      # check-rls.sql (section 6.2 checks), ci-supabase-roles.sql (CI only)
├── supabase/
│   ├── migrations/               # schema, RLS, database functions (SQL); never edit a committed one
│   ├── tests/                    # SQL tests for the database functions (run by CI)
│   └── seed.sql                  # sample course and test users; LOCAL database only (never run on Supabase)
├── package.json                  # API dependencies and scripts (web/ has its own)
├── tsconfig.json, eslint.config.js  # API typecheck and lint
├── .env.example                  # local API settings (copy to .env, git-ignored)
└── vercel.json                   # build web/, route /api/* to api/index.ts, region bom1, daily /api/health cron
```

---

## 13. Team and execution plan

Everyone works across all areas; anyone can pick up any step.

**Working agreements**

1. **Until the pilot goes live, commits go straight to `main`** (no pull requests), each after its checks pass and with a row in `progress.md`. Every push deploys to production. Changes to migrations, `server/lib/identity.ts`, `server/auth/` or the learner routes: ask whether a teammate should look at the diff before pushing. After the pilot goes live, the team returns to branches and pull requests. Commit and progress rules are in `AGENTS.md`.
2. Hosted migrations and Storage settings are applied only from an up-to-date `main`, after the commit that needs them is pushed, and after asking. Anyone on the team can apply them.
3. **One Supabase project** (decision, 4 Nov 2026). It holds test data while we build and becomes the live database for the pilot; old test courses are cleared once one proper V2 test course exists (with Darshan's OK, phase P10); everything else about test data and test sign-in waits until after the pilot.
4. V2 is built **phase by phase following `v2_execution_plan.md`**, one phase per session, each only when a person asks for it, each committed and pushed on its own.

### 13.1 V1: done (4–16 Nov 2026)

| Step | What | Done |
|---|---|---|
| Phase A (steps 1–3) | Design, API scaffold on Vercel, CI | 4 Nov |
| Phase B (step 4) | Schema, RLS, database functions, first admin | 4 Nov |
| C1 (step 5) | Admin course builder; pass/fail computed, not stored | 5 Nov |
| C2, C3 (step 6) | Learner dashboard, catalog, enroll, course page; video player with watch tracking | 5 Nov |
| C4 (step 7) | Final test: start, autosave, submit, score | 5 Nov |
| C5 (step 8) | Admin assign, results, reports, stats, CSV, users; foreign-key indexes | 5 Nov |
| C6 (step 9) | WorkOS sign-in; checked on production with the Staging keys | 5–6 Nov |
| D1 | 30 *Email Etiquette* questions drafted (reused for the email module) | 6 Nov |
| L1–L4 | Levels and level quizzes: database, learner API and screens, admin builder with the Import questions box, results | 16 Nov |
| Keep-alive | Daily Vercel Cron call to `/api/health` (did not prevent a pause, 0.3) | 16 Nov |

L5 (the *Workplace Communication* content) and the old step 10 (course content) are replaced by plan phase P10.

### 13.2 V2: being built (decided 1 Dec 2026)

**`v2_execution_plan.md` is the build plan:** eleven phases (P0–P10), one per session, each with its steps, files, checks, hosted changes, rollback and done criteria, plus the status of every phase and a session log. The phases, in short:

| Phase | What |
|---|---|
| P0 | Tag V1 (`v1.0.0`, immutable release); dependencies updated, Zod 4, **`npm audit` 0 warnings** |
| P1 | Committed smoke tests run locally and in CI; unused V1 routes removed |
| P2 | Database expand: new tables and columns (6.1.2), lessons from videos; V1 builder writes lessons |
| P3 | Database functions: items, per-question checks, points, new types, partial credit (V1 behaviour unchanged) |
| P4 | File storage: buckets, server variables, signed URLs |
| P5 | Learner API, additive |
| P6 | Learner screens switch to V2 |
| P7 | Admin API, additive |
| P8 | Admin screens switch to V2 (Manage courses, Create course, results) |
| P9 | Clean-up of V1 paths, docs rewritten, full regression |
| P10 | The real course, clearing old test courses (with OK), test round: the pilot starts |

**Parked (decide later, not part of V2):** final point values and rank names (9.11 is a starting point); minimum time or "every slide viewed" rules; a mid-module quick check; leaderboards, leagues, streaks; uploaded videos; Word or PowerPoint viewing; branching scenarios; more categories; a manager role and audience targeting (V3).

### 13.3 Pilot (V2) go-live and after (decided 2 Dec 2026)

**Before the pilot** (plan phases P9 and P10):
1. The app is built first, then a test round: 4–5 people run the whole journey on production.
2. The RLS checklist (6.2) and the edge cases (11) after V2 is built (P9).
3. Once one proper V2 test course exists, Darshan decides on clearing the old test courses (P10).
4. The database is unpaused by hand whenever it pauses (0.3).

**After the pilot:** clear all remaining test data, turn `TEST_SIGNIN` off everywhere, switch WorkOS to the Production keys and settings (4.3), accept WorkOS's DPA and add a line to an internal notice. Vercel stays on Hobby.

---

## 14. Later (not in the pilot)

- Retakes (`max_attempts` > 1), extra attempts or later due dates for one person
- Emails: enrollment notices, reminders
- Employee CSV upload
- Other video hosts (Vimeo, uploaded video), questions inside videos
- Courses without a final test, certificates
- Leaderboards, leagues, streaks and badges
- Free-text answers, question pools, branching scenarios, hints
- Cleaning up unused files in Storage
- Everything listed as parked in 13.2 and in `v2_execution_plan.md` section 2

---

## 15. V3: HRMS integration (planned, not built)

Called V2 until 1 Dec 2026; V2 is now the learning changes above.

**Nothing is built for HRMS yet.** This section records what V3 is likely to add and which choices already keep that easy.

| Capability | How it would work |
|---|---|
| Employee sync | The HRMS sends the employee list; V3 upserts `users` by `employee_code` (or email) in one shared function |
| Sign-in | WorkOS sign-in already maps people to `users`; Microsoft sign-in can be added in WorkOS; the HRMS can link to course pages directly |
| Results to HRMS | `submit_attempt` is the single point where a result is produced; V3 sends it from there, or the HRMS pulls it |
| Automatic assignment | New joiners or departments are enrolled by rule instead of by hand |
| Teams and managers | Departments and reporting lines from the HRMS; a manager role that assigns courses to, and sees results for, their own team. Until then, managers are made admins |

**Conventions that keep this open**

1. Use `users.id` internally; use `employee_code` (when present) or email for anything external. Never identify people by name.
2. Keep identity in one module (`server/lib/identity.ts`).
3. Keep user creation and updates in one shared function (used by first sign-in and admin assign).
4. Write V3 changes as **new** migrations that add tables or columns; tables are never reshaped or dropped once they hold real pilot data.
