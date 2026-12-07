// V2 admin API (v2_execution_plan.md P7; architecture.md 7.3, 9.6, 9.7,
// 9.10, 9.12–9.13): a full V2 course with every item kind and question type
// is created, saved, previewed, published, duplicated and reported on through
// the API, while the V1 editor's requests keep working (admin.test.ts).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import {
  admin, learner, learnerLeaks, startApi, stopApi, videoId, watchVideo, type Client, type Json,
} from './helpers.js'

let boss: Client
let course: Json // the full V2 course, as the admin sees it
let files: { slides: string; document: string; cover: string }

before(async () => {
  await startApi()
  boss = await admin('v2-admin')
})
after(stopApi)

// --- Building blocks ----------------------------------------------------------

async function upload(courseId: string, bucket: string, contentType: string): Promise<string> {
  const link = await boss.expect(201, 'POST', `/admin/courses/${courseId}/files`, { bucket, content_type: contentType, size: 100 })
  // What the builder does in the browser: PUT the file to the signed URL.
  const res = await fetch(link.upload_url, { method: 'PUT', headers: { 'content-type': contentType }, body: new Uint8Array(100).fill(37) })
  assert.equal(res.status, 200)
  return link.path
}

const choices = (right: number[], texts = ['Option A', 'Option B', 'Option C', 'Option D']) =>
  texts.map((text, i) => ({ text, is_correct: right.includes(i) }))

const Q = {
  single: (text: string) => ({ type: 'single', text, options: choices([0]) }),
  multiple: (text: string) => ({ type: 'multiple', text, options: choices([0, 2]) }),
  // Any case on the way in; stored as True and False.
  trueFalse: (text: string, answer: boolean) => ({
    type: 'true_false', text, options: [{ text: 'true', is_correct: answer }, { text: 'FALSE', is_correct: !answer }],
  }),
  scenario: (text: string) => ({ type: 'scenario', text, options: choices([1]) }),
  matching: (text: string) => ({
    type: 'matching', text,
    options: [
      { text: 'Outage', match_text: 'Teams call' }, { text: 'Weekly update', match_text: 'Email' },
      { text: 'Quick question', match_text: 'Teams chat' },
    ],
  }),
  ordering: (text: string) => ({
    type: 'ordering', text, options: [{ text: 'Greet' }, { text: 'Agenda' }, { text: 'Discuss' }, { text: 'Actions' }],
  }),
  blank: (text: string) => ({ type: 'fill_blank', text, options: [{ text: 'agenda' }, { text: 'the agenda' }] }),
}

const everyType = (prefix: string) => [
  Q.single(`${prefix} single`), Q.multiple(`${prefix} multiple`), Q.trueFalse(`${prefix} true/false`, false),
  Q.scenario(`${prefix} scenario`), Q.matching(`${prefix} match`), Q.ordering(`${prefix} order`),
  Q.blank(`${prefix}: send the ___ first.`),
]

// A full V2 course: two modules with every item kind and question type
// between their quizzes, and a final test with one question of each type.
function fullContent(f: { slides: string; document: string }) {
  return {
    modules: [
      {
        title: 'Writing emails', goal: 'Write a clear email',
        items: [
          { kind: 'video', title: 'Email basics', youtube_video_id: videoId(), duration_seconds: 20 },
          { kind: 'slides', title: 'Email deck', file_path: f.slides },
          { kind: 'reading', title: 'Subject lines', body: 'Keep it short.\n\nSee https://example.com/subjects' },
          { kind: 'link', title: 'Style guide', url: 'https://example.com/guide' },
        ],
        questions: [Q.single('M1 single'), Q.multiple('M1 multiple'), Q.trueFalse('M1 true/false', true), Q.scenario('M1 scenario')],
      },
      {
        title: 'Meetings', goal: 'Run a short meeting',
        items: [
          { kind: 'document', title: 'Meeting checklist', file_path: f.document },
          { kind: 'video', title: 'Running a meeting', youtube_video_id: videoId(), duration_seconds: 20 },
        ],
        questions: [Q.matching('M2 match'), Q.ordering('M2 order'), Q.blank('M2: send the ___ first.')],
      },
    ],
    final_questions: everyType('Final'),
  }
}

// The admin view of a course, turned back into a V2 save body (what the
// builder sends after loading a course).
function toV2Body(c: Json) {
  const question = (q: Json) => ({
    type: q.type, text: q.text, points: q.points,
    options: q.options.map((o: Json) => ({ text: o.text, is_correct: o.is_correct, match_text: o.match_text })),
  })
  return {
    modules: c.levels.map((l: Json) => ({
      title: l.title, goal: l.goal,
      items: l.items.map((i: Json) => i.kind === 'video'
        ? { kind: 'video', title: i.title, youtube_video_id: i.video.youtube_video_id, duration_seconds: i.video.duration_seconds }
        : { kind: i.kind, title: i.title, file_path: i.file_path ?? undefined, url: i.url ?? undefined, body: i.body ?? undefined }),
      questions: l.questions.map(question),
    })),
    final_questions: c.questions.map(question),
  }
}

const opt = (q: Json, text: string) => q.options.find((o: Json) => o.text === text).id
const nameOf = (path: string) => path.split('/')[1]

// --- Creating and details -------------------------------------------------------

test('create: one empty module per outline line, or one module', async () => {
  const plain = await boss.expect(201, 'POST', '/admin/courses', { title: 'Blank V2' })
  assert.deepEqual(plain.levels.map((l: Json) => l.title), ['Module 1'])
  assert.equal(plain.build_step, 1)
  assert.equal(plain.category, 'communication')
  assert.equal(plain.has_cover, false)

  const outlined = await boss.expect(201, 'POST', '/admin/courses', {
    title: 'Outlined', outline: ['  Writing emails ', '', '   ', 'Meetings'],
  })
  assert.deepEqual(outlined.levels.map((l: Json) => [l.position, l.title, l.items.length, l.questions.length]),
    [[1, 'Writing emails', 0, 0], [2, 'Meetings', 0, 0]])
  const blankOutline = await boss.expect(201, 'POST', '/admin/courses', { title: 'Blank outline', outline: ['', ' '] })
  assert.deepEqual(blankOutline.levels.map((l: Json) => l.title), ['Module 1'])

  const tooMany = await boss.post('/admin/courses', { title: 'Too many', outline: Array.from({ length: 21 }, (_, i) => `M${i}`) })
  assert.equal(tooMany.status, 422)
  assert.equal(tooMany.body.error, 'too_many_modules')
  assert.equal((await boss.post('/admin/courses', { title: 'Bad', outline: 'One\nTwo' })).status, 400)
})

test('details: only the fields sent change, build_step never goes down, covers must be the course\'s', async () => {
  course = await boss.expect(201, 'POST', '/admin/courses', {
    title: 'V2 full course', description: 'Write and meet better', pass_percentage: 75, outline: ['Writing emails', 'Meetings'],
  })
  const id = course.id
  const stepped = await boss.expect(200, 'PUT', `/admin/courses/${id}`, { build_step: 3 })
  assert.deepEqual([stepped.build_step, stepped.title, stepped.description, stepped.pass_percentage],
    [3, 'V2 full course', 'Write and meet better', 75])
  assert.equal((await boss.expect(200, 'PUT', `/admin/courses/${id}`, { build_step: 2 })).build_step, 3)
  assert.equal((await boss.expect(200, 'PUT', `/admin/courses/${id}`, { category: 'communication', build_step: 2 })).build_step, 3)
  for (const body of [{ build_step: 5 }, { build_step: 0 }, { category: 'sales' }, { title: '' }, { cover_path: 7 }]) {
    assert.equal((await boss.put(`/admin/courses/${id}`, body)).status, 400, JSON.stringify(body))
  }

  // The V1 editor's request still sets its four fields.
  const v1 = await boss.expect(200, 'PUT', `/admin/courses/${id}`, {
    title: 'V2 full course', description: null, pass_percentage: 70, due_at: null,
  })
  assert.deepEqual([v1.description, v1.pass_percentage, v1.build_step], [null, 70, 3])

  // Cover: an upload for this course is accepted, anything else refused.
  const cover = await upload(id, 'covers', 'image/png')
  for (const bad of [`${randomUUID()}/${randomUUID()}.png`, `${id}/${randomUUID()}.pdf`, 'cover.png', `${id}/../x.png`]) {
    const res = await boss.put(`/admin/courses/${id}`, { cover_path: bad })
    assert.equal(res.status, 422, bad)
    assert.equal(res.body.error, 'file_not_in_course')
  }
  const covered = await boss.expect(200, 'PUT', `/admin/courses/${id}`, { cover_path: cover })
  assert.deepEqual([covered.cover_path, covered.has_cover], [cover, true])
  assert.equal((await boss.get(`/admin/courses/${id}/cover`)).status, 302)
  assert.equal((await boss.expect(200, 'PUT', `/admin/courses/${id}`, { cover_path: null })).has_cover, false)
  assert.equal((await boss.expect(200, 'PUT', `/admin/courses/${id}`, { cover_path: cover })).has_cover, true)

  const listed = (await boss.expect(200, 'GET', '/admin/courses'))
  const row = listed.courses.find((c: Json) => c.id === id)
  assert.deepEqual([row.build_step, row.level_count, row.item_count, row.has_cover, row.category], [3, 2, 0, true, 'communication'])
  for (const key of ['published', 'drafts', 'learners', 'completions']) assert.equal(typeof listed.summary[key], 'number', key)
  assert.ok(listed.summary.drafts >= 1)

  files = { slides: await upload(id, 'slides', 'application/pdf'), document: await upload(id, 'documents', 'application/pdf'), cover }
})

// --- Saving the path ----------------------------------------------------------

test('save a V2 path with every item kind and question type; admins get the key', async () => {
  const saved = await boss.expect(200, 'PUT', `/admin/courses/${course.id}/content`, fullContent(files))
  assert.deepEqual(saved.levels.map((l: Json) => [l.title, l.goal]), [['Writing emails', 'Write a clear email'], ['Meetings', 'Run a short meeting']])
  const [m1, m2] = saved.levels
  assert.deepEqual(m1.items.map((i: Json) => [i.position, i.kind]), [[1, 'video'], [2, 'slides'], [3, 'reading'], [4, 'link']])
  assert.deepEqual(m2.items.map((i: Json) => [i.position, i.kind]), [[1, 'document'], [2, 'video']])
  assert.equal(m1.items[0].video.duration_seconds, 20)
  assert.equal(m1.items[1].file_path, files.slides)
  assert.equal(m1.items[2].body, 'Keep it short.\n\nSee https://example.com/subjects')
  assert.equal(m1.items[3].url, 'https://example.com/guide')
  assert.equal(m2.items[0].file_path, files.document)
  // The V1 fields (read by the V1 editor) list the videos.
  assert.equal(saved.videos.length, 2)
  assert.deepEqual(saved.levels.map((l: Json) => l.videos.length), [1, 1])

  assert.deepEqual(m1.questions.map((q: Json) => q.type), ['single', 'multiple', 'true_false', 'scenario'])
  assert.deepEqual(m2.questions.map((q: Json) => q.type), ['matching', 'ordering', 'fill_blank'])
  assert.equal(saved.questions.length, 7)
  const tf = m1.questions[2]
  assert.deepEqual(tf.options.map((o: Json) => [o.text, o.is_correct]), [['True', true], ['False', false]])
  const [match, order, blank] = m2.questions
  assert.deepEqual(match.options.map((o: Json) => [o.text, o.match_text, o.is_correct]),
    [['Outage', 'Teams call', false], ['Weekly update', 'Email', false], ['Quick question', 'Teams chat', false]])
  assert.deepEqual(order.options.map((o: Json) => [o.position, o.text]), [[1, 'Greet'], [2, 'Agenda'], [3, 'Discuss'], [4, 'Actions']])
  assert.deepEqual(blank.options.map((o: Json) => [o.text, o.is_correct, o.match_text]), [['agenda', true, null], ['the agenda', true, null]])
  assert.ok(m1.questions[0].options.every((o: Json) => o.match_text === null))

  const reread = await boss.expect(200, 'GET', `/admin/courses/${course.id}`)
  assert.deepEqual(reread.levels, saved.levels)
  course = reread
})

test('saving refuses bad shapes and files from elsewhere, and changes nothing', async () => {
  const good = fullContent(files)
  const variant = (change: (c: Json) => void) => {
    const c = structuredClone(good) as Json
    change(c)
    return c
  }
  const bad: [string, Json, number, string][] = [
    ['match without a right-hand side', variant((c) => { delete c.modules[1].questions[0].options[1].match_text }), 400, 'validation'],
    ['true/false not True and False', variant((c) => { c.modules[0].questions[2].options = choices([0], ['Yes', 'No']) }), 400, 'validation'],
    ['three true/false options', variant((c) => { c.modules[0].questions[2].options.push({ text: 'True' }) }), 400, 'validation'],
    ['unknown type', variant((c) => { c.final_questions[0].type = 'essay' }), 400, 'validation'],
    ['unknown item kind', variant((c) => { c.modules[0].items[0].kind = 'podcast' }), 400, 'validation'],
    ['link not http(s)', variant((c) => { c.modules[0].items[3].url = 'ftp://example.com/x' }), 400, 'validation'],
    ['link without url', variant((c) => { delete c.modules[0].items[3].url }), 400, 'validation'],
    ['empty item title', variant((c) => { c.modules[0].items[2].title = ' ' }), 400, 'validation'],
    ['bad video id', variant((c) => { c.modules[0].items[0].youtube_video_id = 'short' }), 400, 'validation'],
    ['11 options', variant((c) => { c.final_questions[0].options = choices([0], Array.from({ length: 11 }, (_, i) => `O${i}`)) }), 400, 'validation'],
    ['21 modules', variant((c) => { c.modules = Array.from({ length: 21 }, () => c.modules[0]) }), 400, 'validation'],
    ['a PDF of another course', variant((c) => { c.modules[0].items[1].file_path = `${randomUUID()}/${randomUUID()}.pdf` }), 422, 'file_not_in_course'],
    ['not a stored path', variant((c) => { c.modules[1].items[0].file_path = 'checklist.pdf' }), 422, 'file_not_in_course'],
    ['an image as a PDF', variant((c) => { c.modules[1].items[0].file_path = files.cover }), 422, 'file_not_in_course'],
  ]
  for (const [name, body, status, error] of bad) {
    const res = await boss.put(`/admin/courses/${course.id}/content`, body)
    assert.equal(res.status, status, `${name}: ${res.text.slice(0, 200)}`)
    assert.equal(res.body.error, error, name)
  }
  assert.deepEqual(await boss.expect(200, 'GET', `/admin/courses/${course.id}`), course, 'nothing changed')
})

// --- Preview --------------------------------------------------------------------

test('preview: the learner view, everything unlocked, no answer key, files open', async () => {
  const preview = await boss.expect(200, 'GET', `/admin/courses/${course.id}/preview`)
  assert.deepEqual(learnerLeaks(preview, ['level-quiz']), [], 'the preview carries no answer key')
  assert.ok(!JSON.stringify(preview).includes('the agenda'), 'no accepted blanks')
  // M1: 10 + 5 + 5 + 5 items, 4 questions × 10, +20 = 85; M2: 5 + 10, 3 × 10, +20 = 65; final 100, course 50.
  assert.deepEqual(preview.levels.map((l: Json) => l.points.available), [85, 65])
  assert.deepEqual(preview.points, { earned: 0, available: 300 })
  const items = preview.levels.flatMap((l: Json) => l.items)
  assert.ok(items.every((i: Json) => i.unlocked && !i.done))
  assert.deepEqual(items.map((i: Json) => i.points), [10, 5, 5, 5, 5, 10])
  const [, slides, reading, link] = items
  assert.equal(reading.body, 'Keep it short.\n\nSee https://example.com/subjects')
  assert.equal(link.url, 'https://example.com/guide')
  assert.equal(slides.file_url, `/api/admin/courses/${course.id}/files/slides/${nameOf(files.slides)}`)
  for (const i of [slides, items[4]]) assert.equal((await boss.get(i.file_url.replace(/^\/api/, ''))).status, 302)

  const [m1, m2] = preview.levels
  assert.deepEqual([m1.quiz.question_count, m1.quiz.unlocked, m2.quiz.question_count], [4, true, 3])
  const [match, order, blank] = m2.quiz.questions
  assert.deepEqual([...match.choices].sort(), ['Email', 'Teams call', 'Teams chat'])
  assert.deepEqual(blank.options, [])
  assert.notDeepEqual(order.options.map((o: Json) => o.text), ['Greet', 'Agenda', 'Discuss', 'Actions'])
  assert.equal(preview.assessment.question_count, 7)
  assert.equal(preview.assessment.questions.length, 7)
})

// --- Publishing -----------------------------------------------------------------

test('publish checks for V2 content say what is wrong and where', async () => {
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: 'Broken V2' })
  const missing = `${draft.id}/${randomUUID()}.pdf` // never uploaded
  const saved = await boss.expect(200, 'PUT', `/admin/courses/${draft.id}/content`, {
    modules: [
      { title: ' ', items: [], questions: [{ ...Q.single('Two right'), options: choices([0, 1]) }, { ...Q.multiple('None right'), options: choices([]) }] },
      {
        title: 'Bad items', goal: null,
        items: [
          { kind: 'reading', title: 'Empty reading', body: '   ' },
          { kind: 'link', title: 'Local link', url: 'http://localhost/x' },
          { kind: 'slides', title: 'Lost deck', file_path: missing },
          { kind: 'video', title: 'Private video', youtube_video_id: videoId('no'), duration_seconds: 20 },
        ],
        questions: [
          { ...Q.trueFalse('Unmarked', true), options: [{ text: 'True', is_correct: false }, { text: 'False', is_correct: false }] },
          { ...Q.matching('Same right side'), options: [{ text: 'A', match_text: 'x' }, { text: 'B', match_text: 'X ' }, { text: 'C', match_text: 'y' }] },
          { ...Q.ordering('Two steps'), options: [{ text: 'One' }, { text: 'Two' }] },
          { type: 'fill_blank', text: '', options: [] },
          { ...Q.scenario('Two options'), options: choices([0], ['A', 'B']) },
          { ...Q.blank('Two blanks ___ and ___'), options: Array.from({ length: 6 }, (_, i) => ({ text: `a${i}` })) },
          { ...Q.ordering('Same steps'), options: [{ text: 'Step' }, { text: 'step' }, { text: 'Other' }] },
          { ...Q.single('Fine'), options: choices([0]) },
          { ...Q.single('Fine too'), options: choices([0]) },
          { ...Q.single('Eleven'), options: choices([0]) },
          { ...Q.single('Twelve'), options: choices([0]) },
        ],
      },
    ],
    final_questions: [Q.single('Only one')],
  })
  // The dry run (Review & publish) lists the same problems and changes nothing.
  const dry = await boss.expect(200, 'GET', `/admin/courses/${draft.id}/publish-check`)
  assert.equal(dry.checks, 'v2')
  assert.equal((await boss.expect(200, 'GET', `/admin/courses/${draft.id}`)).status, 'draft')
  const res = await boss.post(`/admin/courses/${draft.id}/publish`)
  assert.equal(res.status, 422)
  assert.equal(res.body.error, 'cannot_publish')
  const problems: Json[] = res.body.details
  assert.deepEqual(dry.problems, problems)
  const [m1, m2] = saved.levels
  const find = (pattern: RegExp) => {
    const p = problems.find((x) => pattern.test(x.message))
    assert.ok(p, `no problem matching ${pattern} in ${JSON.stringify(problems.map((x) => x.message), null, 1)}`)
    return p
  }
  assert.deepEqual(find(/^Module 1 needs a title/), { message: 'Module 1 needs a title.', step: 2, level_id: m1.id, item_id: null, question_id: null })
  find(/^Module 1 needs at least one item/)
  assert.equal(find(/^Module 1 needs a quiz of 3–10 questions \(it has 2\)/).step, 3)
  assert.equal(find(/^Module 2 \(Bad items\) needs a quiz of 3–10 questions \(it has 11\)/).level_id, m2.id)
  assert.equal(find(/^Module 1 quiz, question 1 needs exactly one correct option/).question_id, m1.questions[0].id)
  find(/^Module 1 quiz, question 2 needs at least one correct option/)
  assert.equal(find(/item 1 \(Empty reading\): the reading is empty/).item_id, m2.items[0].id)
  find(/item 2 \(Local link\): the link isn't a valid web address/)
  const lost = find(/item 3 \(Lost deck\): the PDF hasn't been uploaded/)
  assert.deepEqual([lost.step, lost.level_id, lost.item_id], [2, m2.id, m2.items[2].id])
  find(/item 4 \(Private video\): the video can't be embedded/)
  find(/^Module 2 \(Bad items\) quiz, question 1 needs to be marked true or false/)
  find(/question 2 needs different texts on each side of its pairs/)
  find(/question 3 needs 3–6 steps/)
  find(/question 4 needs its question text/)
  find(/question 4 needs one blank written as ___/)
  find(/question 4 needs 1–5 accepted answers/)
  find(/question 5 needs 3–6 options/)
  find(/question 6 needs one blank written as ___/)
  find(/question 6 needs 1–5 accepted answers/)
  find(/question 7 needs a different text for every step/)
  assert.equal(find(/^The final test needs 5–40 questions \(it has 1\)/).step, 3)
  assert.ok(!problems.some((p) => /question (8|9|10|11) /.test(p.message)), 'questions that are fine are not listed')
  assert.ok(problems.every((p) => typeof p.message === 'string' && [2, 3].includes(p.step)))
  assert.equal((await boss.expect(200, 'GET', `/admin/courses/${draft.id}`)).status, 'draft')

  // A course with no modules; a V2 save marks it as built with the V2 builder.
  const empty = await boss.expect(201, 'POST', '/admin/courses', { title: 'No modules' })
  const emptied = await boss.expect(200, 'PUT', `/admin/courses/${empty.id}/content`, { modules: [], final_questions: [] })
  assert.equal(emptied.build_step, 2)
  const none = await boss.post(`/admin/courses/${empty.id}/publish`)
  assert.ok(none.body.details.some((p: Json) => p.message === 'Add at least one module.'))
})

test('V1 content gets the V1 checks; once the V2 builder has moved on, the V2 checks', async () => {
  const v1 = { levels: [{ title: 'Only', videos: [{ title: 'V', youtube_video_id: videoId(), duration_seconds: 20 }], questions: [] }], final_questions: [] }
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: 'V1 then V2' })
  await boss.expect(200, 'PUT', `/admin/courses/${draft.id}/content`, v1)
  const asV1 = await boss.post(`/admin/courses/${draft.id}/publish`)
  assert.deepEqual(asV1.body.details, ['Add at least one final-test question.'])
  assert.deepEqual(await boss.expect(200, 'GET', `/admin/courses/${draft.id}/publish-check`),
    { checks: 'v1', problems: ['Add at least one final-test question.'] })
  await boss.expect(200, 'PUT', `/admin/courses/${draft.id}`, { build_step: 2 })
  const asV2 = await boss.post(`/admin/courses/${draft.id}/publish`)
  assert.deepEqual(asV2.body.details.map((p: Json) => p.message), [
    'Module 1 (Only) needs a quiz of 3–10 questions (it has 0).',
    'The final test needs 5–40 questions (it has 0).',
  ])
})

test('the full V2 course publishes, then is read-only', async () => {
  assert.deepEqual(await boss.expect(200, 'GET', `/admin/courses/${course.id}/publish-check`), { checks: 'v2', problems: [] })
  const published = await boss.expect(200, 'POST', `/admin/courses/${course.id}/publish`)
  assert.equal(published.status, 'published')
  const after = await boss.get(`/admin/courses/${course.id}/publish-check`)
  assert.deepEqual([after.status, after.body.error], [409, 'not_draft'])
  assert.equal((await boss.get(`/admin/courses/${randomUUID()}/publish-check`)).status, 404)
  for (const [method, path, body] of [
    ['PUT', `/admin/courses/${course.id}/content`, toV2Body(course)],
    ['PUT', `/admin/courses/${course.id}`, { build_step: 4 }],
    ['POST', `/admin/courses/${course.id}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 10 }],
  ] as const) {
    const res = await boss.request(method, path, body)
    assert.equal(res.status, 409, path)
    assert.equal(res.body.error, 'not_draft')
  }
  course = published
})

// --- Duplicate ------------------------------------------------------------------

test('duplicate copies items, goals, cover, file references and every question field', async () => {
  const copy = await boss.expect(201, 'POST', `/admin/courses/${course.id}/duplicate`)
  assert.equal(copy.status, 'draft')
  assert.equal(copy.title, 'V2 full course (copy)')
  for (const key of ['description', 'pass_percentage', 'category', 'cover_path', 'build_step', 'has_cover']) {
    assert.deepEqual(copy[key], course[key], key)
  }
  // The same path with new ids.
  const shape = (c: Json) => JSON.parse(JSON.stringify(toV2Body(c)))
  assert.deepEqual(shape(copy), shape(course))
  assert.deepEqual(copy.levels.flatMap((l: Json) => l.items.map((i: Json) => i.file_path)).filter(Boolean), [files.slides, files.document])
  assert.notEqual(copy.levels[0].items[0].video.id, course.levels[0].items[0].video.id)
  assert.deepEqual(copy.levels.map((l: Json) => l.videos.length), [1, 1])

  // The copy shares the original's files: its builder and preview open them
  // through the copy's own id (architecture.md 9.12).
  assert.equal((await boss.get(`/admin/courses/${copy.id}/files/slides/${nameOf(files.slides)}`)).status, 302)
  assert.equal((await boss.get(`/admin/courses/${copy.id}/files/documents/${nameOf(files.document)}`)).status, 302)
  assert.equal((await boss.get(`/admin/courses/${copy.id}/cover`)).status, 302)
  const preview = await boss.expect(200, 'GET', `/admin/courses/${copy.id}/preview`)
  const slides = preview.levels[0].items[1]
  assert.equal((await boss.get(slides.file_url.replace(/^\/api/, ''))).status, 302)
  // In the wrong bucket, or a file the copy doesn't refer to: not found.
  assert.equal((await boss.get(`/admin/courses/${copy.id}/files/documents/${nameOf(files.slides)}`)).status, 404)
  const stranger = await boss.expect(201, 'POST', '/admin/courses', { title: 'Someone else' })
  const theirs = await upload(stranger.id, 'documents', 'application/pdf')
  assert.equal((await boss.get(`/admin/courses/${copy.id}/files/documents/${nameOf(theirs)}`)).status, 404)

  // Saving the copy keeps the shared files and cover; it publishes.
  await boss.expect(200, 'PUT', `/admin/courses/${copy.id}`, { cover_path: files.cover, build_step: 4 })
  const resaved = await boss.expect(200, 'PUT', `/admin/courses/${copy.id}/content`, toV2Body(copy))
  assert.deepEqual(shape(resaved), shape(course))
  const theirsInCopy = toV2Body(copy)
  theirsInCopy.modules[1].items[0].file_path = theirs
  assert.equal((await boss.put(`/admin/courses/${copy.id}/content`, theirsInCopy)).body.error, 'file_not_in_course')
  assert.equal((await boss.expect(200, 'POST', `/admin/courses/${copy.id}/publish`)).status, 'published')
})

// --- Results ----------------------------------------------------------------------

test('results: tracking, report, stats and CSV add items, modules cleared, first-time rates and partial credit', async () => {
  const me = learner('v2-admin-learner')
  await me.expect(200, 'POST', `/courses/${course.id}/enroll`)
  const [m1, m2] = course.levels
  const check = async (level: Json, question_id: string, response: Json) =>
    (await me.expect(200, 'POST', `/levels/${level.id}/quiz/check`, { question_id, response })).correct as boolean
  const finishItem = async (item: Json) => {
    if (item.kind === 'video') return watchVideo(me, item.video.id)
    await me.expect(200, 'POST', `/lessons/${item.id}/open`)
    await me.expect(200, 'POST', `/lessons/${item.id}/done`)
  }
  const right = (q: Json) => ({ selected_option_ids: q.options.filter((o: Json) => o.is_correct).map((o: Json) => o.id) })
  const [single, multiple, tf, scenario] = m1.questions
  const [match, order, blank] = m2.questions
  const pairs = (q: Json) => q.options.map((o: Json) => ({ option_id: o.id, match_text: o.match_text }))
  const ids = (q: Json) => q.options.map((o: Json) => o.id)

  // Module 1: every item; the multiple-choice question wrong at first.
  for (const item of m1.items) await finishItem(item)
  assert.equal(await check(m1, single.id, right(single)), true)
  assert.equal(await check(m1, multiple.id, { selected_option_ids: [opt(multiple, 'Option A')] }), false)
  assert.equal(await check(m1, multiple.id, right(multiple)), true)
  assert.equal(await check(m1, tf.id, right(tf)), true)
  assert.equal(await check(m1, scenario.id, right(scenario)), true)
  // Module 2: the ordering question wrong at first; the blank typed loosely.
  for (const item of m2.items) await finishItem(item)
  assert.equal(await check(m2, match.id, { pairs: pairs(match) }), true)
  const [s1, s2, s3, s4] = ids(order)
  assert.equal(await check(m2, order.id, { order: [s2, s1, s3, s4] }), false)
  assert.equal(await check(m2, order.id, { order: [s1, s2, s3, s4] }), true)
  assert.equal(await check(m2, blank.id, { text: '  The   Agenda ' }), true)

  // Final test: every choice right, match 1 of 3, order 2 of 4, blank right:
  // 5 + 0.33 + 0.5 = 5.83 of 7 = 83.29%.
  const { attempt_id } = await me.expect(200, 'POST', `/courses/${course.id}/attempt`)
  const f = Object.fromEntries(course.questions.map((q: Json) => [q.type, q]))
  const [a, b, c] = f.matching.options
  const [o1, o2, o3, o4] = ids(f.ordering)
  const answers = [
    ...['single', 'multiple', 'true_false', 'scenario'].map((t) => ({ question_id: f[t].id, ...right(f[t]) })),
    { question_id: f.matching.id, response: { pairs: [
      { option_id: a.id, match_text: a.match_text }, { option_id: b.id, match_text: c.match_text }, { option_id: c.id, match_text: b.match_text },
    ] } },
    { question_id: f.ordering.id, response: { order: [o2, o1, o3, o4] } },
    { question_id: f.fill_blank.id, response: { text: 'agenda' } },
  ]
  assert.equal((await me.expect(200, 'POST', `/attempts/${attempt_id}/submit`, { answers })).score_pct, 83.29)

  // Tracking.
  const tracking = await boss.expect(200, 'GET', `/admin/courses/${course.id}/tracking`)
  assert.deepEqual([tracking.course.item_count, tracking.course.level_count], [6, 2])
  const row = tracking.enrollments.find((e: Json) => e.email === me.user)
  assert.deepEqual(
    [row.items_done, row.items_total, row.levels_cleared, row.levels_total, row.status, row.score_pct, row.passed],
    [6, 6, 2, 2, 'completed', 83.29, true],
  )
  assert.equal(row.videos_completed, 2, 'V1 fields stay until P8')

  // Report.
  const report = await boss.expect(200, 'GET', `/admin/enrollments/${row.id}/report`)
  assert.deepEqual(report.items.map((i: Json) => [i.level_position, i.position, i.kind]),
    [[1, 1, 'video'], [1, 2, 'slides'], [1, 3, 'reading'], [1, 4, 'link'], [2, 1, 'document'], [2, 2, 'video']])
  assert.ok(report.items.every((i: Json) => i.done_at), 'every item has its done date')
  assert.ok(report.items.every((i: Json) => (i.kind === 'video') === (i.opened_at === null)), 'non-video items have an opened date')
  assert.ok(report.levels.every((l: Json) => l.cleared && l.cleared_at))
  assert.deepEqual(report.levels[0].questions.map((q: Json) => [q.type, q.checks, q.solved, q.right_first_time]),
    [['single', 1, true, true], ['multiple', 2, true, false], ['true_false', 1, true, true], ['scenario', 1, true, true]])
  assert.deepEqual(report.levels[1].questions.map((q: Json) => [q.type, q.checks, q.right_first_time]),
    [['matching', 1, true], ['ordering', 2, false], ['fill_blank', 1, true]])
  const byType = Object.fromEntries(report.attempts[0].answers.map((x: Json) => [x.type, x]))
  assert.deepEqual(['single', 'matching', 'ordering', 'fill_blank'].map((t) => byType[t].credit), [1, 0.33, 0.5, 1])
  assert.deepEqual(byType.ordering.response, { order: [o2, o1, o3, o4] })
  assert.deepEqual(byType.matching.options.map((o: Json) => o.match_text), ['Teams call', 'Email', 'Teams chat'])
  assert.equal(byType.matching.is_correct, false)

  // Stats.
  const stats = await boss.expect(200, 'GET', `/admin/courses/${course.id}/stats`)
  assert.deepEqual([stats.enrolled, stats.items_done, stats.completed, stats.pass_rate], [1, 1, 1, 100])
  assert.deepEqual(stats.levels.map((l: Json) => [l.id, l.cleared, l.first_time_pct]), [[m1.id, 1, 75], [m2.id, 1, 67]])
  assert.deepEqual(stats.level_questions.map((q: Json) => [q.level_position, q.type, q.checked, q.first_time_pct]), [
    [1, 'single', 1, 100], [1, 'multiple', 1, 0], [1, 'true_false', 1, 100], [1, 'scenario', 1, 100],
    [2, 'matching', 1, 100], [2, 'ordering', 1, 0], [2, 'fill_blank', 1, 100],
  ])
  const credit = Object.fromEntries(stats.questions.map((q: Json) => [q.type, q.avg_credit_pct]))
  assert.deepEqual(credit, { single: 100, multiple: 100, true_false: 100, scenario: 100, matching: 33, ordering: 50, fill_blank: 100 })

  // CSV: items done and modules cleared.
  const csv = await boss.get(`/admin/courses/${course.id}/export`)
  const [header, ...lines] = csv.text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
  assert.equal(header, 'Name,Email,Employee code,Source,Enrolled at (IST),Items done,Modules cleared,Status,Score %,Passed,Completed at (IST)')
  const line = lines.find((l) => l.includes(me.user!))
  assert.ok(line?.includes(',6 of 6,2 of 2,completed,83.29,Yes,'), line)
})
