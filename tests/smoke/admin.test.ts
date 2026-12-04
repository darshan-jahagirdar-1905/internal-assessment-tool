// Admin flow, V1 as built (architecture.md 7.3, 9.3, 9.6, 9.7).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  admin, email, finishLevels, learner, lessonCount, lessonProblems, publishedCourse, rightAnswer, sampleContent,
  setFullName, setScore, startApi, stopApi, videoId, wrongAnswer, type Client, type Json,
} from './helpers.js'

let boss: Client

before(async () => {
  await startApi()
  boss = await admin('admin-flow')
})
after(stopApi)

test('create a draft, edit its details, save content', async () => {
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: '  Admin flow draft  ' })
  assert.equal(draft.title, 'Admin flow draft')
  assert.equal(draft.status, 'draft')
  assert.equal(draft.pass_percentage, 70)
  assert.deepEqual(draft.levels.map((l: Json) => l.title), ['Module 1'])

  const due = new Date(Date.now() + 7 * 86400_000).toISOString()
  const edited = await boss.expect(200, 'PUT', `/admin/courses/${draft.id}`, {
    title: 'Admin flow draft', description: 'About it', pass_percentage: 80, due_at: due,
  })
  assert.equal(edited.description, 'About it')
  assert.equal(edited.pass_percentage, 80)
  assert.equal(new Date(edited.due_at).toISOString(), due)
  const bad = await boss.put(`/admin/courses/${draft.id}`, { title: '', pass_percentage: 0 })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.error, 'validation')

  const saved = await boss.expect(200, 'PUT', `/admin/courses/${draft.id}/content`, sampleContent())
  assert.equal(saved.levels.length, 2)
  assert.deepEqual(saved.levels.map((l: Json) => l.videos.length), [2, 1])
  assert.deepEqual(saved.levels.map((l: Json) => l.questions.length), [2, 1])
  assert.equal(saved.questions.length, 3)
  assert.deepEqual(saved.videos.map((v: Json) => v.position), [1, 2, 3])
  assert.ok(saved.questions[0].options.some((o: Json) => o.is_correct), 'admins see the answer key')

  const reread = await boss.expect(200, 'GET', `/admin/courses/${draft.id}`)
  assert.deepEqual(reread.levels.map((l: Json) => l.title), ['Basics', 'Next steps'])

  // V2 lessons stay in step with the videos the V1 builder saves (P2).
  assert.deepEqual(await lessonProblems(draft.id), [])
  assert.equal(await lessonCount(draft.id), 3)
  const smaller = sampleContent()
  smaller.levels[0].videos.reverse()
  smaller.levels.pop()
  await boss.expect(200, 'PUT', `/admin/courses/${draft.id}/content`, smaller)
  assert.deepEqual(await lessonProblems(draft.id), [])
  assert.equal(await lessonCount(draft.id), 2, 'saving again replaces the old lessons')
})

test('publish checks list what is missing', async () => {
  const empty = await boss.expect(201, 'POST', '/admin/courses', { title: 'Empty draft' })
  const res = await boss.post(`/admin/courses/${empty.id}/publish`)
  assert.equal(res.status, 422)
  assert.equal(res.body.error, 'cannot_publish')
  assert.ok(res.body.details.includes('Add at least one video.'))
  assert.ok(res.body.details.includes('Add at least one final-test question.'))

  // A level without a quiz in a two-level course, a single-choice question
  // with two right options, and a video that can't be embedded.
  const content = sampleContent()
  content.levels[1].questions = []
  content.final_questions[0].options[1].is_correct = true
  content.levels[0].videos[0].youtube_video_id = videoId('no')
  content.levels[0].videos[1].youtube_video_id = videoId('gone')
  await boss.expect(200, 'PUT', `/admin/courses/${empty.id}/content`, content)
  const again = await boss.post(`/admin/courses/${empty.id}/publish`)
  assert.equal(again.status, 422)
  const problems: string[] = again.body.details
  assert.ok(problems.some((p) => p.startsWith('Level 2 (Next steps) needs at least one quiz question')), problems.join('; '))
  assert.ok(problems.some((p) => /must have exactly one correct option/.test(p)), problems.join('; '))
  assert.ok(problems.some((p) => p.startsWith('Video 1 can\'t be embedded')), problems.join('; '))
  assert.ok(problems.some((p) => p.startsWith('Video 2 can\'t be embedded')), problems.join('; '))
  const still = await boss.expect(200, 'GET', `/admin/courses/${empty.id}`)
  assert.equal(still.status, 'draft')
})

test('checking a YouTube link', async () => {
  const id = videoId()
  const ok = await boss.expect(200, 'POST', '/admin/videos/check', { url: `https://youtu.be/${id}` })
  assert.deepEqual(ok, { ok: true, youtubeId: id, title: `Video ${id}` })
  const off = await boss.expect(200, 'POST', '/admin/videos/check', { url: `https://www.youtube.com/watch?v=${videoId('no')}` })
  assert.deepEqual(off, { ok: false, reason: 'not_embeddable' })
  const bad = await boss.expect(200, 'POST', '/admin/videos/check', { url: 'not a link' })
  assert.deepEqual(bad, { ok: false, reason: 'bad_url' })
})

test('publish; a published course is read-only except the pass mark', async () => {
  const course = await publishedCourse(boss, 'Read-only')
  assert.equal(course.status, 'published')
  assert.ok(course.published_at)
  const content = await boss.put(`/admin/courses/${course.id}/content`, sampleContent())
  assert.equal(content.status, 409)
  assert.equal(content.body.error, 'not_draft')
  const details = await boss.put(`/admin/courses/${course.id}`, { title: 'Changed' })
  assert.equal(details.status, 409)
  const publish = await boss.post(`/admin/courses/${course.id}/publish`)
  assert.equal(publish.status, 409)
  const mark = await boss.expect(200, 'PUT', `/admin/courses/${course.id}/pass-mark`, { pass_percentage: 75 })
  assert.equal(mark.pass_percentage, 75)
})

test('the removed V1 routes for videos and questions are gone', async () => {
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: 'Legacy routes' })
  assert.equal((await boss.put(`/admin/courses/${draft.id}/videos`, { videos: [] })).status, 404)
  assert.equal((await boss.put(`/admin/courses/${draft.id}/questions`, { questions: [] })).status, 404)
})

test('assign, tracking, report, stats, CSV and the pass mark', async () => {
  const course = await publishedCourse(boss, 'Results')
  const self = learner('results-self')
  const assigned = email('results-assigned')
  await self.expect(200, 'POST', `/courses/${course.id}/enroll`)

  const result = await boss.expect(200, 'POST', `/admin/courses/${course.id}/assign`, {
    emails: [` ${assigned.toUpperCase()} `, 'someone@gmail.com', 'not an email', self.user, ''],
  })
  assert.equal(result.enrolled, 1)
  assert.equal(result.already_enrolled, 1)
  assert.deepEqual(result.rejected, [
    { input: 'someone@gmail.com', reason: 'domain' },
    { input: 'not an email', reason: 'invalid' },
  ])
  const repeat = await boss.expect(200, 'POST', `/admin/courses/${course.id}/assign`, { emails: [assigned] })
  assert.deepEqual([repeat.enrolled, repeat.already_enrolled], [0, 1])

  // The self-enrolled learner finishes with 2 of 3 (66.67%; the pass mark is 60).
  await setFullName(self.user!, '=HYPERLINK("http://example.com")')
  await finishLevels(self, course)
  const { attempt_id } = await self.expect(200, 'POST', `/courses/${course.id}/attempt`)
  const [f1, f2, f3] = course.questions
  await self.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers: [rightAnswer(f1), rightAnswer(f2), wrongAnswer(f3)] })

  const tracking = await boss.expect(200, 'GET', `/admin/courses/${course.id}/tracking`)
  assert.equal(tracking.enrollments.length, 2)
  const done = tracking.enrollments.find((e: Json) => e.email === self.user)
  const waiting = tracking.enrollments.find((e: Json) => e.email === assigned)
  assert.deepEqual(
    [done.source, done.status, done.score_pct, done.passed, done.videos_completed, done.levels_passed, done.progress_pct],
    ['self', 'completed', 66.67, true, 3, 2, 100],
  )
  assert.deepEqual([waiting.source, waiting.status, waiting.signed_in, waiting.passed], ['admin', 'enrolled', false, null])

  const report = await boss.expect(200, 'GET', `/admin/enrollments/${done.id}/report`)
  assert.equal(report.enrollment.id, done.id)
  assert.equal(report.videos.length, 3)
  assert.ok(report.videos.every((v: Json) => v.completed_at))
  assert.deepEqual(report.levels.map((l: Json) => [l.tries, l.passed]), [[1, true], [1, true]])
  assert.equal(report.attempts.length, 1)
  assert.equal(report.attempts[0].passed, true)
  assert.deepEqual(report.attempts[0].answers.map((a: Json) => a.is_correct), [true, true, false])
  // Numbers, not strings, also once P3 makes these columns decimal (the report casts them).
  assert.deepEqual([report.attempts[0].score_points, report.attempts[0].max_points], [2, 3])
  assert.deepEqual(report.attempts[0].answers.map((a: Json) => a.points_awarded), [1, 1, 0])
  // Decimals (partial credit) come back as numbers too; then the scores are put back.
  const [attempt, third] = [report.attempts[0].id, report.attempts[0].answers[2].question_id]
  await setScore(attempt, third, 0.5, 2.5)
  const decimal = await boss.expect(200, 'GET', `/admin/enrollments/${done.id}/report`)
  assert.deepEqual([decimal.attempts[0].score_points, decimal.attempts[0].answers[2].points_awarded], [2.5, 0.5])
  await setScore(attempt, third, 0, 2)

  let stats = await boss.expect(200, 'GET', `/admin/courses/${course.id}/stats`)
  assert.deepEqual(
    [stats.enrolled, stats.videos_done, stats.completed, stats.passed, stats.pass_rate, stats.average_score],
    [2, 1, 1, 1, 100, 66.67],
  )
  assert.deepEqual(stats.questions.map((q: Json) => q.pct_correct), [100, 100, 0])
  assert.deepEqual(stats.levels.map((l: Json) => [l.passed, l.passed_first_try]), [[1, 1], [1, 1]])

  // Raising the pass mark changes who passed, straight away (pass/fail is never stored).
  await boss.expect(200, 'PUT', `/admin/courses/${course.id}/pass-mark`, { pass_percentage: 70 })
  stats = await boss.expect(200, 'GET', `/admin/courses/${course.id}/stats`)
  assert.equal(stats.passed, 0)
  const after70 = await boss.expect(200, 'GET', `/admin/courses/${course.id}/tracking`)
  assert.equal(after70.enrollments.find((e: Json) => e.email === self.user).passed, false)

  const csv = await boss.get(`/admin/courses/${course.id}/export`)
  assert.equal(csv.status, 200)
  assert.match(csv.headers.get('content-type') ?? '', /^text\/csv/)
  assert.match(csv.headers.get('content-disposition') ?? '', /^attachment; filename="results-.*-results-\d{4}-\d{2}-\d{2}\.csv"$/)
  assert.ok(csv.text.startsWith('﻿Name,Email,Employee code,Source,'), 'starts with a byte-order mark and the header')
  const lines = csv.text.trimEnd().split('\r\n')
  assert.equal(lines.length, 3)
  const selfLine = lines.find((l) => l.includes(self.user!))!
  assert.ok(selfLine.startsWith('"\'=HYPERLINK(""http://example.com"")"'), `formula escaped: ${selfLine}`)
  assert.ok(selfLine.includes(',3 of 3,2 of 2,completed,66.67,No,'), selfLine)
})

test('duplicate copies levels, videos and questions as a new draft', async () => {
  const course = await publishedCourse(boss, 'Duplicate me')
  const copy = await boss.expect(201, 'POST', `/admin/courses/${course.id}/duplicate`)
  assert.notEqual(copy.id, course.id)
  assert.equal(copy.status, 'draft')
  assert.equal(copy.title, `${course.title} (copy)`)
  assert.equal(copy.pass_percentage, course.pass_percentage)
  const shape = (c: Json) => ({
    levels: c.levels.map((l: Json) => ({
      title: l.title,
      videos: l.videos.map((v: Json) => [v.position, v.youtube_video_id]),
      questions: l.questions.map((q: Json) => [q.text, q.options.map((o: Json) => [o.text, o.is_correct])]),
    })),
    final: c.questions.map((q: Json) => [q.text, q.type, q.options.map((o: Json) => [o.text, o.is_correct])]),
  })
  assert.deepEqual(shape(copy), shape(course))
  assert.deepEqual(await lessonProblems(copy.id), [], 'the copy gets a lesson for every copied video')
  assert.equal(await lessonCount(copy.id), 3)
  // The copy is editable; the original is untouched.
  await boss.expect(200, 'PUT', `/admin/courses/${copy.id}/content`, sampleContent())
  assert.equal((await boss.expect(200, 'GET', `/admin/courses/${course.id}`)).status, 'published')
})

test('archive hides a course from new learners; enrolled learners keep it', async () => {
  const course = await publishedCourse(boss, 'Archive me')
  const kept = learner('archive-enrolled')
  const other = learner('archive-other')
  await kept.expect(200, 'POST', `/courses/${course.id}/enroll`)
  const archived = await boss.expect(200, 'POST', `/admin/courses/${course.id}/archive`)
  assert.equal(archived.status, 'archived')
  assert.equal((await boss.post(`/admin/courses/${course.id}/archive`)).status, 409)

  const keptList = await kept.expect(200, 'GET', '/courses')
  assert.ok(keptList.courses.some((c: Json) => c.id === course.id))
  await kept.expect(200, 'GET', `/courses/${course.id}`)
  const otherList = await other.expect(200, 'GET', '/courses')
  assert.ok(!otherList.courses.some((c: Json) => c.id === course.id))
  assert.equal((await other.get(`/courses/${course.id}`)).status, 404)
  assert.equal((await other.post(`/courses/${course.id}/enroll`)).status, 404)
  const assign = await boss.post(`/admin/courses/${course.id}/assign`, { emails: [other.user] })
  assert.equal(assign.status, 409)
})

test('course list for admins', async () => {
  const course = await publishedCourse(boss, 'Listed')
  const { courses } = await boss.expect(200, 'GET', '/admin/courses')
  const row = courses.find((c: Json) => c.id === course.id)
  assert.deepEqual([row.status, row.video_count, row.question_count, row.enrolled], ['published', 3, 6, 0])
})

test('roles: make a learner an admin and back; never your own', async () => {
  const person = learner('role-change')
  await person.expect(200, 'GET', '/me')
  const { users } = await boss.expect(200, 'GET', `/admin/users?q=${encodeURIComponent(person.user!)}`)
  assert.equal(users.length, 1)
  const id = users[0].id
  assert.equal((await person.get('/admin/courses')).status, 403)

  assert.equal((await boss.expect(200, 'PUT', `/admin/users/${id}/role`, { role: 'admin' })).role, 'admin')
  assert.equal((await person.get('/admin/courses')).status, 200)
  await boss.expect(200, 'PUT', `/admin/users/${id}/role`, { role: 'learner' })
  assert.equal((await person.get('/admin/courses')).status, 403)

  const bossId = (await boss.expect(200, 'GET', '/me')).id
  const own = await boss.put(`/admin/users/${bossId}/role`, { role: 'learner' })
  assert.equal(own.status, 409)
  assert.equal(own.body.error, 'own_role')
  assert.equal((await boss.put(`/admin/users/${id}/role`, { role: 'owner' })).status, 400)
})
