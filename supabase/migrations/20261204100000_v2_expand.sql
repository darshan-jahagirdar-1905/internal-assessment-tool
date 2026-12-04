-- V2 expand (v2_execution_plan.md P2; architecture.md 6.1.2, 9.9–9.11).
-- Adds only: new columns, new tables, a wider question type check, and one
-- lesson per existing video. V1 code keeps working unchanged. The decimal
-- column types and every function change come in P3.

-- Courses: builder step, category, cover image
alter table courses add column category   text not null default 'communication'
                                           check (category in ('communication'));
alter table courses add column cover_path text;
alter table courses add column build_step int  not null default 1
                                           check (build_step between 1 and 4);

-- Modules: a one-line goal
alter table levels add column goal text;

-- Items in a module, in order (9.9)
create table lessons (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references courses(id) on delete cascade,
  level_id   uuid not null references levels(id) on delete cascade,
  position   int  not null,
  kind       text not null check (kind in ('video', 'slides', 'document', 'reading', 'link')),
  title      text not null,
  video_id   uuid unique references videos(id) on delete cascade,
  file_path  text,
  url        text check (url ~ '^https?://'),
  body       text,
  unique (level_id, position),
  check ((kind = 'video')                 = (video_id  is not null)),
  check ((kind in ('slides', 'document')) = (file_path is not null)),
  check ((kind = 'link')                  = (url       is not null)),
  check ((kind = 'reading')               = (body      is not null))
);
create index lessons_course_idx on lessons (course_id);

-- Opened / done for items that are not videos
create table lesson_progress (
  enrollment_id  uuid not null references enrollments(id),
  lesson_id      uuid not null references lessons(id) on delete cascade,
  opened_at      timestamptz not null default now(),
  completed_at   timestamptz,
  primary key (enrollment_id, lesson_id)
);
create index lesson_progress_lesson_idx on lesson_progress (lesson_id);

-- Seven question types (9.10)
alter table questions drop constraint questions_type_check;
alter table questions add constraint questions_type_check
  check (type in ('single', 'multiple', 'true_false', 'scenario', 'matching', 'ordering', 'fill_blank'));
alter table options add column match_text text;   -- 'matching': never sent to learners
alter table answers add column response jsonb;    -- 'matching', 'ordering', 'fill_blank' answers

-- Every check of a module-quiz question (9.8)
create table quiz_checks (
  id             uuid primary key default gen_random_uuid(),
  enrollment_id  uuid not null references enrollments(id),
  question_id    uuid not null references questions(id) on delete cascade,
  check_no       int  not null check (check_no >= 1),
  response       jsonb not null,
  correct        boolean not null,
  parts          jsonb,
  checked_at     timestamptz not null default now(),
  unique (enrollment_id, question_id, check_no)
);
create index quiz_checks_question_idx on quiz_checks (question_id);

-- Points (9.11)
create table point_values (
  kind    text primary key check (kind in ('video', 'item', 'question_first', 'question_later',
                                           'module_cleared', 'course_completed')),
  points  int  not null check (points >= 0)
);
insert into point_values (kind, points) values
  ('video', 10), ('item', 5), ('question_first', 10), ('question_later', 5),
  ('module_cleared', 20), ('course_completed', 50);

create table points_ledger (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references users(id),
  enrollment_id  uuid not null references enrollments(id),
  source_kind    text not null check (source_kind in ('lesson', 'question', 'module', 'final_test', 'course')),
  source_id      uuid not null,
  points         int  not null check (points >= 0),
  created_at     timestamptz not null default now(),
  unique (user_id, source_kind, source_id)
);
create index points_ledger_user_idx       on points_ledger (user_id, created_at);
create index points_ledger_enrollment_idx on points_ledger (enrollment_id);

-- RLS on, no policies, no access for the public roles (6.2)
alter table lessons         enable row level security;
alter table lesson_progress enable row level security;
alter table quiz_checks     enable row level security;
alter table point_values    enable row level security;
alter table points_ledger   enable row level security;
revoke all on lessons, lesson_progress, quiz_checks, point_values, points_ledger from anon, authenticated;
revoke all on sequence points_ledger_id_seq from anon, authenticated;

-- Backfill: every existing video becomes a lesson, in its order inside its level
insert into lessons (course_id, level_id, position, kind, title, video_id)
select v.course_id, v.level_id,
       row_number() over (partition by v.level_id order by v.position),
       'video', v.title, v.id
from videos v;
