// Security rules (AGENTS.md hard rules 6, 7, 8 and 14; architecture.md 4, 7, 9.4).
// Every learner response in every smoke test is also scanned for the answer
// key and pass/fail by the client in helpers.ts.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  admin, Client, finishLevels, learner, learnerLeaks, publishedCourse, rightAnswer, startApi, stopApi, watchVideo,
  type Json,
} from './helpers.js'

let boss: Client
let course: Json
let owner: Client // enrolled, with an open final-test attempt
let ownerAttempt: string

before(async () => {
  await startApi()
  boss = await admin('security-admin')
  course = await publishedCourse(boss, 'Security')
  owner = learner('security-owner')
  await owner.expect(200, 'POST', `/courses/${course.id}/enroll`)
  await finishLevels(owner, course)
  ownerAttempt = (await owner.expect(200, 'POST', `/courses/${course.id}/attempt`)).attempt_id
})
after(stopApi)

test('the leak check itself catches answer-key fields', () => {
  assert.deepEqual(learnerLeaks({ questions: [{ options: [{ id: 'x', is_correct: true }] }] }), ['questions.0.options.0.is_correct'])
  assert.deepEqual(learnerLeaks({ assessment: { passed: true } }), ['assessment.passed'])
  assert.deepEqual(learnerLeaks({ levels: [{ passed: true, quiz: { passed: false } }] }), [])
  // match_text (the correct match) only inside the learner's own saved answer.
  assert.deepEqual(learnerLeaks({ questions: [{ options: [{ id: 'x', match_text: 'y' }] }] }), ['questions.0.options.0.match_text'])
  assert.deepEqual(learnerLeaks({ answers: [{ response: { pairs: [{ option_id: 'x', match_text: 'y' }] } }] }), [])
})

test('health needs no sign-in and says test sign-in is on', async () => {
  const health = await new Client(null).expect(200, 'GET', '/health')
  assert.deepEqual(health, { ok: true, db: true, testSignin: true })
})

test('signed-out requests are refused', async () => {
  const anon = new Client(null)
  for (const path of ['/me', '/courses', `/courses/${course.id}`, `/attempts/${ownerAttempt}`, '/admin/courses']) {
    const res = await anon.get(path)
    assert.equal(res.status, 401, path)
    assert.equal(res.body.error, 'not_signed_in')
  }
  // The V2 learner routes that change things (POST) are refused too.
  const level = course.levels[0].id
  for (const path of [`/lessons/${level}/open`, `/lessons/${level}/done`, `/levels/${level}/quiz/check`]) {
    const res = await anon.post(path, {})
    assert.equal(res.status, 401, path)
  }
  // Test sign-in only accepts the company domain.
  assert.equal((await new Client('someone@gmail.com').get('/me')).status, 401)
  assert.equal((await new Client('not an email').get('/me')).status, 401)
})

test('admin routes are refused to learners', async () => {
  const user = learner('security-not-admin')
  const id = course.id
  const calls: [string, string, unknown?][] = [
    ['GET', '/admin/courses'],
    ['POST', '/admin/courses', { title: 'Nope' }],
    ['GET', `/admin/courses/${id}`],
    ['PUT', `/admin/courses/${id}`, { title: 'Nope' }],
    ['PUT', `/admin/courses/${id}/content`, { levels: [], final_questions: [] }],
    ['PUT', `/admin/courses/${id}/content`, { modules: [], final_questions: [] }],
    ['GET', `/admin/courses/${id}/preview`],
    ['PUT', `/admin/courses/${id}/pass-mark`, { pass_percentage: 1 }],
    ['POST', `/admin/courses/${id}/publish`],
    ['GET', `/admin/courses/${id}/publish-check`],
    ['POST', `/admin/courses/${id}/duplicate`],
    ['POST', `/admin/courses/${id}/archive`],
    ['POST', `/admin/courses/${id}/assign`, { emails: [user.user] }],
    ['GET', `/admin/courses/${id}/tracking`],
    ['GET', `/admin/courses/${id}/stats`],
    ['GET', `/admin/courses/${id}/export`],
    ['POST', `/admin/courses/${id}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 100 }],
    ['GET', `/admin/courses/${id}/files/documents/00000000-0000-4000-8000-000000000000.pdf`],
    ['GET', `/admin/courses/${id}/cover`],
    ['GET', `/admin/enrollments/${id}/report`],
    ['POST', '/admin/videos/check', { url: 'https://youtu.be/abcdefghijk' }],
    ['GET', '/admin/users'],
    ['PUT', `/admin/users/${id}/role`, { role: 'admin' }],
  ]
  for (const [method, path, body] of calls) {
    const res = await user.request(method, path, body)
    assert.equal(res.status, 403, `${method} ${path}`)
    assert.equal(res.body.error, 'forbidden')
  }
  // Nothing changed.
  const after = await boss.expect(200, 'GET', `/admin/courses/${id}`)
  assert.deepEqual([after.status, after.pass_percentage], ['published', 60])
})

test('a state-changing request without our Origin is refused', async () => {
  const body = { segments: [0], position: 0 }
  const path = `/videos/${course.levels[0].videos[0].id}/progress`
  for (const origin of [null, 'https://evil.example.com', 'http://localhost:5173']) {
    const res = await owner.post(path, body, { origin })
    assert.equal(res.status, 403, `origin ${origin}`)
    assert.equal(res.body.error, 'bad_origin')
    const adminRes = await boss.post('/admin/courses', { title: 'Cross-site' }, { origin })
    assert.equal(adminRes.status, 403, `admin, origin ${origin}`)
  }
  // GETs don't need it.
  assert.equal((await owner.get('/me', { origin: null })).status, 200)
})

test('another learner cannot see or change my attempt', async () => {
  const other = learner('security-other')
  await other.expect(200, 'POST', `/courses/${course.id}/enroll`)
  const [q] = course.questions
  assert.equal((await other.get(`/attempts/${ownerAttempt}`)).status, 404)
  assert.equal((await other.put(`/attempts/${ownerAttempt}/answers`, rightAnswer(q))).status, 404)
  assert.equal((await other.post(`/attempts/${ownerAttempt}/submit`, { answers: [rightAnswer(q)] })).status, 404)
  // The owner's attempt is untouched.
  const mine = await owner.expect(200, 'GET', `/attempts/${ownerAttempt}`)
  assert.equal(mine.status, 'in_progress')
  assert.deepEqual(mine.answers, [])
})

test('a learner who is not enrolled gets nothing from the course\'s parts', async () => {
  const stranger = learner('security-stranger')
  const level = course.levels[0]
  assert.equal((await stranger.post(`/videos/${level.videos[0].id}/progress`, { segments: [0], position: 0 })).status, 404)
  assert.equal((await stranger.post(`/videos/${level.videos[0].id}/error`, { code: 150 })).status, 404)
  assert.equal((await stranger.get(`/levels/${level.id}/quiz`)).status, 404)
  assert.equal((await stranger.post(`/levels/${level.id}/quiz`, { answers: [] })).status, 404)
  assert.equal((await stranger.post(`/courses/${course.id}/attempt`)).status, 404)
})

test('drafts are invisible to learners', async () => {
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: 'Secret draft' })
  const user = learner('security-draft')
  assert.equal((await user.get(`/courses/${draft.id}`)).status, 404)
  assert.equal((await user.post(`/courses/${draft.id}/enroll`)).status, 404)
  const { courses } = await user.expect(200, 'GET', '/courses')
  assert.ok(!courses.some((c: Json) => c.id === draft.id))
})

test('learners never get the answer key, the pass mark or the final test\'s pass/fail', async () => {
  // Every response below is also scanned by the client; these check the exact shapes.
  const page = await owner.expect(200, 'GET', `/courses/${course.id}`)
  assert.deepEqual(Object.keys(page.assessment).sort(), ['attempt_id', 'question_count', 'score_pct', 'state'])
  const attempt = await owner.expect(200, 'GET', `/attempts/${ownerAttempt}`)
  for (const q of attempt.questions) {
    for (const o of q.options) assert.deepEqual(Object.keys(o).sort(), ['id', 'text'])
  }
  const quiz = await owner.expect(200, 'GET', `/levels/${course.levels[0].id}/quiz`)
  for (const q of quiz.questions) {
    for (const o of q.options) assert.deepEqual(Object.keys(o).sort(), ['id', 'text'])
  }
  const submitted = await owner.expect(200, 'POST', `/attempts/${ownerAttempt}/submit`, { answers: course.questions.map(rightAnswer) })
  assert.deepEqual(submitted, { score_pct: 100, points_earned: 150 })
})

test('video progress is kept per learner', async () => {
  // The owner finished every video; another enrolled learner starts at zero.
  const other = learner('security-progress')
  await other.expect(200, 'POST', `/courses/${course.id}/enroll`)
  const p = await watchVideo(other, course.levels[0].videos[0].id)
  assert.equal(p.watched_segments, 4)
  const page = await other.expect(200, 'GET', `/courses/${course.id}`)
  assert.deepEqual(page.videos.map((v: Json) => v.completed), [true, false, false])
})

test('malformed ids and bodies are refused cleanly', async () => {
  assert.equal((await owner.get('/courses/not-a-uuid')).status, 404)
  const res = await owner.post(`/videos/${course.levels[0].videos[0].id}/progress`, { segments: 'all', position: -1 })
  assert.equal(res.status, 400)
  assert.equal(res.body.error, 'validation')
})
