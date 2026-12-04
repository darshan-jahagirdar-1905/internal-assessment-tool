// Learner flow, V2 API (v2_execution_plan.md P5; architecture.md 7.2, 9.4,
// 9.8–9.11): items of every kind, module quizzes checked one question at a
// time for every question type, points and ranks, and the final test with
// the new types and partial credit. Every learner response is also scanned
// for answer-key fields by the client (helpers.ts, learnerLeaks).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import {
  addLesson, addQuestion, admin, finishLevels, learner, ledgerTotal, lessonsOf, publishedCourse, rightAnswer, setDueAt, startApi,
  stopApi, watchVideo, wrongAnswer, type Client, type Json, type V2Question,
} from './helpers.js'
import { storage } from './storage-stub.js'

let course: Json // the admin view of the V1-built part, with the answer key
let me: Client
const id = {
  reading: '', link: '', document: '', slides: '',
  videos: [] as string[], // lesson ids of the three videos
}
let docPath = ''
let slidesPath = ''
// Module 1's quiz: the two V1 questions plus one of each new type.
let tf: V2Question, match: V2Question, order: V2Question, blank: V2Question
// The final test's new questions.
let fMatch: V2Question, fOrder: V2Question, fBlank: V2Question, fTf: V2Question, fScenario: V2Question

const ACCEPTED = 'Active Listening'
const F_ACCEPTED = 'agenda'

before(async () => {
  await startApi()
  course = await publishedCourse(await admin('v2-learner-admin'), 'V2 learner')
  const [l1, l2] = course.levels.map((l: Json) => l.id)

  docPath = `${course.id}/${randomUUID()}.pdf`
  slidesPath = `${course.id}/${randomUUID()}.pdf`
  const pdf = { type: 'application/pdf', body: new TextEncoder().encode('%PDF-1.4 test') }
  storage.objects.set(`documents/${docPath}`, pdf)
  storage.objects.set(`slides/${slidesPath}`, pdf)

  // Module 1: video, video, reading, link, document. Module 2: video, slides.
  id.reading = await addLesson(course.id, l1, { kind: 'reading', title: 'Read me', body: 'Plain text.\nSee https://example.com' })
  id.link = await addLesson(course.id, l1, { kind: 'link', title: 'A page', url: 'https://example.com/page' })
  id.document = await addLesson(course.id, l1, { kind: 'document', title: 'A document', file_path: docPath })
  id.slides = await addLesson(course.id, l2, { kind: 'slides', title: 'Some slides', file_path: slidesPath })
  id.videos = (await lessonsOf(course.id)).filter((l) => l.kind === 'video').map((l) => l.id)

  tf = await addQuestion(course.id, l1, 'true_false', 'Listening is a skill.', [{ text: 'True', is_correct: true }, { text: 'False' }])
  match = await addQuestion(course.id, l1, 'matching', 'Match the channel to its use.', [
    { text: 'Email', match_text: 'Formal record' }, { text: 'Chat', match_text: 'Quick question' }, { text: 'Call', match_text: 'Hard conversation' },
  ])
  order = await addQuestion(course.id, l1, 'ordering', 'Order a meeting.', [
    { text: 'Agenda' }, { text: 'Discuss' }, { text: 'Decide' }, { text: 'Follow up' },
  ])
  blank = await addQuestion(course.id, l1, 'fill_blank', 'Paying full attention is ___.', [
    { text: ACCEPTED, is_correct: true }, { text: 'listening actively', is_correct: true },
  ])

  fMatch = await addQuestion(course.id, null, 'matching', 'Final: match.', [
    { text: 'A', match_text: 'one' }, { text: 'B', match_text: 'two' }, { text: 'C', match_text: 'three' },
  ])
  fOrder = await addQuestion(course.id, null, 'ordering', 'Final: order.', [
    { text: 'First' }, { text: 'Second' }, { text: 'Third' }, { text: 'Fourth' },
  ])
  fBlank = await addQuestion(course.id, null, 'fill_blank', 'Send the ___ before the meeting.', [{ text: F_ACCEPTED, is_correct: true }])
  fTf = await addQuestion(course.id, null, 'true_false', 'Final: true?', [{ text: 'True' }, { text: 'False', is_correct: true }])
  fScenario = await addQuestion(course.id, null, 'scenario', 'A colleague interrupts. What do you do?', [
    { text: 'Interrupt back' }, { text: 'Let them finish, then respond', is_correct: true }, { text: 'Leave' },
  ])

  me = learner('v2-learner')
})
after(stopApi)

const levelId = (i: number) => course.levels[i].id
const optionId = (q: V2Question, text: string) => q.options.find((o) => o.text === text)!.id
const check = (level: number, question_id: string, response: Json) =>
  me.request('POST', `/levels/${levelId(level)}/quiz/check`, { question_id, response })

// Points in this course (point_values): videos 10, other items 5, module-quiz
// questions 10 at the first check, modules 20, final test 100, course 50.
const MODULE_1_AVAILABLE = 10 + 10 + 5 + 5 + 5 + 6 * 10 + 20 // 115
const COURSE_AVAILABLE = 3 * 10 + 4 * 5 + 7 * 10 + 2 * 20 + 100 + 50 // 310

test('me: no points yet, rank Starter, next rank Learner at 100', async () => {
  const body = await me.expect(200, 'GET', '/me')
  assert.deepEqual(body.points, {
    total: 0, last_7_days: 0, rank: { name: 'Starter', min: 0 }, next_rank: { name: 'Learner', min: 100 },
  })
})

test('course list: items, modules and points available; after enrolling, the next item', async () => {
  let row = (await me.expect(200, 'GET', '/courses')).courses.find((c: Json) => c.id === course.id)
  assert.equal(row.item_count, 7)
  assert.equal(row.level_count, 2)
  assert.equal(row.points_available, COURSE_AVAILABLE)
  assert.equal(row.has_cover, false)
  assert.equal(row.enrollment, null)

  await me.expect(200, 'POST', `/courses/${course.id}/enroll`)
  row = (await me.expect(200, 'GET', '/courses')).courses.find((c: Json) => c.id === course.id)
  assert.equal(row.enrollment.items_done, 0)
  assert.equal(row.enrollment.levels_cleared, 0)
  assert.equal(row.enrollment.levels_first_time, 0)
  assert.equal(row.enrollment.points_earned, 0)
  assert.equal(row.enrollment.next_item.id, id.videos[0])
  assert.equal(row.enrollment.next_item.kind, 'video')
  assert.equal(row.enrollment.next_item.video_id, course.levels[0].videos[0].id)
})

test('course page: modules with their items in order, locks, points and quiz state', async () => {
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.deepEqual(page.points, { earned: 0, available: COURSE_AVAILABLE })
  const [m1, m2] = page.levels
  assert.deepEqual(m1.items.map((i: Json) => i.kind), ['video', 'video', 'reading', 'link', 'document'])
  assert.deepEqual(m1.items.map((i: Json) => i.unlocked), [true, false, false, false, false])
  assert.deepEqual(m1.items.map((i: Json) => i.points), [10, 10, 5, 5, 5])
  assert.equal(m1.items[0].video.youtube_video_id, course.levels[0].videos[0].youtube_video_id)
  assert.equal(m1.items[0].duration_seconds, 20)
  assert.equal(m1.items[2].video, null)
  assert.deepEqual(m1.points, { earned: 0, available: MODULE_1_AVAILABLE })
  assert.deepEqual(m1.quiz, { question_count: 6, solved_count: 0, unlocked: false, passed: false, cleared: false, tries: 0 })
  assert.equal(m2.unlocked, false)
  assert.deepEqual(m2.items.map((i: Json) => i.kind), ['video', 'slides'])
  assert.equal(page.assessment.state, 'locked')
  // The V1 fields are still there.
  assert.deepEqual(page.videos.map((v: Json) => v.locked), [false, true, true])
})

test('items: a video is not opened here, and locked items refuse', async () => {
  const video = await me.post(`/lessons/${id.videos[0]}/open`)
  assert.equal(video.status, 409)
  assert.equal(video.body.error, 'lesson_is_video')
  const videoDone = await me.post(`/lessons/${id.videos[0]}/done`)
  assert.equal(videoDone.body.error, 'lesson_is_video')
  for (const path of [`/lessons/${id.reading}/open`, `/lessons/${id.reading}/done`, `/lessons/${id.slides}/open`]) {
    const res = await me.post(path)
    assert.equal(res.status, 409, path)
    assert.equal(res.body.error, 'lesson_locked', path)
  }
  // The module quiz stays locked while items aren't done.
  const quiz = await me.get(`/levels/${levelId(0)}/quiz`)
  assert.equal(quiz.status, 409)
  assert.equal(quiz.body.error, 'items_not_done')
})

test('videos: the report that completes one says it earned 10 points', async () => {
  const p = await watchVideo(me, course.levels[0].videos[0].id)
  assert.equal(p.points_earned, 10)
  const again = await me.expect(200, 'POST', `/videos/${course.levels[0].videos[0].id}/progress`, { segments: [0], position: 1 })
  assert.equal(again.points_earned, 0, 'a video pays once')
  await watchVideo(me, course.levels[0].videos[1].id)
})

test('items: open, then Mark as done; idempotent; 5 points each', async () => {
  const early = await me.post(`/lessons/${id.reading}/done`)
  assert.equal(early.status, 409)
  assert.equal(early.body.error, 'not_opened')

  const reading = await me.expect(200, 'POST', `/lessons/${id.reading}/open`)
  assert.deepEqual(reading, { kind: 'reading', body: 'Plain text.\nSee https://example.com', done: false, read_only: false })
  assert.deepEqual(await me.expect(200, 'POST', `/lessons/${id.reading}/done`), { done: true, points_earned: 5 })
  assert.deepEqual(await me.expect(200, 'POST', `/lessons/${id.reading}/done`), { done: true, points_earned: 0 })
  assert.equal((await me.expect(200, 'POST', `/lessons/${id.reading}/open`)).done, true)

  const link = await me.expect(200, 'POST', `/lessons/${id.link}/open`)
  assert.deepEqual(link, { kind: 'link', url: 'https://example.com/page', done: false, read_only: false })
  await me.expect(200, 'POST', `/lessons/${id.link}/done`)

  // A PDF: a short-lived signed URL for that one file, which works.
  const doc = await me.expect(200, 'POST', `/lessons/${id.document}/open`)
  assert.equal(doc.kind, 'document')
  assert.ok(doc.url.includes(`/object/sign/documents/${docPath}?token=`), doc.url)
  const file = await fetch(doc.url)
  assert.equal(file.status, 200)
  assert.equal(file.headers.get('content-type'), 'application/pdf')
  const signCall = [...storage.calls].reverse().find((c) => c.path.endsWith(docPath))
  assert.deepEqual(signCall?.body, { expiresIn: 600 })
  await me.expect(200, 'POST', `/lessons/${id.document}/done`)

  const row = (await me.expect(200, 'GET', '/courses')).courses.find((c: Json) => c.id === course.id)
  assert.equal(row.enrollment.items_done, 5)
  assert.equal(row.enrollment.points_earned, 10 + 10 + 5 + 5 + 5)
  assert.equal(row.enrollment.next_item, null, 'module 2 is locked until the quiz is cleared')
})

test('items: another learner gets 404; not enrolled gets 404', async () => {
  const stranger = learner('v2-stranger')
  for (const path of [`/lessons/${id.reading}/open`, `/lessons/${id.reading}/done`]) {
    assert.equal((await stranger.post(path)).status, 404, path)
  }
  assert.equal((await stranger.post(`/levels/${levelId(0)}/quiz/check`, { question_id: tf.id, response: { selected_option_ids: [] } })).status, 404)
  assert.equal((await me.post(`/lessons/${randomUUID()}/open`)).status, 404)
})

test('module quiz: my own fixed order, no answer key in any form, solved state', async () => {
  const first = await me.expect(200, 'GET', `/levels/${levelId(0)}/quiz`)
  const second = await me.expect(200, 'GET', `/levels/${levelId(0)}/quiz`)
  assert.equal(first.questions.length, 6)
  assert.deepEqual(first.questions.map((q: Json) => q.id), second.questions.map((q: Json) => q.id), 'question order is fixed per learner')
  assert.ok(first.questions.every((q: Json) => q.solved === false))
  assert.equal(first.cleared, false)
  assert.equal(first.practice, false)
  assert.equal(first.next_level.id, levelId(1))

  const byId = new Map(first.questions.map((q: Json) => [q.id, q]))
  const b = byId.get(blank.id) as Json
  assert.equal(b.type, 'fill_blank')
  assert.deepEqual(b.options, [], 'fill the blank: only the sentence')
  const m = byId.get(match.id) as Json
  assert.deepEqual(m.options.map((o: Json) => o.text).sort(), ['Call', 'Chat', 'Email'])
  assert.deepEqual([...m.choices].sort(), ['Formal record', 'Hard conversation', 'Quick question'])
  for (const q of first.questions) {
    for (const o of q.options) assert.deepEqual(Object.keys(o).sort(), ['id', 'text'])
  }
  // The accepted blanks never appear anywhere in the response.
  const text = JSON.stringify(first)
  assert.ok(!text.includes(ACCEPTED) && !text.includes('listening actively'))
  // Steps are reshuffled every time and never come in the correct order
  // (1 in 24 for four steps if that weren't enforced).
  const correct = order.options.map((o) => o.id).join()
  const orders = new Set<string>()
  for (let i = 0; i < 40; i += 1) {
    const quiz = await me.expect(200, 'GET', `/levels/${levelId(0)}/quiz`)
    const got = quiz.questions.find((q: Json) => q.id === order.id).options.map((o: Json) => o.id).join()
    assert.notEqual(got, correct, 'steps never come in the correct order')
    orders.add(got)
  }
  assert.ok(orders.size > 1, 'steps are reshuffled')
})

// With two steps a plain shuffle shows the correct order half the time, so 30
// fetches each of a module quiz and of the final test catch any slip.
test('order the steps: never in the correct order, even with two steps', async () => {
  const other = await publishedCourse(await admin('v2-order-admin'), 'V2 order')
  const learnerB = learner('v2-order-learner')
  await learnerB.expect(200, 'POST', `/courses/${other.id}/enroll`)
  // Passed with V1 tries first, so the two-step questions don't block the path.
  await finishLevels(learnerB, other)
  const twoSteps = [{ text: 'First' }, { text: 'Second' }]
  const inQuiz = await addQuestion(other.id, other.levels[0].id, 'ordering', 'Two steps.', twoSteps)
  const inTest = await addQuestion(other.id, null, 'ordering', 'Final: two steps.', twoSteps)

  const { attempt_id } = await learnerB.expect(200, 'POST', `/courses/${other.id}/attempt`)
  for (const [q, path] of [[inQuiz, `/levels/${other.levels[0].id}/quiz`], [inTest, `/attempts/${attempt_id}`]] as const) {
    const correct = q.options.map((o) => o.id).join()
    for (let i = 0; i < 30; i += 1) {
      const body = await learnerB.expect(200, 'GET', path)
      const got = body.questions.find((x: Json) => x.id === q.id).options.map((o: Json) => o.id).join()
      assert.notEqual(got, correct, `${path}: steps never come in the correct order`)
    }
  }
})

test('module quiz: refused checks', async () => {
  const expect = async (res: Promise<Json>, status: number, error: string) => {
    const r = await res
    assert.equal(r.status, status, JSON.stringify(r.body))
    assert.equal(r.body.error, error)
  }
  // An option of another question, a step missing, a pair to a text that isn't one of the choices.
  await expect(check(0, tf.id, { selected_option_ids: [optionId(match, 'Email')] }), 422, 'option_not_in_question')
  await expect(check(0, order.id, { order: order.options.slice(0, 3).map((o) => o.id) }), 422, 'bad_response')
  await expect(check(0, match.id, { pairs: [{ option_id: optionId(match, 'Email'), match_text: 'Nope' }] }), 422, 'bad_response')
  await expect(check(0, blank.id, { text: '   ' }), 422, 'bad_response')
  await expect(check(0, tf.id, { selected_option_ids: tf.options.map((o) => o.id) }), 422, 'bad_response')
  // A question of module 2, or of the final test, isn't in this quiz.
  await expect(check(0, course.levels[1].questions[0].id, { selected_option_ids: [] }), 422, 'question_not_in_quiz')
  await expect(check(0, fTf.id, { selected_option_ids: [] }), 422, 'question_not_in_quiz')
  // Module 2's quiz is locked.
  const q2 = course.levels[1].questions[0]
  const locked = await me.request('POST', `/levels/${levelId(1)}/quiz/check`, { question_id: q2.id, response: { selected_option_ids: rightAnswer(q2).selected_option_ids } })
  assert.equal(locked.status, 409)
  assert.equal(locked.body.error, 'level_locked')
  // Unknown fields are refused by the API's own check.
  await expect(check(0, tf.id, { selected_option_ids: [], is_correct: true }), 400, 'validation')
})

test('module quiz: one question at a time, parts of my own answer only, points', async () => {
  const [single, multiple] = course.levels[0].questions
  // Single choice: wrong, then right (5 points: not at the first check).
  let r = await check(0, single.id, { selected_option_ids: wrongAnswer(single).selected_option_ids })
  assert.deepEqual(r.body, { correct: false, parts: null, points_earned: 0, module_cleared: false, practice: false })
  r = await check(0, single.id, { selected_option_ids: rightAnswer(single).selected_option_ids })
  assert.deepEqual(r.body, { correct: true, parts: null, points_earned: 5, module_cleared: false, practice: false })

  // Multiple choice: one right and one wrong option selected, one missed.
  const right = multiple.options.filter((o: Json) => o.is_correct)
  const wrong = multiple.options.find((o: Json) => !o.is_correct)
  r = await check(0, multiple.id, { selected_option_ids: [right[0].id, wrong.id] })
  assert.equal(r.body.correct, false)
  assert.deepEqual(r.body.parts, { selected: { [right[0].id]: true, [wrong.id]: false }, missed: true })
  r = await check(0, multiple.id, { selected_option_ids: right.map((o: Json) => o.id) })
  assert.equal(r.body.points_earned, 5)

  // True/false right at the first check: 10.
  r = await check(0, tf.id, { selected_option_ids: [optionId(tf, 'True')] })
  assert.deepEqual(r.body, { correct: true, parts: null, points_earned: 10, module_cleared: false, practice: false })

  // Match pairs: Email right, Chat and Call swapped. Each of my pairs is marked.
  const [email, chat, call] = match.options
  r = await check(0, match.id, { pairs: [
    { option_id: email.id, match_text: email.match_text }, { option_id: chat.id, match_text: call.match_text },
    { option_id: call.id, match_text: chat.match_text },
  ] })
  assert.equal(r.body.correct, false)
  assert.deepEqual(r.body.parts, { [email.id]: true, [chat.id]: false, [call.id]: false })
  r = await check(0, match.id, { pairs: match.options.map((o) => ({ option_id: o.id, match_text: o.match_text })) })
  assert.equal(r.body.points_earned, 5)

  // Order the steps: the first two swapped. Each position is marked.
  const [s1, s2, s3, s4] = order.options.map((o) => o.id)
  r = await check(0, order.id, { order: [s2, s1, s3, s4] })
  assert.equal(r.body.correct, false)
  assert.deepEqual(r.body.parts, [false, false, true, true])
  r = await check(0, order.id, { order: [s1, s2, s3, s4] })
  assert.equal(r.body.points_earned, 5)

  // Fill the blank: case and spaces don't matter. The last question clears
  // the module: 10 + the 20 bonus.
  r = await check(0, blank.id, { text: '  active   LISTENING ' })
  assert.deepEqual(r.body, { correct: true, parts: null, points_earned: 30, module_cleared: true, practice: false })

  // Practice: checked the same way, nothing stored or earned.
  r = await check(0, tf.id, { selected_option_ids: [optionId(tf, 'False')] })
  assert.deepEqual(r.body, { correct: false, parts: null, points_earned: 0, module_cleared: true, practice: true })
  const quiz = await me.expect(200, 'GET', `/levels/${levelId(0)}/quiz`)
  assert.ok(quiz.questions.every((q: Json) => q.solved))
  assert.equal(quiz.cleared, true)
  assert.equal(quiz.passed, true)
  assert.equal(quiz.practice, true)
})

test('after module 1: cleared, points add up, module 2 open', async () => {
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  const [m1, m2] = page.levels
  assert.equal(m1.cleared, true)
  assert.equal(m1.passed, true)
  assert.equal(m1.quiz.solved_count, 6)
  const earned = 35 /* items */ + 5 + 5 + 10 + 5 + 5 + 10 /* questions */ + 20 /* module */
  assert.equal(m1.points.earned, earned)
  assert.equal(page.points.earned, earned)
  assert.equal(m2.unlocked, true)
  assert.deepEqual(m2.items.map((i: Json) => i.unlocked), [true, false])
  const meNow = await me.expect(200, 'GET', '/me')
  assert.equal(meNow.points.total, earned)
  assert.equal(meNow.points.last_7_days, earned)
  assert.equal(meNow.points.total, await ledgerTotal(me.user!))
  assert.deepEqual(meNow.points.rank, { name: 'Starter', min: 0 }, '95 points: not yet Learner')
  assert.deepEqual(meNow.points.next_rank, { name: 'Learner', min: 100 })
})

test('module 2: video, slides, quiz; then the final test is available', async () => {
  await watchVideo(me, course.levels[1].videos[0].id)
  const slides = await me.expect(200, 'POST', `/lessons/${id.slides}/open`)
  assert.ok(slides.url.includes(`/object/sign/slides/${slidesPath}?token=`))
  await me.expect(200, 'POST', `/lessons/${id.slides}/done`)
  const q = course.levels[1].questions[0]
  const r = await check(1, q.id, { selected_option_ids: rightAnswer(q).selected_option_ids })
  assert.deepEqual(r.body, { correct: true, parts: null, points_earned: 30, module_cleared: true, practice: false })
  const page = await me.expect(200, 'GET', `/courses/${course.id}`)
  assert.equal(page.assessment.state, 'available')
  // Module 1 had wrong checks; module 2's one question was right first time.
  const row = (await me.expect(200, 'GET', '/courses')).courses.find((c: Json) => c.id === course.id)
  assert.equal(row.enrollment.levels_cleared, 2)
  assert.equal(row.enrollment.levels_first_time, 1)
})

test('final test: new types without the key, autosave with response, partial credit, points', async () => {
  const { attempt_id } = await me.expect(200, 'POST', `/courses/${course.id}/attempt`)
  const attempt = await me.expect(200, 'GET', `/attempts/${attempt_id}`)
  assert.equal(attempt.questions.length, 8)
  const byId = new Map(attempt.questions.map((q: Json) => [q.id, q]))
  assert.deepEqual((byId.get(fBlank.id) as Json).options, [])
  assert.deepEqual([...(byId.get(fMatch.id) as Json).choices].sort(), ['one', 'three', 'two'])
  assert.ok(!JSON.stringify(attempt).includes(F_ACCEPTED))

  const put = (body: Json) => me.request('PUT', `/attempts/${attempt_id}/answers`, body)
  // Refused: the wrong field for the type, a bad shape, two options on true/false.
  assert.equal((await put({ question_id: fMatch.id, selected_option_ids: [fMatch.options[0].id] })).body.error, 'bad_response')
  assert.equal((await put({ question_id: fTf.id, response: { text: 'x' } })).body.error, 'bad_response')
  assert.equal((await put({ question_id: fOrder.id, response: { order: [fOrder.options[0].id] } })).body.error, 'bad_response')
  assert.equal((await put({ question_id: fOrder.id, response: { order: fMatch.options.map((o) => o.id) } })).body.error, 'option_not_in_question')
  const two = await put({ question_id: fTf.id, selected_option_ids: fTf.options.map((o) => o.id) })
  assert.equal(two.status, 422)
  assert.equal(two.body.error, 'single_choice')

  // Save a match answer and read it back.
  const [a, b, c] = fMatch.options
  const pairs = [
    { option_id: a.id, match_text: a.match_text }, { option_id: b.id, match_text: c.match_text },
    { option_id: c.id, match_text: b.match_text },
  ]
  await me.expect(200, 'PUT', `/attempts/${attempt_id}/answers`, { question_id: fMatch.id, response: { pairs } })
  await me.expect(200, 'PUT', `/attempts/${attempt_id}/answers`, { question_id: fBlank.id, response: { text: '' } })
  const saved = await me.expect(200, 'GET', `/attempts/${attempt_id}`)
  const savedMatch = saved.answers.find((x: Json) => x.question_id === fMatch.id)
  assert.deepEqual(savedMatch, { question_id: fMatch.id, selected_option_ids: [], response: { pairs } })

  // Every choice right (5), match 1 of 3, order 2 of 4, blank right:
  // 5 + 0.33 + 0.5 + 1 = 6.83 of 8 = 85.38%. Points: 85 + 50.
  const [o1, o2, o3, o4] = fOrder.options.map((o) => o.id)
  const answers = [
    ...course.questions.map(rightAnswer),
    { question_id: fTf.id, selected_option_ids: [optionId(fTf, 'False')] },
    { question_id: fScenario.id, selected_option_ids: [optionId(fScenario, 'Let them finish, then respond')] },
    { question_id: fMatch.id, response: { pairs } },
    { question_id: fOrder.id, response: { order: [o2, o1, o3, o4] } },
    { question_id: fBlank.id, response: { text: ' Agenda ' } },
  ]
  const result = await me.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers })
  assert.deepEqual(result, { score_pct: 85.38, points_earned: 135 })
  assert.deepEqual(await me.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers: [] }), result)

  const row = (await me.expect(200, 'GET', '/courses')).courses.find((x: Json) => x.id === course.id)
  // Module 1: 95; module 2: video 10, slides 5, question 10, bonus 20; final test 135.
  assert.equal(row.enrollment.points_earned, 95 + 45 + 135)
  const { points } = await me.expect(200, 'GET', '/me')
  assert.equal(points.total, 275)
  assert.deepEqual(points.rank, { name: 'Learner', min: 100 })
  assert.deepEqual(points.next_rank, { name: 'Contributor', min: 300 })
})

test('after the due date: items still open to view, nothing is recorded, Mark as done refused', async () => {
  const late = learner('v2-late')
  await late.expect(200, 'POST', `/courses/${course.id}/enroll`)
  await watchVideo(late, course.levels[0].videos[0].id)
  await watchVideo(late, course.levels[0].videos[1].id)
  await setDueAt(course.id, new Date(Date.now() - 60_000))
  try {
    const reading = await late.expect(200, 'POST', `/lessons/${id.reading}/open`)
    assert.equal(reading.read_only, true)
    assert.equal(reading.body, 'Plain text.\nSee https://example.com')
    const done = await late.post(`/lessons/${id.reading}/done`)
    assert.equal(done.status, 409)
    assert.equal(done.body.error, 'past_due')
    // Still locked items stay locked.
    assert.equal((await late.post(`/lessons/${id.link}/open`)).body.error, 'lesson_locked')
    const q = course.levels[0].questions[0]
    const r = await late.request('POST', `/levels/${levelId(0)}/quiz/check`, { question_id: q.id, response: { selected_option_ids: rightAnswer(q).selected_option_ids } })
    assert.equal(r.status, 409)
  } finally {
    await setDueAt(course.id, null)
  }
  // Nothing was recorded while past due: the reading must be opened again.
  const done = await late.post(`/lessons/${id.reading}/done`)
  assert.equal(done.body.error, 'not_opened')
})
