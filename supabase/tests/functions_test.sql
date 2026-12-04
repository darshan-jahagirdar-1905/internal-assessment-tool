-- Tests for the database functions (architecture.md section 9). Runs in one
-- transaction and rolls back, so it is safe on any database that has the
-- schema. CI runs it after the migrations; it raises on the first failure.
begin;

do $$
declare
  u_id uuid; c_id uuid; c2_id uuid; v1 uuid; v2 uuid; q1 uuid; q2 uuid;
  o1a uuid; o1b uuid; o2a uuid; o2b uuid; o2c uuid;
  e_id uuid; e2_id uuid; a_id uuid; a2_id uuid;
  r record; s numeric; n int;
  failed boolean;
  l1 uuid; c3_id uuid; l3a uuid; l3b uuid; v3a uuid; v3b uuid; e3_id uuid;
  lq1 uuid; lq1r uuid; lq1w uuid; lq2 uuid; lq2r uuid; lq2w uuid; lq3 uuid; lq3r uuid; fq1 uuid; fq1r uuid;
begin
  -- Setup: one learner, a published course (pass 60%), two 20-second videos
  -- (4 segments each), a single-choice and a multiple-choice question.
  insert into users (email) values ('learner@transfunnel.com') returning id into u_id;
  insert into courses (title, pass_percentage, status) values ('Test course', 60, 'published') returning id into c_id;
  -- One level with no quiz questions: it counts as passed, like a course made before levels.
  insert into levels (course_id, position, title) values (c_id, 1, 'Level 1') returning id into l1;
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c_id, l1, 1, 'V1', 'aaa', 20) returning id into v1;
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c_id, l1, 2, 'V2', 'bbb', 20) returning id into v2;
  insert into questions (course_id, position, text, type) values (c_id, 1, 'Single', 'single') returning id into q1;
  insert into options (question_id, position, text, is_correct) values (q1, 1, 'right', true) returning id into o1a;
  insert into options (question_id, position, text, is_correct) values (q1, 2, 'wrong', false) returning id into o1b;
  insert into questions (course_id, position, text, type) values (c_id, 2, 'Multiple', 'multiple') returning id into q2;
  insert into options (question_id, position, text, is_correct) values (q2, 1, 'right 1', true) returning id into o2a;
  insert into options (question_id, position, text, is_correct) values (q2, 2, 'right 2', true) returning id into o2b;
  insert into options (question_id, position, text, is_correct) values (q2, 3, 'wrong', false) returning id into o2c;
  -- Every video gets its lesson, as the builder writes them (since P2).
  insert into lessons (course_id, level_id, position, kind, title, video_id)
  select v.course_id, v.level_id, row_number() over (partition by v.level_id order by v.position), 'video', v.title, v.id
  from videos v where not exists (select 1 from lessons l where l.video_id = v.id);
  insert into enrollments (course_id, user_id, source) values (c_id, u_id, 'self') returning id into e_id;

  -- Video order: video 2 is locked until video 1 is complete.
  failed := false;
  begin perform record_video_progress(e_id, v2, '{0}', 0);
  exception when others then failed := sqlerrm = 'video_locked'; end;
  assert failed, 'video 2 should be locked before video 1 is complete';

  -- Assessment is locked until all videos are complete.
  failed := false;
  begin perform start_attempt(e_id);
  exception when others then failed := sqlerrm = 'videos_not_done'; end;
  assert failed, 'start_attempt should refuse before videos are done';

  -- First report credits at most one segment, even if it claims all four.
  select * into r from record_video_progress(e_id, v1, '{0,1,2,3}', 20);
  assert r.watched_segments = 1, format('first report credited %s segments, expected 1', r.watched_segments);
  assert not r.completed, 'video should not be complete after one segment';
  assert r.total_segments = 4, 'a 20-second video has 4 segments';

  -- A second report right away (no time passed) still credits at most one more.
  select * into r from record_video_progress(e_id, v1, '{0,1,2,3}', 20);
  assert r.watched_segments = 2, format('immediate second report: %s segments, expected 2', r.watched_segments);

  -- Out-of-range segments are ignored; the position is clamped to the video length.
  update video_progress set last_reported_at = now() - interval '60 seconds' where enrollment_id = e_id and video_id = v1;
  select * into r from record_video_progress(e_id, v1, '{-1,99}', 500);
  assert r.watched_segments = 2, 'out-of-range segments must not be credited';
  assert r.last_position_seconds = 20, 'position should be clamped to the duration';

  -- After 10 s at 2x, up to 5 new segments may be credited: video 1 completes (4/4).
  update video_progress set last_reported_at = now() - interval '10 seconds' where enrollment_id = e_id and video_id = v1;
  select * into r from record_video_progress(e_id, v1, '{2,3}', 20);
  assert r.watched_segments = 4 and r.completed, 'video 1 should complete at 4/4';

  -- 80% rule on video 2: 3 of 4 segments is 75%, not enough; 4 of 4 completes.
  perform record_video_progress(e_id, v2, '{0}', 5);
  update video_progress set last_reported_at = now() - interval '10 seconds' where enrollment_id = e_id and video_id = v2;
  select * into r from record_video_progress(e_id, v2, '{1,2}', 15);
  assert r.watched_segments = 3 and not r.completed, '75% must not complete a video';
  assert (select status from enrollments where id = e_id) = 'enrolled', 'enrollment stays enrolled until all videos are done';
  update video_progress set last_reported_at = now() - interval '10 seconds' where enrollment_id = e_id and video_id = v2;
  select * into r from record_video_progress(e_id, v2, '{3}', 20);
  assert r.completed, 'video 2 should complete at 4/4';
  assert (select status from enrollments where id = e_id) = 'videos_done', 'enrollment should be videos_done';

  -- Start: creates attempt 1; a second call returns the same open attempt.
  select id into a_id from start_attempt(e_id);
  select id into a2_id from start_attempt(e_id);
  assert a_id = a2_id, 'start_attempt should resume the open attempt';
  assert (select attempts_used from enrollments where id = e_id) = 1, 'attempts_used should be 1';
  assert (select status from enrollments where id = e_id) = 'assessment_in_progress', 'status should be assessment_in_progress';

  -- An option from another question is refused.
  failed := false;
  begin perform submit_attempt(a_id, jsonb_build_array(jsonb_build_object('question_id', q1, 'selected_option_ids', jsonb_build_array(o2a))));
  exception when others then failed := sqlerrm = 'option_not_in_question'; end;
  assert failed, 'options must belong to their question';

  -- Submit: single correct (1 point), multiple only half right (0 points,
  -- all-or-nothing) => 50%, below the 60% pass mark.
  s := submit_attempt(a_id, jsonb_build_array(
         jsonb_build_object('question_id', q1, 'selected_option_ids', jsonb_build_array(o1a)),
         jsonb_build_object('question_id', q2, 'selected_option_ids', jsonb_build_array(o2a))));
  assert s = 50.00, format('score %s, expected 50.00', s);
  select * into r from attempts where id = a_id;
  assert r.status = 'submitted' and r.submit_reason = 'learner' and r.score_points = 1 and r.max_points = 2,
    'attempt should be submitted with 1/2 points';
  -- Pass/fail is computed from the current pass mark (60%): 1/2 fails.
  assert not (r.score_points * 100 >= (select pass_percentage from courses where id = c_id) * r.max_points), '50% should fail a 60% pass mark';
  -- Lowering the pass mark after publishing flips pass/fail; the score stays.
  update courses set pass_percentage = 50 where id = c_id;
  assert (r.score_points * 100 >= (select pass_percentage from courses where id = c_id) * r.max_points), '50% should pass once the mark is 50%';
  assert (select score_pct from attempts where id = a_id) = 50.00, 'changing the pass mark never changes the score';
  assert (select is_correct from answers where attempt_id = a_id and question_id = q2) = false, 'partial multiple-choice is wrong';

  -- Double submit returns the stored score and changes nothing.
  s := submit_attempt(a_id, jsonb_build_array(
         jsonb_build_object('question_id', q2, 'selected_option_ids', jsonb_build_array(o2a, o2b))));
  assert s = 50.00, 'second submit should return the stored score';

  select * into r from enrollments where id = e_id;
  assert r.status = 'completed' and r.best_score_pct = 50.00 and r.completed_at is not null, 'enrollment should be completed with best 50';

  -- One attempt only (max_attempts = 1).
  failed := false;
  begin perform start_attempt(e_id);
  exception when others then failed := sqlerrm = 'no_attempts_left'; end;
  assert failed, 'a second attempt should be refused';

  -- Second course: pass mark exactly 50%, no videos; tests the boundary,
  -- unanswered questions and auto-submit at the due date.
  insert into courses (title, pass_percentage, status, due_at)
    values ('Boundary course', 50, 'published', now() + interval '1 day') returning id into c2_id;
  insert into questions (course_id, position, text, type) values (c2_id, 1, 'Q1', 'single') returning id into q1;
  insert into options (question_id, position, text, is_correct) values (q1, 1, 'right', true) returning id into o1a;
  insert into questions (course_id, position, text, type) values (c2_id, 2, 'Q2', 'single') returning id into q2;
  insert into options (question_id, position, text, is_correct) values (q2, 1, 'right', true) returning id into o2a;
  insert into enrollments (course_id, user_id, source) values (c2_id, u_id, 'admin') returning id into e2_id;

  -- A course with no videos can start straight away.
  select id into a_id from start_attempt(e2_id);
  -- Save one correct answer (as the API would), leave Q2 unanswered.
  insert into answers (attempt_id, question_id, selected_option_ids) values (a_id, q1, array[o1a]);

  -- Not past due yet: auto-submit does nothing.
  n := auto_submit_overdue(c2_id);
  assert n = 0, 'nothing is overdue yet';

  -- Past due: auto-submit scores the saved answers; Q2 unanswered = 0 points.
  update courses set due_at = now() - interval '1 minute' where id = c2_id;
  n := auto_submit_overdue(c2_id);
  assert n = 1, format('auto-submit submitted %s attempts, expected 1', n);
  select * into r from attempts where id = a_id;
  assert r.submit_reason = 'due_date' and r.score_pct = 50.00, 'auto-submit should score 50 with reason due_date';
  assert r.score_points * 100 >= (select pass_percentage from courses where id = c2_id) * r.max_points, '50% must pass an exactly-50% pass mark';
  assert (select points_awarded from answers where attempt_id = a_id and question_id = q2) = 0, 'unanswered scores 0';

  -- Past due: no new video credit or attempt.
  failed := false;
  begin perform start_attempt(e2_id);
  exception when others then failed := sqlerrm in ('past_due', 'no_attempts_left'); end;
  assert failed, 'no attempt after the due date';


  -- Third course: two levels, each with one 5-second video (1 segment) and a
  -- quiz, plus one final-test question (architecture.md 9.8).
  insert into courses (title, pass_percentage, status) values ('Levels course', 70, 'published') returning id into c3_id;
  insert into levels (course_id, position, title) values (c3_id, 1, 'Speaking') returning id into l3a;
  insert into levels (course_id, position, title) values (c3_id, 2, 'Email') returning id into l3b;
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c3_id, l3a, 1, 'VA', 'ccc', 5) returning id into v3a;
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c3_id, l3b, 2, 'VB', 'ddd', 5) returning id into v3b;
  insert into questions (course_id, level_id, position, text, type) values (c3_id, l3a, 1, 'LQ1', 'single') returning id into lq1;
  insert into options (question_id, position, text, is_correct) values (lq1, 1, 'right', true) returning id into lq1r;
  insert into options (question_id, position, text, is_correct) values (lq1, 2, 'wrong', false) returning id into lq1w;
  insert into questions (course_id, level_id, position, text, type) values (c3_id, l3a, 2, 'LQ2', 'single') returning id into lq2;
  insert into options (question_id, position, text, is_correct) values (lq2, 1, 'right', true) returning id into lq2r;
  insert into options (question_id, position, text, is_correct) values (lq2, 2, 'wrong', false) returning id into lq2w;
  insert into questions (course_id, level_id, position, text, type) values (c3_id, l3b, 3, 'LQ3', 'single') returning id into lq3;
  insert into options (question_id, position, text, is_correct) values (lq3, 1, 'right', true) returning id into lq3r;
  insert into questions (course_id, position, text, type) values (c3_id, 4, 'FQ1', 'single') returning id into fq1;
  insert into options (question_id, position, text, is_correct) values (fq1, 1, 'right', true) returning id into fq1r;
  insert into lessons (course_id, level_id, position, kind, title, video_id)
  select v.course_id, v.level_id, row_number() over (partition by v.level_id order by v.position), 'video', v.title, v.id
  from videos v where not exists (select 1 from lessons l where l.video_id = v.id);
  insert into enrollments (course_id, user_id, source) values (c3_id, u_id, 'self') returning id into e3_id;

  -- The level quiz needs the level's videos watched first.
  failed := false;
  begin perform submit_level_quiz(e3_id, l3a, '[]'::jsonb);
  exception when others then failed := sqlerrm = 'videos_not_done'; end;
  assert failed, 'level quiz should wait for the level videos';

  select * into r from record_video_progress(e3_id, v3a, '{0}', 5);
  assert r.completed, 'a 5-second video completes with its one segment';

  -- Level 2's video stays locked until level 1's quiz is passed.
  failed := false;
  begin perform record_video_progress(e3_id, v3b, '{0}', 0);
  exception when others then failed := sqlerrm = 'video_locked'; end;
  assert failed, 'level 2 video should be locked before level 1 is passed';
  failed := false;
  begin perform submit_level_quiz(e3_id, l3b, '[]'::jsonb);
  exception when others then failed := sqlerrm = 'level_locked'; end;
  assert failed, 'level 2 quiz should be locked before level 1 is passed';

  -- A question from another level is refused.
  failed := false;
  begin perform submit_level_quiz(e3_id, l3a, jsonb_build_array(jsonb_build_object('question_id', lq3, 'selected_option_ids', jsonb_build_array(lq3r))));
  exception when others then failed := sqlerrm = 'question_not_in_level'; end;
  assert failed, 'answers must be for questions of this level';

  -- Try 1: one right, one wrong. Not passed; the wrong question is named.
  select * into r from submit_level_quiz(e3_id, l3a, jsonb_build_array(
    jsonb_build_object('question_id', lq1, 'selected_option_ids', jsonb_build_array(lq1r)),
    jsonb_build_object('question_id', lq2, 'selected_option_ids', jsonb_build_array(lq2w))));
  assert r.correct_count = 1 and r.question_count = 2 and not r.passed, 'try 1 should be 1 of 2, not passed';
  assert r.wrong_question_ids = array[lq2], 'try 1 should name LQ2 as wrong';
  assert not level_passed(e3_id, l3a), 'level 1 is not passed after a wrong try';

  -- Try 2: an unanswered question counts as wrong.
  select * into r from submit_level_quiz(e3_id, l3a, jsonb_build_array(
    jsonb_build_object('question_id', lq1, 'selected_option_ids', jsonb_build_array(lq1r))));
  assert not r.passed and r.wrong_question_ids = array[lq2], 'unanswered counts as wrong';

  -- Try 3: all right. Passed; tries are numbered.
  select * into r from submit_level_quiz(e3_id, l3a, jsonb_build_array(
    jsonb_build_object('question_id', lq1, 'selected_option_ids', jsonb_build_array(lq1r)),
    jsonb_build_object('question_id', lq2, 'selected_option_ids', jsonb_build_array(lq2r))));
  assert r.passed and r.correct_count = 2 and r.wrong_question_ids = '{}', 'try 3 should pass';
  assert (select max(attempt_no) from level_quiz_attempts where enrollment_id = e3_id and level_id = l3a) = 3, 'three tries recorded';
  assert level_passed(e3_id, l3a), 'level 1 is passed';

  -- Level 2 unlocks. With its video watched but its quiz not passed, the final test stays locked.
  select * into r from record_video_progress(e3_id, v3b, '{0}', 5);
  assert r.completed, 'level 2 video completes once level 1 is passed';
  failed := false;
  begin perform start_attempt(e3_id);
  exception when others then failed := sqlerrm = 'levels_not_passed'; end;
  assert failed, 'final test should wait for every level';

  select * into r from submit_level_quiz(e3_id, l3b, jsonb_build_array(
    jsonb_build_object('question_id', lq3, 'selected_option_ids', jsonb_build_array(lq3r))));
  assert r.passed, 'level 2 quiz passes';

  -- Final test: only final questions count; level questions are refused.
  select id into a_id from start_attempt(e3_id);
  failed := false;
  begin perform submit_attempt(a_id, jsonb_build_array(jsonb_build_object('question_id', lq1, 'selected_option_ids', jsonb_build_array(lq1r))));
  exception when others then failed := sqlerrm = 'question_not_in_course'; end;
  assert failed, 'level questions are not part of the final test';
  s := submit_attempt(a_id, jsonb_build_array(jsonb_build_object('question_id', fq1, 'selected_option_ids', jsonb_build_array(fq1r))));
  assert s = 100.00, format('final test score %s, expected 100.00', s);
  assert (select max_points from attempts where id = a_id) = 1, 'final test scores only the 1 final question';
  assert (select count(*) from answers where attempt_id = a_id) = 1, 'only final questions get answer rows';
  assert (select count(*) from activity_log where action = 'level_quiz.submitted' and enrollment_id = e3_id) = 4, 'four level quiz tries logged';

  -- Activity log recorded the key events.
  assert (select count(*) from activity_log where action = 'video.completed') = 4, 'four video.completed events';
  assert (select count(*) from activity_log where action = 'attempt.submitted') = 3, 'three attempt.submitted events';

  -- V2 expand (P2, architecture.md 6.1.2). Lessons are added here the way the
  -- V1 builder now adds them; the migration's backfill is checked when it is
  -- applied (v2_execution_plan.md session log).
  insert into lessons (course_id, level_id, position, kind, title, video_id)
  select v.course_id, v.level_id, row_number() over (partition by v.level_id order by v.position), 'video', v.title, v.id
  from videos v where not exists (select 1 from lessons l where l.video_id = v.id);
  assert (select count(*) from videos v where (select count(*) from lessons l where l.video_id = v.id) <> 1) = 0,
    'every video has exactly one lesson';
  assert (select count(*) from lessons where position <> 1 and level_id = l3a) = 0, 'level 1 of course 3: one lesson at position 1';
  failed := false;
  begin insert into lessons (course_id, level_id, position, kind, title) values (c3_id, l3a, 9, 'video', 'no video');
  exception when check_violation then failed := true; end;
  assert failed, 'a video lesson needs its video';
  failed := false;
  begin insert into lessons (course_id, level_id, position, kind, title, body, url) values (c3_id, l3a, 9, 'reading', 'R', 'text', 'https://x.test');
  exception when check_violation then failed := true; end;
  assert failed, 'a reading has a body and nothing else';
  failed := false;
  begin insert into lessons (course_id, level_id, position, kind, title, url) values (c3_id, l3a, 9, 'link', 'L', 'javascript:alert(1)');
  exception when check_violation then failed := true; end;
  assert failed, 'links must be http(s)';
  -- Deleting a video or a level deletes its lessons (on a fresh course with no progress).
  insert into courses (title, pass_percentage) values ('Lessons course', 60) returning id into c2_id;
  insert into levels (course_id, position, title) values (c2_id, 1, 'M1') returning id into l1;
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c2_id, l1, 1, 'LV1', 'ddd', 20) returning id into v1;
  insert into lessons (course_id, level_id, position, kind, title, video_id) values (c2_id, l1, 1, 'video', 'LV1', v1);
  insert into lessons (course_id, level_id, position, kind, title, url) values (c2_id, l1, 2, 'link', 'L', 'https://example.com');
  delete from videos where id = v1;
  assert not exists (select 1 from lessons where video_id = v1), 'deleting a video deletes its lesson';
  delete from levels where id = l1;
  assert not exists (select 1 from lessons where level_id = l1), 'deleting a level deletes its lessons';
  assert (select count(*) from point_values) = 6 and (select sum(points) from point_values) = 100, 'six point values (10+5+10+5+20+50)';
  insert into questions (course_id, position, text, type) values (c3_id, 99, 'Order these', 'ordering');
  insert into points_ledger (user_id, enrollment_id, source_kind, source_id, points) values (u_id, e3_id, 'lesson', v3b, 10);
  failed := false;
  begin insert into points_ledger (user_id, enrollment_id, source_kind, source_id, points) values (u_id, e3_id, 'lesson', v3b, 10);
  exception when unique_violation then failed := true; end;
  assert failed, 'each thing pays once';

  raise notice 'All function tests passed';
end $$;

-- V2 functions (P3; architecture.md 6.1.3, 9.1–9.3, 9.8–9.11): items in
-- order, module quizzes checked one question at a time with every response
-- shape, points paid once, practice, partial credit and the V1 transition.
do $$
declare
  u_id uuid; u2_id uuid; c_id uuid; ma uuid; mb uuid; e_id uuid; e2_id uuid; a_id uuid;
  vid uuid; l_vid uuid; l_read uuid; l_link uuid; l_b uuid;
  q_single uuid; s_right uuid; s_wrong uuid;
  q_multi uuid; m_r1 uuid; m_r2 uuid; m_w uuid;
  q_tf uuid; tf_true uuid; tf_false uuid;
  q_scen uuid; sc_right uuid; sc_wrong uuid;
  q_match uuid; mt1 uuid; mt2 uuid; mt3 uuid;
  q_order uuid; st1 uuid; st2 uuid; st3 uuid; st4 uuid;
  q_fill uuid;
  q_b uuid; b_right uuid;
  f_match uuid; fm1 uuid; fm2 uuid; fm3 uuid;
  f_order uuid; fo1 uuid; fo2 uuid; fo3 uuid; fo4 uuid;
  f_fill uuid; f_multi uuid; fmu1 uuid; fmu2 uuid; fmu3 uuid; f_single uuid; fs_right uuid; fs_wrong uuid;
  r record; s numeric; failed boolean;
begin
  insert into users (email) values ('v2learner@transfunnel.com') returning id into u_id;
  insert into users (email) values ('v2other@transfunnel.com') returning id into u2_id;
  insert into courses (title, pass_percentage, status) values ('V2 course', 57, 'published') returning id into c_id;
  insert into levels (course_id, position, title) values (c_id, 1, 'Module A') returning id into ma;
  insert into levels (course_id, position, title) values (c_id, 2, 'Module B') returning id into mb;

  -- Module A: a 5-second video, a reading, a link; then a quiz with one question of each type.
  insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds) values (c_id, ma, 1, 'Vid', 'eee', 5) returning id into vid;
  insert into lessons (course_id, level_id, position, kind, title, video_id) values (c_id, ma, 1, 'video', 'Vid', vid) returning id into l_vid;
  insert into lessons (course_id, level_id, position, kind, title, body) values (c_id, ma, 2, 'reading', 'Read', 'Some text') returning id into l_read;
  insert into lessons (course_id, level_id, position, kind, title, url) values (c_id, ma, 3, 'link', 'Link', 'https://example.com') returning id into l_link;
  insert into lessons (course_id, level_id, position, kind, title, body) values (c_id, mb, 1, 'reading', 'Read B', 'More text') returning id into l_b;

  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 1, 'Single', 'single') returning id into q_single;
  insert into options (question_id, position, text, is_correct) values (q_single, 1, 'right', true) returning id into s_right;
  insert into options (question_id, position, text, is_correct) values (q_single, 2, 'wrong', false) returning id into s_wrong;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 2, 'Multiple', 'multiple') returning id into q_multi;
  insert into options (question_id, position, text, is_correct) values (q_multi, 1, 'r1', true) returning id into m_r1;
  insert into options (question_id, position, text, is_correct) values (q_multi, 2, 'r2', true) returning id into m_r2;
  insert into options (question_id, position, text, is_correct) values (q_multi, 3, 'w', false) returning id into m_w;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 3, 'The sky is blue', 'true_false') returning id into q_tf;
  insert into options (question_id, position, text, is_correct) values (q_tf, 1, 'True', true) returning id into tf_true;
  insert into options (question_id, position, text, is_correct) values (q_tf, 2, 'False', false) returning id into tf_false;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 4, 'A client calls...', 'scenario') returning id into q_scen;
  insert into options (question_id, position, text, is_correct) values (q_scen, 1, 'Listen', true) returning id into sc_right;
  insert into options (question_id, position, text, is_correct) values (q_scen, 2, 'Hang up', false) returning id into sc_wrong;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 5, 'Match', 'matching') returning id into q_match;
  insert into options (question_id, position, text, match_text) values (q_match, 1, 'Email', 'Written') returning id into mt1;
  insert into options (question_id, position, text, match_text) values (q_match, 2, 'Call', 'Spoken') returning id into mt2;
  insert into options (question_id, position, text, match_text) values (q_match, 3, 'Wave', 'Gesture') returning id into mt3;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 6, 'Order', 'ordering') returning id into q_order;
  insert into options (question_id, position, text) values (q_order, 1, 'one') returning id into st1;
  insert into options (question_id, position, text) values (q_order, 2, 'two') returning id into st2;
  insert into options (question_id, position, text) values (q_order, 3, 'three') returning id into st3;
  insert into options (question_id, position, text) values (q_order, 4, 'four') returning id into st4;
  insert into questions (course_id, level_id, position, text, type) values (c_id, ma, 7, 'Say ___ please', 'fill_blank') returning id into q_fill;
  insert into options (question_id, position, text, is_correct) values (q_fill, 1, 'Thank You', true);
  insert into options (question_id, position, text, is_correct) values (q_fill, 2, 'thanks', true);
  insert into questions (course_id, level_id, position, text, type) values (c_id, mb, 8, 'B single', 'single') returning id into q_b;
  insert into options (question_id, position, text, is_correct) values (q_b, 1, 'right', true) returning id into b_right;

  -- Final test: matching (3 pairs), ordering (4 steps), fill the blank, multiple, single; 1 point each.
  insert into questions (course_id, position, text, type) values (c_id, 9, 'F match', 'matching') returning id into f_match;
  insert into options (question_id, position, text, match_text) values (f_match, 1, 'a', 'A') returning id into fm1;
  insert into options (question_id, position, text, match_text) values (f_match, 2, 'b', 'B') returning id into fm2;
  insert into options (question_id, position, text, match_text) values (f_match, 3, 'c', 'C') returning id into fm3;
  insert into questions (course_id, position, text, type) values (c_id, 10, 'F order', 'ordering') returning id into f_order;
  insert into options (question_id, position, text) values (f_order, 1, '1') returning id into fo1;
  insert into options (question_id, position, text) values (f_order, 2, '2') returning id into fo2;
  insert into options (question_id, position, text) values (f_order, 3, '3') returning id into fo3;
  insert into options (question_id, position, text) values (f_order, 4, '4') returning id into fo4;
  insert into questions (course_id, position, text, type) values (c_id, 11, 'F fill ___', 'fill_blank') returning id into f_fill;
  insert into options (question_id, position, text, is_correct) values (f_fill, 1, 'agenda', true);
  insert into questions (course_id, position, text, type) values (c_id, 12, 'F multi', 'multiple') returning id into f_multi;
  insert into options (question_id, position, text, is_correct) values (f_multi, 1, 'r1', true) returning id into fmu1;
  insert into options (question_id, position, text, is_correct) values (f_multi, 2, 'r2', true) returning id into fmu2;
  insert into options (question_id, position, text, is_correct) values (f_multi, 3, 'w', false) returning id into fmu3;
  insert into questions (course_id, position, text, type) values (c_id, 13, 'F single', 'single') returning id into f_single;
  insert into options (question_id, position, text, is_correct) values (f_single, 1, 'right', true) returning id into fs_right;
  insert into options (question_id, position, text, is_correct) values (f_single, 2, 'wrong', false) returning id into fs_wrong;

  insert into enrollments (course_id, user_id, source) values (c_id, u_id, 'self') returning id into e_id;

  -- Items unlock in order inside a module; later modules wait for earlier ones.
  assert lesson_locked(e_id, l_read) and not lesson_locked(e_id, l_vid), 'only the first item is unlocked';
  failed := false;
  begin perform open_lesson(e_id, l_read);
  exception when others then failed := sqlerrm = 'lesson_locked'; end;
  assert failed, 'item 2 is locked before item 1 is done';
  failed := false;
  begin perform open_lesson(e_id, l_b);
  exception when others then failed := sqlerrm = 'lesson_locked'; end;
  assert failed, 'module B items are locked before module A is cleared';
  failed := false;
  begin perform complete_lesson(e_id, l_vid);
  exception when others then failed := sqlerrm = 'lesson_is_video'; end;
  assert failed, 'videos finish by watching, not Mark as done';

  -- The video completes and pays 10 once.
  select * into r from record_video_progress(e_id, vid, '{0}', 5);
  assert r.completed, 'a 5-second video completes with one segment';
  assert item_done(e_id, l_vid), 'the video item is done';
  assert (select points from points_ledger where enrollment_id = e_id and source_kind = 'lesson' and source_id = l_vid) = 10, 'video pays 10';
  perform record_video_progress(e_id, vid, '{0}', 5);
  assert (select count(*) from points_ledger where enrollment_id = e_id) = 1, 'a complete video pays once';

  -- Mark as done is refused before the item is opened; then pays 5 once.
  failed := false;
  begin perform complete_lesson(e_id, l_read);
  exception when others then failed := sqlerrm = 'not_opened'; end;
  assert failed, 'Mark as done needs the item opened first';
  select * into r from open_lesson(e_id, l_read);
  assert r.opened_at is not null and r.completed_at is null, 'opening records opened_at';
  select * into r from complete_lesson(e_id, l_read);
  assert r.completed_at is not null and r.points_earned = 5, 'a reading pays 5';
  select * into r from complete_lesson(e_id, l_read);
  assert r.points_earned = 0, 'Mark as done twice pays once';

  -- The module quiz waits for every item; the link is still not done.
  failed := false;
  begin perform check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(s_right)));
  exception when others then failed := sqlerrm = 'items_not_done'; end;
  assert failed, 'the module quiz waits for every item';
  assert level_quiz_locked(e_id, ma), 'quiz locked helper agrees';
  assert (select status from enrollments where id = e_id) = 'enrolled', 'not every item is done yet';
  perform open_lesson(e_id, l_link);
  perform complete_lesson(e_id, l_link);
  assert not level_quiz_locked(e_id, ma), 'the quiz unlocks when every item is done';
  failed := false;
  begin perform check_quiz_question(e_id, q_b, jsonb_build_object('selected_option_ids', jsonb_build_array(b_right)));
  exception when others then failed := sqlerrm = 'level_locked'; end;
  assert failed, 'module B quiz is locked before module A is cleared';
  failed := false;
  begin perform check_quiz_question(e_id, f_single, jsonb_build_object('selected_option_ids', jsonb_build_array(fs_right)));
  exception when others then failed := sqlerrm = 'question_not_in_quiz'; end;
  assert failed, 'final-test questions cannot be checked';

  -- Malformed answers are refused and store nothing.
  failed := false;
  begin perform check_quiz_question(e_id, q_single, '[]'::jsonb);
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a response must be an object';
  failed := false;
  begin perform check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(s_right, s_wrong)));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'single choice takes one option';
  failed := false;
  begin perform check_quiz_question(e_id, q_multi, jsonb_build_object('selected_option_ids', '[]'::jsonb));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a check needs an answer';
  failed := false;
  begin perform check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(m_r1)));
  exception when others then failed := sqlerrm = 'option_not_in_question'; end;
  assert failed, 'options must belong to the question';
  failed := false;
  begin perform check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array('not-a-uuid')));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'option ids must be uuids';
  failed := false;
  begin perform check_quiz_question(e_id, q_match, jsonb_build_object('pairs', jsonb_build_array(jsonb_build_object('option_id', mt1, 'match_text', 'Invented'))));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a match must be one of the question''s right-hand texts';
  failed := false;
  begin perform check_quiz_question(e_id, q_match, jsonb_build_object('pairs', jsonb_build_array(
          jsonb_build_object('option_id', mt1, 'match_text', 'Written'), jsonb_build_object('option_id', mt1, 'match_text', 'Spoken'))));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a left item is paired once';
  failed := false;
  begin perform check_quiz_question(e_id, q_order, jsonb_build_object('order', jsonb_build_array(st1, st2, st3)));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'an order lists every step';
  failed := false;
  begin perform check_quiz_question(e_id, q_fill, jsonb_build_object('text', '   '));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a blank needs text';
  assert not exists (select 1 from quiz_checks where enrollment_id = e_id), 'refused checks store nothing';

  -- Single: wrong at check 1 (no parts, nothing earned), right at check 2 pays 5.
  select * into r from check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(s_wrong)));
  assert not r.correct and r.parts is null and r.points_earned = 0 and not r.module_cleared and not r.practice, 'single wrong';
  select * into r from check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(s_right)));
  assert r.correct and r.points_earned = 5, format('right at check 2 pays 5, got %s', r.points_earned);
  assert (select max(check_no) from quiz_checks where enrollment_id = e_id and question_id = q_single) = 2, 'checks are numbered';

  -- Solved questions stay solved: checking again is practice.
  select * into r from check_quiz_question(e_id, q_single, jsonb_build_object('selected_option_ids', jsonb_build_array(s_wrong)));
  assert r.practice and not r.correct and r.points_earned = 0, 're-checking a solved question is practice';
  assert (select count(*) from quiz_checks where enrollment_id = e_id and question_id = q_single) = 2, 'practice stores nothing';

  -- Multiple: each selected option marked, "missed" when a right one is not selected; parts only name selected options.
  select * into r from check_quiz_question(e_id, q_multi, jsonb_build_object('selected_option_ids', jsonb_build_array(m_r1, m_w)));
  assert not r.correct, 'multiple half right is wrong';
  assert r.parts = jsonb_build_object('selected', jsonb_build_object(m_r1, true, m_w, false), 'missed', true),
    format('multiple parts: %s', r.parts);
  assert position(m_r2::text in r.parts::text) = 0, 'parts never name the missed right option';
  select * into r from check_quiz_question(e_id, q_multi, jsonb_build_object('selected_option_ids', jsonb_build_array(m_r1)));
  assert not r.correct and r.parts->'missed' = 'true'::jsonb, 'still missing one';
  select * into r from check_quiz_question(e_id, q_multi, jsonb_build_object('selected_option_ids', jsonb_build_array(m_r2, m_r1)));
  assert r.correct and r.points_earned = 5 and r.parts->'missed' = 'false'::jsonb, 'multiple right at check 3 pays 5';

  -- True/false and scenario right at check 1 pay 10.
  select * into r from check_quiz_question(e_id, q_tf, jsonb_build_object('selected_option_ids', jsonb_build_array(tf_true)));
  assert r.correct and r.points_earned = 10, 'true/false right first pays 10';
  select * into r from check_quiz_question(e_id, q_scen, jsonb_build_object('selected_option_ids', jsonb_build_array(sc_right)));
  assert r.correct and r.points_earned = 10, 'scenario right first pays 10';

  -- Matching: each pair marked; a missing pair counts as wrong; parts never hold a right-hand text.
  select * into r from check_quiz_question(e_id, q_match, jsonb_build_object('pairs', jsonb_build_array(
    jsonb_build_object('option_id', mt1, 'match_text', 'Written'),
    jsonb_build_object('option_id', mt2, 'match_text', 'Gesture'))));
  assert not r.correct and r.parts = jsonb_build_object(mt1, true, mt2, false, mt3, false), format('matching parts: %s', r.parts);
  assert r.parts::text !~ '(Written|Spoken|Gesture)', 'parts never hold a right-hand text';
  select * into r from check_quiz_question(e_id, q_match, jsonb_build_object('pairs', jsonb_build_array(
    jsonb_build_object('option_id', mt3, 'match_text', 'Gesture'),
    jsonb_build_object('option_id', mt1, 'match_text', 'Written'),
    jsonb_build_object('option_id', mt2, 'match_text', 'Spoken'))));
  assert r.correct and r.points_earned = 5, 'matching right later pays 5';

  -- Ordering: each position marked right or wrong.
  select * into r from check_quiz_question(e_id, q_order, jsonb_build_object('order', jsonb_build_array(st1, st3, st2, st4)));
  assert not r.correct and r.parts = '[true, false, false, true]'::jsonb, format('ordering parts: %s', r.parts);
  select * into r from check_quiz_question(e_id, q_order, jsonb_build_object('order', jsonb_build_array(st1, st2, st3, st4)));
  assert r.correct and r.points_earned = 5, 'ordering right later pays 5';

  -- Fill the blank: a typo is wrong; case and extra spaces don't matter. Solving
  -- the last question clears the module: question 10 + module 20.
  select * into r from check_quiz_question(e_id, q_fill, jsonb_build_object('text', 'thank yuo'));
  assert not r.correct and r.parts is null, 'a typo is wrong';
  assert not level_cleared(e_id, ma), 'not cleared while a question is unsolved';
  failed := false;
  begin perform start_attempt(e_id);
  exception when others then failed := sqlerrm = 'videos_not_done'; end;
  assert failed, 'the final test waits for every item (module B)';
  select * into r from check_quiz_question(e_id, q_fill, jsonb_build_object('text', '  THANK   you '));
  assert r.correct and r.module_cleared and not r.practice, 'the last solve clears the module';
  assert r.points_earned = 5 + 20, format('right later + module bonus = 25, got %s', r.points_earned);
  assert level_cleared(e_id, ma) and level_passed(e_id, ma), 'module A cleared (and level_passed agrees)';
  assert (select count(*) from activity_log where action = 'module.cleared' and enrollment_id = e_id) = 1, 'module.cleared logged once';

  -- After clearing: practice earns nothing and stores nothing.
  select * into r from check_quiz_question(e_id, q_tf, jsonb_build_object('selected_option_ids', jsonb_build_array(tf_false)));
  assert r.practice and not r.correct and r.points_earned = 0 and r.module_cleared, 'practice after clearing';
  assert (select count(*) from quiz_checks where enrollment_id = e_id and question_id = q_tf) = 1, 'practice stores no check';

  -- Wrong checks never carry the key: multiple names only selected options, matching only left items.
  assert not exists (
    select 1 from quiz_checks k join questions q on q.id = k.question_id
    where k.enrollment_id = e_id and q.type = 'multiple'
      and exists (select 1 from jsonb_object_keys(k.parts->'selected') key
                  where not (k.response->'selected_option_ids') ? key)), 'multiple parts name only the selected options';

  -- Module A points: video 10, reading 5, link 5; questions 5+5+10+10+5+5+5; module 20.
  assert (select sum(points) from points_ledger where enrollment_id = e_id) = 10 + 5 + 5 + 45 + 20,
    format('module A points: %s', (select sum(points) from points_ledger where enrollment_id = e_id));
  assert (select count(*) from points_ledger where enrollment_id = e_id and source_kind = 'question') = 7, 'each question pays once';

  -- Module B unlocks; its reading and quiz finish the course's items and modules.
  perform open_lesson(e_id, l_b);
  perform complete_lesson(e_id, l_b);
  assert (select status from enrollments where id = e_id) = 'videos_done', 'every item done sets videos_done';
  failed := false;
  begin perform start_attempt(e_id);
  exception when others then failed := sqlerrm = 'levels_not_passed'; end;
  assert failed, 'the final test waits for every module';
  select * into r from check_quiz_question(e_id, q_b, jsonb_build_object('selected_option_ids', jsonb_build_array(b_right)));
  assert r.correct and r.module_cleared and r.points_earned = 10 + 20, 'module B: right first + bonus';

  -- Final test with partial credit: matching 1 of 3 (0.33), ordering 2 of 4
  -- (0.50), blank right (1), multiple right (1), single wrong (0) = 2.83 of 5.
  select id into a_id from start_attempt(e_id);
  failed := false;
  begin perform submit_attempt(a_id, jsonb_build_array(jsonb_build_object('question_id', f_order,
          'response', jsonb_build_object('order', jsonb_build_array(fo1, fo2, fo3, fo3)))));
  exception when others then failed := sqlerrm = 'bad_response'; end;
  assert failed, 'a final-test order must list every step once';
  failed := false;
  begin perform submit_attempt(a_id, jsonb_build_array(jsonb_build_object('question_id', f_match,
          'response', jsonb_build_object('pairs', jsonb_build_array(jsonb_build_object('option_id', mt1, 'match_text', 'A'))))));
  exception when others then failed := sqlerrm = 'option_not_in_question'; end;
  assert failed, 'a final-test pair must use the question''s own left items';
  -- Autosaved answers (as the API saves them) are scored at submit too.
  insert into answers (attempt_id, question_id, selected_option_ids) values (a_id, f_multi, array[fmu1, fmu2]);
  s := submit_attempt(a_id, jsonb_build_array(
    jsonb_build_object('question_id', f_match, 'response', jsonb_build_object('pairs', jsonb_build_array(
      jsonb_build_object('option_id', fm1, 'match_text', 'A'),
      jsonb_build_object('option_id', fm2, 'match_text', 'C'),
      jsonb_build_object('option_id', fm3, 'match_text', 'B')))),
    jsonb_build_object('question_id', f_order, 'response', jsonb_build_object('order', jsonb_build_array(fo1, fo3, fo2, fo4))),
    jsonb_build_object('question_id', f_fill, 'response', jsonb_build_object('text', ' Agenda ')),
    jsonb_build_object('question_id', f_single, 'selected_option_ids', jsonb_build_array(fs_wrong))));
  assert s = 56.60, format('final test %s, expected 56.60', s);
  select * into r from attempts where id = a_id;
  assert r.score_points = 2.83 and r.max_points = 5, format('score %s / %s, expected 2.83 / 5', r.score_points, r.max_points);
  assert (select points_awarded from answers where attempt_id = a_id and question_id = f_match) = 0.33, 'matching 1 of 3 = 0.33';
  assert (select points_awarded from answers where attempt_id = a_id and question_id = f_order) = 0.50, 'ordering 2 of 4 = 0.50';
  assert (select not is_correct from answers where attempt_id = a_id and question_id = f_order), 'partial credit is not correct';
  assert (select is_correct and points_awarded = 1 from answers where attempt_id = a_id and question_id = f_fill), 'blank right after trimming and lower-casing';
  assert (select is_correct from answers where attempt_id = a_id and question_id = f_multi), 'autosaved multiple answer scored';
  assert (select response is not null from answers where attempt_id = a_id and question_id = f_order), 'response stored';
  -- Pass/fail on decimals: 283 < 57 * 5 = 285 fails; at 56%, 283 >= 280 passes.
  assert not (r.score_points * 100 >= (select pass_percentage from courses where id = c_id) * r.max_points), '56.6% fails a 57% mark';
  update courses set pass_percentage = 56 where id = c_id;
  assert (r.score_points * 100 >= (select pass_percentage from courses where id = c_id) * r.max_points), '56.6% passes a 56% mark';

  -- Final test pays the score % rounded (57) and the course bonus (50), once.
  assert (select points from points_ledger where enrollment_id = e_id and source_kind = 'final_test') = 57, 'final test pays 57';
  assert (select points from points_ledger where enrollment_id = e_id and source_kind = 'course') = 50, 'course bonus 50';
  s := submit_attempt(a_id, '[]'::jsonb);
  assert s = 56.60 and (select count(*) from points_ledger where enrollment_id = e_id and source_kind in ('final_test', 'course')) = 2,
    'a second submit pays nothing more';

  -- Transition (removed in P9): a V1 passed try clears the module; no V2 checks needed.
  insert into enrollments (course_id, user_id, source) values (c_id, u2_id, 'self') returning id into e2_id;
  assert not level_cleared(e2_id, ma), 'a new learner has not cleared module A';
  insert into level_quiz_attempts (enrollment_id, level_id, attempt_no, correct_count, question_count, passed)
    values (e2_id, ma, 1, 7, 7, true);
  assert level_cleared(e2_id, ma) and not lesson_locked(e2_id, l_b), 'a V1 passed try clears the module and unlocks the next';

  -- A due-date submit pays like a normal one.
  assert (select count(*) from points_ledger p join attempts a on a.id = p.source_id
          where p.source_kind = 'final_test' and a.submit_reason = 'due_date') >= 1,
    'the auto-submitted final test (V1 block) paid its score';

  raise notice 'All V2 function tests passed';
end $$;

rollback;
