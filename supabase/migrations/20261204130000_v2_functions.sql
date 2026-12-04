-- V2 functions (v2_execution_plan.md P3; architecture.md 6.1.2, 6.1.3,
-- 9.1–9.3, 9.8–9.11). Decimal scores for partial credit, the V2 lock rules
-- (items in order inside a module, modules cleared in order), opening and
-- finishing items, checking module-quiz questions one at a time, all seven
-- question types in the final test, and points.
--
-- Every function the running code calls keeps its name, arguments and result
-- shape, so the code on production works before and after this migration is
-- applied (AGENTS.md hard rule 15). For V1 data (one video lesson per video,
-- single and multiple choice only) the results are the same as before.

-- ---------------------------------------------------------------------------
-- Decimals for partial credit (9.3). The admin report already casts these to
-- float8 (P2), so it reads numbers before and after.

alter table answers  alter column points_awarded type numeric(6,2);
alter table attempts alter column score_points  type numeric(6,2);

-- ---------------------------------------------------------------------------
-- Helpers for the values in 6.1.3

-- A module (level) is cleared when every question in its quiz has a correct
-- check (a module with no quiz questions counts as cleared). During the
-- build a V1 passed try also counts (v2_execution_plan.md section 2,
-- "V1 quiz tries"; P9 removes that part).
create function level_cleared(p_enrollment_id uuid, p_level_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select not exists (
           select 1 from questions q
           where q.level_id = p_level_id
             and not exists (select 1 from quiz_checks k
                             where k.enrollment_id = p_enrollment_id and k.question_id = q.id and k.correct))
      or exists (select 1 from level_quiz_attempts a
                 where a.enrollment_id = p_enrollment_id and a.level_id = p_level_id and a.passed);
$$;

-- V1 code calls level_passed; it now means the same as level_cleared.
create or replace function level_passed(p_enrollment_id uuid, p_level_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select level_cleared(p_enrollment_id, p_level_id);
$$;

-- An item is done when its video is complete (videos) or it was marked as
-- done (every other kind).
create function item_done(p_enrollment_id uuid, p_lesson_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce((
    select case when l.kind = 'video'
                then exists (select 1 from video_progress p
                             where p.enrollment_id = p_enrollment_id and p.video_id = l.video_id
                               and p.completed_at is not null)
                else exists (select 1 from lesson_progress p
                             where p.enrollment_id = p_enrollment_id and p.lesson_id = l.id
                               and p.completed_at is not null)
           end
    from lessons l where l.id = p_lesson_id), false);
$$;

-- An item is locked while an earlier item in its module is not done, or an
-- earlier module is not cleared.
create function lesson_locked(p_enrollment_id uuid, p_lesson_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (select 1 from lessons o
                 where o.level_id = l.level_id and o.position < l.position
                   and not item_done(p_enrollment_id, o.id))
      or exists (select 1 from levels m
                 where m.course_id = l.course_id
                   and m.position < (select position from levels where id = l.level_id)
                   and not level_cleared(p_enrollment_id, m.id))
  from lessons l where l.id = p_lesson_id;
$$;

-- A module quiz is locked while an item in its module is not done, or an
-- earlier module is not cleared.
create function level_quiz_locked(p_enrollment_id uuid, p_level_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (select 1 from lessons o
                 where o.level_id = p_level_id and not item_done(p_enrollment_id, o.id))
      or exists (select 1 from levels m join levels me on me.id = p_level_id
                 where m.course_id = me.course_id and m.position < me.position
                   and not level_cleared(p_enrollment_id, m.id));
$$;

-- Every item of the enrollment's course is done.
create function all_items_done(p_enrollment_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select not exists (
    select 1 from enrollments e join lessons l on l.course_id = e.course_id
    where e.id = p_enrollment_id and not item_done(p_enrollment_id, l.id));
$$;

-- Writes one points_ledger row (9.11). Each thing pays once: a second award
-- for the same source writes nothing. Returns the points actually awarded.
create function award_points(p_user_id uuid, p_enrollment_id uuid, p_source_kind text, p_source_id uuid, p_points int)
returns int
language plpgsql
set search_path = public
as $$
declare
  v_rows int;
begin
  if coalesce(p_points, 0) <= 0 then return 0; end if;
  insert into points_ledger (user_id, enrollment_id, source_kind, source_id, points)
  values (p_user_id, p_enrollment_id, p_source_kind, p_source_id, p_points)
  on conflict (user_id, source_kind, source_id) do nothing;
  get diagnostics v_rows = row_count;
  return case when v_rows = 1 then p_points else 0 end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Marking one answer (9.3, 9.8, 9.10)

-- A JSON array of uuid strings as a distinct uuid[]; null gives {}.
create function jsonb_uuid_list(p_value jsonb)
returns uuid[]
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return '{}'; end if;
  if jsonb_typeof(p_value) <> 'array' or exists (
    select 1 from jsonb_array_elements(p_value) x
    where jsonb_typeof(x) <> 'string'
       or (x #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'bad_response';
  end if;
  return array(select distinct (x #>> '{}')::uuid from jsonb_array_elements(p_value) x);
end;
$$;

-- Fill the blank: lower-cased, trimmed, inner spaces collapsed (9.3).
create function normalize_blank(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
$$;

-- Marks one answer to one question. Choice types (single, multiple,
-- true/false, scenario) use p_selected; matching, ordering and fill_blank use
-- p_response ({ pairs }, { order }, { text }; 9.10).
--   o_credit: the share of the question's points earned, 0..1 (partial only
--             for matching and ordering; 1 means right).
--   o_parts:  which parts of the learner's own answer are right (9.10), for
--             multiple, matching and ordering; null otherwise. Never the key.
-- Raises 'option_not_in_question' for an option or step of another question
-- and 'bad_response' for a malformed answer. With p_require, an empty
-- answer is 'bad_response' too (a module-quiz check needs an answer); without
-- it (final test), an empty answer earns 0.
create function mark_answer(
  p_question_id uuid,
  p_selected    uuid[],
  p_response    jsonb,
  p_require     boolean,
  out o_credit  numeric,
  out o_parts   jsonb
)
language plpgsql
stable
set search_path = public
as $$
declare
  v_type   text;
  v_n      int;
  v_list   jsonb;
  v_ids    uuid[];
  v_right  int;
  v_text   text;
begin
  select q.type into v_type from questions q where q.id = p_question_id;
  if not found then raise exception 'question_not_found'; end if;
  select count(*) into v_n from options o where o.question_id = p_question_id;
  o_credit := 0;
  o_parts := null;
  if p_response is not null and jsonb_typeof(p_response) = 'null' then p_response := null; end if;

  if v_type in ('single', 'multiple', 'true_false', 'scenario') then
    p_selected := array(select distinct s from unnest(coalesce(p_selected, '{}')) s);
    if exists (select 1 from unnest(p_selected) s
               where not exists (select 1 from options o where o.id = s and o.question_id = p_question_id)) then
      raise exception 'option_not_in_question';
    end if;
    if cardinality(p_selected) = 0 then
      if p_require then raise exception 'bad_response'; end if;
      return;
    end if;
    -- Right only if the selected set equals the correct set (all-or-nothing).
    if (select array_agg(s order by s) from unnest(p_selected) s)
       = (select array_agg(o.id order by o.id) from options o where o.question_id = p_question_id and o.is_correct) then
      o_credit := 1;
    end if;
    if v_type = 'multiple' then
      o_parts := jsonb_build_object(
        'selected', (select jsonb_object_agg(o.id, o.is_correct) from options o
                     where o.question_id = p_question_id and o.id = any(p_selected)),
        'missed',   exists (select 1 from options o
                            where o.question_id = p_question_id and o.is_correct and not (o.id = any(p_selected))));
    end if;
    return;
  end if;

  if v_type = 'matching' then
    v_list := p_response->'pairs';
    if p_response is not null and jsonb_typeof(p_response) <> 'object' then raise exception 'bad_response'; end if;
    if v_list is null or v_list in ('null'::jsonb, '[]'::jsonb) then
      if p_require then raise exception 'bad_response'; end if;
      return;
    end if;
    if jsonb_typeof(v_list) <> 'array' or exists (
      select 1 from jsonb_array_elements(v_list) x
      where jsonb_typeof(x) <> 'object' or jsonb_typeof(x->'match_text') is distinct from 'string'
    ) then
      raise exception 'bad_response';
    end if;
    v_ids := jsonb_uuid_list((select jsonb_agg(x->'option_id') from jsonb_array_elements(v_list) x));
    if cardinality(v_ids) <> jsonb_array_length(v_list) then raise exception 'bad_response'; end if;  -- a left item twice
    if exists (select 1 from unnest(v_ids) s
               where not exists (select 1 from options o where o.id = s and o.question_id = p_question_id)) then
      raise exception 'option_not_in_question';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) x
               where not exists (select 1 from options o
                                 where o.question_id = p_question_id and o.match_text = x->>'match_text')) then
      raise exception 'bad_response';   -- not one of this question's right-hand texts
    end if;
    select count(*) filter (where o.match_text = p.match_text),
           jsonb_object_agg(o.id, coalesce(o.match_text = p.match_text, false))
    into v_right, o_parts
    from options o
    left join (select (x->>'option_id')::uuid as option_id, x->>'match_text' as match_text
               from jsonb_array_elements(v_list) x) p on p.option_id = o.id
    where o.question_id = p_question_id;
    o_credit := v_right::numeric / v_n;
    return;
  end if;

  if v_type = 'ordering' then
    v_list := p_response->'order';
    if p_response is not null and jsonb_typeof(p_response) <> 'object' then raise exception 'bad_response'; end if;
    if v_list is null or v_list in ('null'::jsonb, '[]'::jsonb) then
      if p_require then raise exception 'bad_response'; end if;
      return;
    end if;
    v_ids := jsonb_uuid_list(v_list);
    if exists (select 1 from unnest(v_ids) s
               where not exists (select 1 from options o where o.id = s and o.question_id = p_question_id)) then
      raise exception 'option_not_in_question';
    end if;
    -- Every step exactly once.
    if cardinality(v_ids) <> jsonb_array_length(v_list) or cardinality(v_ids) <> v_n then
      raise exception 'bad_response';
    end if;
    select count(*) filter (where s.id = c.id), jsonb_agg(s.id = c.id order by s.n)
    into v_right, o_parts
    from (select (x #>> '{}')::uuid as id, n from jsonb_array_elements(v_list) with ordinality t(x, n)) s
    join (select o.id, row_number() over (order by o.position) as n
          from options o where o.question_id = p_question_id) c on c.n = s.n;
    o_credit := v_right::numeric / v_n;
    return;
  end if;

  if v_type = 'fill_blank' then
    if p_response is not null and (jsonb_typeof(p_response) <> 'object'
       or jsonb_typeof(p_response->'text') not in ('string', 'null')) then
      raise exception 'bad_response';
    end if;
    v_text := normalize_blank(p_response->>'text');
    if v_text = '' then
      if p_require then raise exception 'bad_response'; end if;
      return;
    end if;
    if exists (select 1 from options o
               where o.question_id = p_question_id and o.is_correct and normalize_blank(o.text) = v_text) then
      o_credit := 1;
    end if;
    return;
  end if;

  raise exception 'bad_question_type';
end;
$$;

-- ---------------------------------------------------------------------------
-- Items (9.9)

-- Records that the learner opened an item (needed before Mark as done).
-- Opening again keeps the first time.
create function open_lesson(p_enrollment_id uuid, p_lesson_id uuid)
returns lesson_progress
language plpgsql
set search_path = public
as $$
declare
  v_course    courses;
  v_progress  lesson_progress;
begin
  select c.* into v_course
  from enrollments e join courses c on c.id = e.course_id
  where e.id = p_enrollment_id
  for update of e;
  if not found then raise exception 'enrollment_not_found'; end if;

  if not exists (select 1 from lessons where id = p_lesson_id and course_id = v_course.id) then
    raise exception 'lesson_not_in_course';
  end if;
  if v_course.status <> 'published' then raise exception 'course_not_open'; end if;
  if v_course.due_at is not null and now() > v_course.due_at then raise exception 'past_due'; end if;
  if lesson_locked(p_enrollment_id, p_lesson_id) then raise exception 'lesson_locked'; end if;

  insert into lesson_progress (enrollment_id, lesson_id) values (p_enrollment_id, p_lesson_id)
  on conflict (enrollment_id, lesson_id) do nothing;

  select * into v_progress from lesson_progress
  where enrollment_id = p_enrollment_id and lesson_id = p_lesson_id;
  return v_progress;
end;
$$;

-- Mark as done for slides, documents, readings and links. Refused before the
-- item was opened; videos finish through record_video_progress instead.
-- Returns when it was done and the points this call earned (0 if already done).
create function complete_lesson(p_enrollment_id uuid, p_lesson_id uuid)
returns table (completed_at timestamptz, points_earned int)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_enrollment  enrollments;
  v_course      courses;
  v_lesson      lessons;
  v_progress    lesson_progress;
  v_points      int := 0;
begin
  select * into v_enrollment from enrollments where id = p_enrollment_id for update;
  if not found then raise exception 'enrollment_not_found'; end if;
  select * into v_course from courses where id = v_enrollment.course_id;

  select * into v_lesson from lessons where id = p_lesson_id and course_id = v_course.id;
  if not found then raise exception 'lesson_not_in_course'; end if;
  if v_course.status <> 'published' then raise exception 'course_not_open'; end if;
  if v_course.due_at is not null and now() > v_course.due_at then raise exception 'past_due'; end if;
  if v_lesson.kind = 'video' then raise exception 'lesson_is_video'; end if;
  if lesson_locked(p_enrollment_id, p_lesson_id) then raise exception 'lesson_locked'; end if;

  select * into v_progress from lesson_progress
  where enrollment_id = p_enrollment_id and lesson_id = p_lesson_id
  for update;
  if not found then raise exception 'not_opened'; end if;

  if v_progress.completed_at is null then
    v_progress.completed_at := now();
    update lesson_progress set completed_at = v_progress.completed_at
    where enrollment_id = p_enrollment_id and lesson_id = p_lesson_id;

    v_points := award_points(v_enrollment.user_id, p_enrollment_id, 'lesson', p_lesson_id,
                             (select points from point_values where kind = 'item'));

    insert into activity_log (actor_user_id, action, course_id, enrollment_id, details)
    values (v_enrollment.user_id, 'lesson.completed', v_course.id, p_enrollment_id,
            jsonb_build_object('lesson_id', p_lesson_id, 'kind', v_lesson.kind));

    if all_items_done(p_enrollment_id) then
      update enrollments set status = 'videos_done'
      where id = p_enrollment_id and status = 'enrolled';
    end if;
  end if;

  return query select v_progress.completed_at, v_points;
end;
$$;

-- Same as before (9.1), except: the lock follows the V2 rules (items in
-- order inside the module, earlier modules cleared), completion awards the
-- video's points, and 'videos_done' means every item of the course is done.
create or replace function record_video_progress(
  p_enrollment_id uuid,
  p_video_id      uuid,
  p_segments      int[],
  p_position      int
)
returns table (watched_segments int, total_segments int, completed boolean, last_position_seconds int)
language plpgsql
set search_path = public
as $$
declare
  v_enrollment enrollments;
  v_course     courses;
  v_video      videos;
  v_lesson_id  uuid;
  v_progress   video_progress;
  v_total      int;
  v_allowance  int;
  v_seg        int;
  v_credited   int := 0;
  v_now        timestamptz := now();
begin
  select * into v_enrollment from enrollments where id = p_enrollment_id for update;
  if not found then raise exception 'enrollment_not_found'; end if;
  select * into v_course from courses where id = v_enrollment.course_id;

  select * into v_video from videos where id = p_video_id and course_id = v_course.id;
  if not found then raise exception 'video_not_in_course'; end if;
  if v_course.status <> 'published' then raise exception 'course_not_open'; end if;
  if v_course.due_at is not null and v_now > v_course.due_at then raise exception 'past_due'; end if;

  -- Every video has its lesson (P2 backfill; the builder writes both).
  select id into v_lesson_id from lessons where video_id = p_video_id;
  if not found then raise exception 'video_not_in_course'; end if;
  if lesson_locked(p_enrollment_id, v_lesson_id) then raise exception 'video_locked'; end if;

  v_total := ceil(v_video.duration_seconds / 5.0)::int;

  select * into v_progress from video_progress
  where enrollment_id = p_enrollment_id and video_id = p_video_id
  for update;

  if not found then
    insert into video_progress (enrollment_id, video_id, watched)
    values (p_enrollment_id, p_video_id, repeat('0', v_total)::bit varying)
    returning * into v_progress;
    v_allowance := 1;
  else
    -- At most what could have played since the last report at 2x speed, plus one.
    v_allowance := floor(extract(epoch from (v_now - coalesce(v_progress.last_reported_at, v_now))) * 2 / 5)::int + 1;
  end if;

  for v_seg in
    select distinct s from unnest(coalesce(p_segments, '{}')) as s
    where s >= 0 and s < v_total
    order by s
  loop
    exit when v_credited >= v_allowance;
    if get_bit(v_progress.watched, v_seg) = 0 then
      v_progress.watched := set_bit(v_progress.watched, v_seg, 1);
      v_credited := v_credited + 1;
    end if;
  end loop;

  v_progress.watched_segments := length(replace(v_progress.watched::text, '0', ''));
  v_progress.last_position_seconds := least(greatest(coalesce(p_position, 0), 0), v_video.duration_seconds);

  if v_progress.completed_at is null and v_progress.watched_segments * 100 >= 80 * v_total then
    v_progress.completed_at := v_now;
    insert into activity_log (action, course_id, enrollment_id, details)
    values ('video.completed', v_course.id, p_enrollment_id, jsonb_build_object('video_id', p_video_id));
    perform award_points(v_enrollment.user_id, p_enrollment_id, 'lesson', v_lesson_id,
                         (select points from point_values where kind = 'video'));
  end if;

  update video_progress p
  set watched = v_progress.watched,
      watched_segments = v_progress.watched_segments,
      last_position_seconds = v_progress.last_position_seconds,
      last_reported_at = v_now,
      completed_at = v_progress.completed_at
  where p.enrollment_id = p_enrollment_id and p.video_id = p_video_id;

  if v_progress.completed_at is not null and all_items_done(p_enrollment_id) then
    update enrollments set status = 'videos_done'
    where id = p_enrollment_id and status = 'enrolled';
  end if;

  return query select v_progress.watched_segments, v_total,
                      v_progress.completed_at is not null, v_progress.last_position_seconds;
end;
$$;

-- ---------------------------------------------------------------------------
-- Module quizzes, one question at a time (9.8)

-- Checks one answer (p_response: { selected_option_ids } for choice types,
-- { pairs }, { order } or { text } for the others; 9.10). Stores the check,
-- awards the question's points the first time it is solved (10 at check 1,
-- 5 later) and the module bonus when the last question is solved.
-- Once the question is solved or the module cleared, a check is practice:
-- it is marked the same way, but nothing is stored and nothing is earned.
-- Returns correct, parts (never the answer key), points_earned (question and
-- module bonus together), module_cleared (after this check) and practice.
create function check_quiz_question(p_enrollment_id uuid, p_question_id uuid, p_response jsonb)
returns table (correct boolean, parts jsonb, points_earned int, module_cleared boolean, practice boolean)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_enrollment  enrollments;
  v_course      courses;
  v_question    questions;
  v_level       levels;
  v_selected    uuid[] := '{}';
  v_credit      numeric;
  v_parts       jsonb;
  v_correct     boolean;
  v_check_no    int;
  v_points      int := 0;
  v_bonus       int := 0;
begin
  select * into v_enrollment from enrollments where id = p_enrollment_id for update;
  if not found then raise exception 'enrollment_not_found'; end if;
  select * into v_course from courses where id = v_enrollment.course_id;

  select * into v_question from questions
  where id = p_question_id and course_id = v_course.id and level_id is not null;
  if not found then raise exception 'question_not_in_quiz'; end if;
  select * into v_level from levels where id = v_question.level_id;

  if v_course.status <> 'published' then raise exception 'course_not_open'; end if;
  if v_course.due_at is not null and now() > v_course.due_at then raise exception 'past_due'; end if;
  if exists (select 1 from levels m
             where m.course_id = v_course.id and m.position < v_level.position
               and not level_cleared(p_enrollment_id, m.id)) then
    raise exception 'level_locked';
  end if;
  if exists (select 1 from lessons l
             where l.level_id = v_level.id and not item_done(p_enrollment_id, l.id)) then
    raise exception 'items_not_done';
  end if;

  if p_response is null or jsonb_typeof(p_response) <> 'object' then raise exception 'bad_response'; end if;
  if v_question.type in ('single', 'multiple', 'true_false', 'scenario') then
    v_selected := jsonb_uuid_list(p_response->'selected_option_ids');
    if v_question.type <> 'multiple' and cardinality(v_selected) > 1 then raise exception 'bad_response'; end if;
  end if;
  select m.o_credit, m.o_parts into v_credit, v_parts
  from mark_answer(p_question_id, v_selected, p_response, true) m;
  v_correct := v_credit = 1;

  -- Practice: the module is already cleared, or this question already solved.
  if level_cleared(p_enrollment_id, v_level.id) or exists (
    select 1 from quiz_checks k
    where k.enrollment_id = p_enrollment_id and k.question_id = p_question_id and k.correct
  ) then
    return query select v_correct, v_parts, 0, level_cleared(p_enrollment_id, v_level.id), true;
    return;
  end if;

  select coalesce(max(k.check_no), 0) + 1 into v_check_no
  from quiz_checks k where k.enrollment_id = p_enrollment_id and k.question_id = p_question_id;

  insert into quiz_checks (enrollment_id, question_id, check_no, response, correct, parts)
  values (p_enrollment_id, p_question_id, v_check_no, p_response, v_correct, v_parts);

  if v_correct then
    v_points := award_points(v_enrollment.user_id, p_enrollment_id, 'question', p_question_id,
                             (select pv.points from point_values pv
                              where pv.kind = case when v_check_no = 1 then 'question_first' else 'question_later' end));
    if level_cleared(p_enrollment_id, v_level.id) then
      v_bonus := award_points(v_enrollment.user_id, p_enrollment_id, 'module', v_level.id,
                              (select pv.points from point_values pv where pv.kind = 'module_cleared'));
      insert into activity_log (actor_user_id, action, course_id, enrollment_id, details)
      values (v_enrollment.user_id, 'module.cleared', v_course.id, p_enrollment_id,
              jsonb_build_object('level_id', v_level.id));
    end if;
  end if;

  return query select v_correct, v_parts, v_points + v_bonus, level_cleared(p_enrollment_id, v_level.id), false;
end;
$$;

-- ---------------------------------------------------------------------------
-- Final test (9.2, 9.3)

-- Same as before, except: the final test needs every item done and every
-- module cleared (V2 rules; for V1 data the same as before).
create or replace function start_attempt(p_enrollment_id uuid)
returns attempts
language plpgsql
set search_path = public
as $$
declare
  v_enrollment enrollments;
  v_course     courses;
  v_attempt    attempts;
begin
  select * into v_enrollment from enrollments where id = p_enrollment_id for update;
  if not found then raise exception 'enrollment_not_found'; end if;

  select * into v_attempt from attempts
  where enrollment_id = p_enrollment_id and status = 'in_progress';
  if found then return v_attempt; end if;

  select * into v_course from courses where id = v_enrollment.course_id;
  if v_course.status <> 'published' then raise exception 'course_not_open'; end if;
  if v_course.due_at is not null and now() > v_course.due_at then raise exception 'past_due'; end if;
  if not all_items_done(p_enrollment_id) then raise exception 'videos_not_done'; end if;
  if exists (
    select 1 from levels l
    where l.course_id = v_course.id and not level_cleared(p_enrollment_id, l.id)
  ) then
    raise exception 'levels_not_passed';
  end if;
  if v_enrollment.attempts_used >= v_course.max_attempts then raise exception 'no_attempts_left'; end if;

  insert into attempts (enrollment_id, attempt_no)
  values (p_enrollment_id, v_enrollment.attempts_used + 1)
  returning * into v_attempt;

  update enrollments
  set attempts_used = attempts_used + 1, status = 'assessment_in_progress'
  where id = p_enrollment_id;

  insert into activity_log (actor_user_id, action, course_id, enrollment_id, details)
  values (v_enrollment.user_id, 'attempt.started', v_course.id, p_enrollment_id,
          jsonb_build_object('attempt_id', v_attempt.id, 'attempt_no', v_attempt.attempt_no));

  return v_attempt;
end;
$$;

-- Same as before, except: all seven question types are scored, with partial
-- credit for matching and ordering (9.3); and the final-test points (score %,
-- rounded) and the course-completion bonus are awarded (9.11).
-- p_answers: [{ question_id, selected_option_ids }] for choice types and
-- [{ question_id, response: { pairs } | { order } | { text } }] for the others.
-- auto_submit_overdue calls this, so a due-date submit scores and pays the same.
create or replace function submit_attempt(p_attempt_id uuid, p_answers jsonb, p_reason text default 'learner')
returns numeric
language plpgsql
set search_path = public
as $$
declare
  v_attempt     attempts;
  v_enrollment  enrollments;
  v_course      courses;
  v_item        jsonb;
  v_qid         uuid;
  v_type        text;
  v_selected    uuid[];
  v_response    jsonb;
  v_score       numeric(6,2);
  v_max         int;
  v_pct         numeric(5,2);
begin
  if p_reason not in ('learner', 'due_date') then raise exception 'bad_reason'; end if;

  select * into v_attempt from attempts where id = p_attempt_id for update;
  if not found then raise exception 'attempt_not_found'; end if;
  if v_attempt.status = 'submitted' then return v_attempt.score_pct; end if;

  select * into v_enrollment from enrollments where id = v_attempt.enrollment_id for update;
  select * into v_course from courses where id = v_enrollment.course_id;

  if p_answers is not null then
    if jsonb_typeof(p_answers) <> 'array' then raise exception 'bad_answers'; end if;
    for v_item in select * from jsonb_array_elements(p_answers) loop
      v_qid := (v_item->>'question_id')::uuid;
      select q.type into v_type from questions q
      where q.id = v_qid and q.course_id = v_course.id and q.level_id is null;
      if not found then raise exception 'question_not_in_course'; end if;

      if v_type in ('single', 'multiple', 'true_false', 'scenario') then
        v_selected := jsonb_uuid_list(v_item->'selected_option_ids');
        v_response := null;
      else
        v_selected := '{}';
        v_response := nullif(v_item->'response', 'null'::jsonb);
      end if;
      perform mark_answer(v_qid, v_selected, v_response, false);   -- refuses foreign options and bad shapes

      insert into answers (attempt_id, question_id, selected_option_ids, response, saved_at)
      values (p_attempt_id, v_qid, v_selected, v_response, now())
      on conflict (attempt_id, question_id)
      do update set selected_option_ids = excluded.selected_option_ids,
                    response = excluded.response,
                    saved_at = excluded.saved_at;
    end loop;
  end if;

  insert into answers (attempt_id, question_id)
  select p_attempt_id, q.id from questions q
  where q.course_id = v_course.id and q.level_id is null
  on conflict (attempt_id, question_id) do nothing;

  -- Full credit only counts as correct; points are rounded to 2 decimals.
  update answers a
  set is_correct = (s.credit = 1),
      points_awarded = round(s.credit * s.points, 2)
  from (
    select a2.id, q.points, m.o_credit as credit
    from answers a2 join questions q on q.id = a2.question_id,
         lateral mark_answer(q.id, a2.selected_option_ids, a2.response, false) m
    where a2.attempt_id = p_attempt_id
  ) s
  where a.id = s.id;

  select coalesce(sum(a.points_awarded), 0), coalesce(sum(q.points), 0)
  into v_score, v_max
  from answers a join questions q on q.id = a.question_id
  where a.attempt_id = p_attempt_id;

  if v_max = 0 then raise exception 'no_questions'; end if;
  v_pct := round(v_score * 100.0 / v_max, 2);

  update attempts
  set status = 'submitted', submit_reason = p_reason, submitted_at = now(),
      score_points = v_score, max_points = v_max, score_pct = v_pct
  where id = p_attempt_id;

  update enrollments
  set best_score_pct = greatest(coalesce(best_score_pct, 0), v_pct),
      status = 'completed',
      completed_at = coalesce(completed_at, now())
  where id = v_enrollment.id;

  perform award_points(v_enrollment.user_id, v_enrollment.id, 'final_test', p_attempt_id, round(v_pct)::int);
  perform award_points(v_enrollment.user_id, v_enrollment.id, 'course', v_course.id,
                       (select points from point_values where kind = 'course_completed'));

  insert into activity_log (actor_user_id, action, course_id, enrollment_id, details)
  values (case when p_reason = 'learner' then v_enrollment.user_id end, 'attempt.submitted',
          v_course.id, v_enrollment.id,
          jsonb_build_object('attempt_id', p_attempt_id, 'score_pct', v_pct, 'reason', p_reason));

  return v_pct;
end;
$$;

-- Nobody but the owner role (the API) may run these (AGENTS.md hard rule 9).
-- Replaced functions keep their earlier revokes.
revoke execute on function level_cleared(uuid, uuid)                          from public, anon, authenticated;
revoke execute on function item_done(uuid, uuid)                              from public, anon, authenticated;
revoke execute on function lesson_locked(uuid, uuid)                          from public, anon, authenticated;
revoke execute on function level_quiz_locked(uuid, uuid)                      from public, anon, authenticated;
revoke execute on function all_items_done(uuid)                               from public, anon, authenticated;
revoke execute on function award_points(uuid, uuid, text, uuid, int)          from public, anon, authenticated;
revoke execute on function jsonb_uuid_list(jsonb)                             from public, anon, authenticated;
revoke execute on function normalize_blank(text)                              from public, anon, authenticated;
revoke execute on function mark_answer(uuid, uuid[], jsonb, boolean)         from public, anon, authenticated;
revoke execute on function open_lesson(uuid, uuid)                            from public, anon, authenticated;
revoke execute on function complete_lesson(uuid, uuid)                        from public, anon, authenticated;
revoke execute on function check_quiz_question(uuid, uuid, jsonb)             from public, anon, authenticated;
