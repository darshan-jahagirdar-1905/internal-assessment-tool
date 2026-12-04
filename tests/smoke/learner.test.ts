// Learner flow, V1 as built (architecture.md 7.2, 9.1, 9.2, 9.4, 9.8).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  admin, learner, publishedCourse, rightAnswer, sleep, startApi, stopApi, watchVideo, wrongAnswer,
  type Client, type Json,
} from './helpers.js'

let course: Json // the admin view, with the answer key
let me: Client

before(async () => {
  await startApi()
  course = await publishedCourse(await admin('learner-flow-admin'), 'Learner flow')
  me = learner('learner-flow')
})
after(stopApi)

const video = (level: number, index: number) => course.levels[level].videos[index]

test('the course list shows the published course, not yet enrolled', async () => {
  const { courses } = await me.expect(200, 'GET', '/courses')
  const row = courses.find((c: Json) => c.id === course.id)
  assert.ok(row, 'published course is listed')
  assert.equal(row.enrollment, null)
  assert.equal(row.video_count, 3)
  assert.equal(row.question_count, 3)
})

test('before enrolling, everything is locked', async () => {
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.enrollment, null)
  assert.equal(page.assessment.state, 'not_enrolled')
  assert.ok(page.videos.every((v: Json) => v.locked))
  const progress = await me.post(`/videos/${video(0, 0).id}/progress`, { segments: [0], position: 0 })
  assert.equal(progress.status, 404)
})

test('enrolling opens the first video only, and is idempotent', async () => {
  const page = await me.expect(200, 'POST', `/courses/${course.id}/enroll`)
  assert.equal(page.enrollment.status, 'enrolled')
  assert.deepEqual(page.videos.map((v: Json) => v.locked), [false, true, true])
  assert.deepEqual(page.levels.map((l: Json) => l.unlocked), [true, false])
  assert.equal(page.levels[0].quiz.unlocked, false)
  assert.equal(page.assessment.state, 'locked')
  await me.expect(200, 'POST', `/courses/${course.id}/enroll`)
})

test('a locked video refuses progress', async () => {
  const res = await me.post(`/videos/${video(0, 1).id}/progress`, { segments: [0], position: 0 })
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'video_locked')
})

test('video progress credits at most what could have played (2x rule)', async () => {
  const id = video(0, 0).id
  const all = { segments: [0, 1, 2, 3], position: 20 }
  // The first report credits one segment, however many are posted.
  let p = await me.expect(200, 'POST', `/videos/${id}/progress`, all)
  assert.equal(p.watched_segments, 1)
  assert.equal(p.total_segments, 4)
  assert.equal(p.completed, false)
  // Straight after, still only one more.
  p = await me.expect(200, 'POST', `/videos/${id}/progress`, all)
  assert.equal(p.watched_segments, 2)
  // 2.6 real seconds at 2x could play 5.2 seconds: one more segment, plus one.
  await sleep(2600)
  p = await me.expect(200, 'POST', `/videos/${id}/progress`, all)
  assert.equal(p.watched_segments, 4)
  assert.equal(p.completed, true)
  assert.equal(p.watched_pct, 100)
  // Complete stays complete; the resume position is kept.
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.videos[0].completed, true)
  assert.equal(page.videos[0].resume_position_seconds, 20)
  assert.equal(page.videos[1].locked, false)
})

test('the level quiz opens only when the level\'s videos are done', async () => {
  const res = await me.get(`/levels/${course.levels[0].id}/quiz`)
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'items_not_done')
  await watchVideo(me, video(0, 1).id)
  const quiz = await me.expect(200, 'GET', `/levels/${course.levels[0].id}/quiz`)
  assert.equal(quiz.questions.length, 2)
  assert.equal(quiz.passed, false)
  assert.equal(quiz.next_level.id, course.levels[1].id)
})

test('a level quiz can be failed, then passed', async () => {
  const level = course.levels[0]
  const [q1, q2] = level.questions
  const fail = await me.expect(200, 'POST', `/levels/${level.id}/quiz`, { answers: [rightAnswer(q1), wrongAnswer(q2)] })
  assert.equal(fail.passed, false)
  assert.equal(fail.correct_count, 1)
  assert.deepEqual(fail.wrong_question_ids, [q2.id])
  // Two options on a single-choice question is refused.
  const bad = await me.post(`/levels/${level.id}/quiz`, {
    answers: [{ question_id: q1.id, selected_option_ids: q1.options.map((o: Json) => o.id).slice(0, 2) }],
  })
  assert.equal(bad.status, 422)
  const pass = await me.expect(200, 'POST', `/levels/${level.id}/quiz`, { answers: [rightAnswer(q1), rightAnswer(q2)] })
  assert.equal(pass.passed, true)
  assert.equal(pass.score_pct, 100)

  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.levels[0].passed, true)
  assert.equal(page.levels[0].quiz.tries, 2)
  assert.equal(page.levels[1].unlocked, true)
  assert.equal(page.videos[2].locked, false)
})

test('the final test stays locked until every level is passed', async () => {
  await watchVideo(me, video(1, 0).id)
  // Every video is done, but level 2's quiz isn't passed yet.
  const res = await me.post(`/courses/${course.id}/attempt`)
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'levels_not_passed')
  const level = course.levels[1]
  await me.expect(200, 'POST', `/levels/${level.id}/quiz`, { answers: level.questions.map(rightAnswer) })
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.assessment.state, 'available')
})

test('final test: start, resume, autosave, submit, double submit', async () => {
  const { attempt_id } = await me.expect(200, 'POST', `/courses/${course.id}/attempt`)
  const again = await me.expect(200, 'POST', `/courses/${course.id}/attempt`)
  assert.equal(again.attempt_id, attempt_id, 'a second start resumes the open attempt')

  const attempt = await me.expect(200, 'GET', `/attempts/${attempt_id}`)
  assert.equal(attempt.status, 'in_progress')
  assert.deepEqual(attempt.questions.map((q: Json) => q.id), course.questions.map((q: Json) => q.id))
  assert.deepEqual(attempt.answers, [])

  const [f1, f2, f3] = course.questions
  // Autosave one answer, then change it.
  await me.expect(200, 'PUT', `/attempts/${attempt_id}/answers`, wrongAnswer(f1))
  await me.expect(200, 'PUT', `/attempts/${attempt_id}/answers`, rightAnswer(f1))
  const saved = await me.expect(200, 'GET', `/attempts/${attempt_id}`)
  assert.deepEqual(saved.answers, [{ ...rightAnswer(f1), response: null }])
  // Refused: an option from another question, two options on a single-choice question.
  const foreign = await me.put(`/attempts/${attempt_id}/answers`, { question_id: f1.id, selected_option_ids: [f2.options[0].id] })
  assert.equal(foreign.status, 422)
  const two = await me.put(`/attempts/${attempt_id}/answers`, {
    question_id: f3.id, selected_option_ids: f3.options.map((o: Json) => o.id).slice(0, 2),
  })
  assert.equal(two.status, 422)
  assert.equal(two.body.error, 'single_choice')

  // Submit: 2 of 3 right. The learner gets the score and the points only:
  // 67 for the final test (the score %, rounded) and the 50 completion bonus.
  const answers = [rightAnswer(f1), rightAnswer(f2), wrongAnswer(f3)]
  const result = await me.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers })
  assert.deepEqual(result, { score_pct: 66.67, points_earned: 117 })
  const twice = await me.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers: [] })
  assert.deepEqual(twice, { score_pct: 66.67, points_earned: 117 }, 'a second submit returns the stored score')

  const late = await me.put(`/attempts/${attempt_id}/answers`, rightAnswer(f3))
  assert.equal(late.status, 409)
  assert.equal(late.body.error, 'attempt_submitted')
  const done = await me.expect(200, 'GET', `/attempts/${attempt_id}`)
  assert.equal(done.status, 'submitted')
  assert.equal(done.score_pct, 66.67)
  assert.equal(done.questions, undefined)
})

test('after the final test: completed with the score, no more attempts', async () => {
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.assessment.state, 'completed')
  assert.equal(page.assessment.score_pct, 66.67)
  assert.equal(page.enrollment.status, 'completed')
  const { courses } = await me.expect(200, 'GET', '/courses')
  const row = courses.find((c: Json) => c.id === course.id)
  assert.equal(row.enrollment.status, 'completed')
  assert.equal(row.enrollment.score_pct, 66.67)
  assert.equal(row.enrollment.levels_passed, 2)
  assert.equal(row.enrollment.levels_first_time, 0, 'modules cleared by V1 tries are not first-time')
  assert.equal(row.enrollment.videos_completed, 3)
  const res = await me.post(`/courses/${course.id}/attempt`)
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'no_attempts_left')
})

test('me returns the signed-in learner', async () => {
  const body = await me.expect(200, 'GET', '/me')
  assert.equal(body.email, me.user)
  assert.equal(body.role, 'learner')
})
