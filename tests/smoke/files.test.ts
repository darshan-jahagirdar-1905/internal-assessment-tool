// File storage (v2_execution_plan.md P4; architecture.md 6.3, 7.2, 7.3, 9.12):
// upload links for draft courses, signed links to view files and covers,
// refused for wrong types and sizes, published courses and non-admins.
// Storage itself is the stand-in in storage-stub.ts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import {
  activity, admin, Client, learner, publishedCourse, setCoverPath, startApi, stopApi, type Json,
} from './helpers.js'
import { STORAGE_KEY, STORAGE_URL, storage } from './storage-stub.js'

const MB = 1024 * 1024
let boss: Client
let draftId: string

before(async () => {
  await startApi()
  boss = await admin('files-admin')
  draftId = (await boss.expect(201, 'POST', '/admin/courses', { title: 'Files draft' })).id
})
after(stopApi)

const PATH = /^([0-9a-f-]{36})\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(jpg|png|webp|pdf)$/

async function uploadLink(courseId: string, bucket: string, contentType: string, size: number): Promise<Json> {
  return boss.expect(201, 'POST', `/admin/courses/${courseId}/files`, { bucket, content_type: contentType, size })
}

// What the builder will do in the browser: PUT the file to the signed URL.
async function putFile(uploadUrl: string, contentType: string, bytes: number): Promise<Response> {
  return fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': contentType }, body: new Uint8Array(bytes).fill(37) })
}

function noSecret(res: { text: string; headers: Headers }) {
  assert.ok(!res.text.includes(STORAGE_KEY), 'response body contains the secret key')
  for (const [name, value] of res.headers) assert.ok(!value.includes(STORAGE_KEY), `header ${name} contains the secret key`)
}

test('an upload link for each bucket: path chosen by the API, logged', async () => {
  const cases = [
    ['covers', 'image/jpeg', 'jpg'], ['covers', 'image/png', 'png'], ['covers', 'IMAGE/WEBP', 'webp'],
    ['documents', 'application/pdf', 'pdf'], ['slides', 'application/pdf', 'pdf'],
  ] as const
  const paths = new Set<string>()
  for (const [bucket, type, ext] of cases) {
    const res = await boss.post(`/admin/courses/${draftId}/files`, { bucket, content_type: type, size: 1000 })
    assert.equal(res.status, 201, res.text)
    noSecret(res)
    const match = PATH.exec(res.body.path)
    assert.ok(match, `path ${res.body.path}`)
    assert.equal(match[1], draftId)
    assert.equal(match[3], ext)
    assert.equal(res.body.bucket, bucket)
    assert.ok(res.body.upload_url.startsWith(`${STORAGE_URL}/storage/v1/object/upload/sign/${bucket}/${res.body.path}?token=`))
    paths.add(res.body.path)
  }
  assert.equal(paths.size, cases.length, 'every upload gets a new path')
  const logged = await activity(draftId, 'file.upload_started')
  assert.equal(logged.length, cases.length)
  assert.equal(logged[0].details.bucket, 'covers')
  assert.equal(logged[2].details.content_type, 'image/webp')
})

test('upload, then view through a short-lived signed URL', async () => {
  const link = await uploadLink(draftId, 'slides', 'application/pdf', 12 * MB)
  assert.equal((await putFile(link.upload_url, 'application/pdf', 12 * MB)).status, 200)
  // An upload link writes only its own path, once.
  assert.notEqual((await putFile(link.upload_url, 'application/pdf', 10)).status, 200)

  const name = link.path.split('/')[1]
  const res = await boss.get(`/admin/courses/${draftId}/files/slides/${name}`)
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  noSecret(res)
  const location = res.headers.get('location') ?? ''
  assert.ok(location.startsWith(`${STORAGE_URL}/storage/v1/object/sign/slides/${link.path}?token=`), location)
  const sign = storage.calls.filter((c) => c.path === `/storage/v1/object/sign/slides/${link.path}`).at(-1)
  assert.deepEqual(sign?.body, { expiresIn: 600 })
  const file = await fetch(location)
  assert.equal(file.status, 200)
  assert.equal((await file.arrayBuffer()).byteLength, 12 * MB)
})

test('wrong types and sizes are refused before Storage is asked', async () => {
  const before = storage.calls.length
  const refused: [string, string, number, string][] = [
    ['covers', 'application/pdf', 1000, 'file_type_not_allowed'],
    ['covers', 'image/gif', 1000, 'file_type_not_allowed'],
    ['covers', 'image/svg+xml', 1000, 'file_type_not_allowed'],
    ['documents', 'image/png', 1000, 'file_type_not_allowed'],
    ['slides', 'application/vnd.ms-powerpoint', 1000, 'file_type_not_allowed'],
    ['covers', 'image/png', 5 * MB + 1, 'file_too_large'],
    ['documents', 'application/pdf', 5 * MB + 1, 'file_too_large'],
    ['slides', 'application/pdf', 15 * MB + 1, 'file_too_large'],
  ]
  for (const [bucket, type, size, error] of refused) {
    const res = await boss.post(`/admin/courses/${draftId}/files`, { bucket, content_type: type, size })
    assert.equal(res.status, 422, `${bucket} ${type} ${size}: ${res.text}`)
    assert.equal(res.body.error, error)
  }
  assert.equal((await boss.post(`/admin/courses/${draftId}/files`, { bucket: 'covers', content_type: 'image/png', size: 1 }, { origin: null })).status, 403)
  for (const body of [
    { bucket: 'videos', content_type: 'video/mp4', size: 1000 },
    { bucket: 'documents', content_type: 'application/pdf', size: 0 },
    { bucket: 'documents', content_type: 'application/pdf', size: 1.5 },
    { bucket: 'documents', content_type: 'application/pdf' },
    { bucket: 'documents', size: 1000 },
  ]) {
    const res = await boss.post(`/admin/courses/${draftId}/files`, body)
    assert.equal(res.status, 400, JSON.stringify(body))
    assert.equal(res.body.error, 'validation')
  }
  assert.equal(storage.calls.length, before, 'Storage was called for a refused upload')
  // Exactly at the limit is fine.
  await uploadLink(draftId, 'documents', 'application/pdf', 5 * MB)
  await uploadLink(draftId, 'slides', 'application/pdf', 15 * MB)
})

test('Storage still refuses what the API was told falsely', async () => {
  // The API checks what the browser says; the bucket limits catch a lie.
  const link = await uploadLink(draftId, 'documents', 'application/pdf', 1000)
  assert.equal((await putFile(link.upload_url, 'application/pdf', 5 * MB + 1)).status, 413)
  assert.equal((await putFile(link.upload_url, 'text/html', 100)).status, 415)
})

test('published courses, unknown courses and bad names', async () => {
  const published = await publishedCourse(boss, 'Files published')
  const res = await boss.post(`/admin/courses/${published.id}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 1000 })
  assert.equal(res.status, 409)
  assert.equal(res.body.error, 'not_draft')

  const unknown = randomUUID()
  assert.equal((await boss.post(`/admin/courses/${unknown}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 1000 })).status, 404)
  assert.equal((await boss.get(`/admin/courses/${unknown}/files/documents/${randomUUID()}.pdf`)).status, 404)
  assert.equal((await boss.get(`/admin/courses/${unknown}/cover`)).status, 404)
  assert.equal((await boss.get('/admin/courses/not-a-uuid/cover')).status, 404)

  for (const path of [
    `documents/${randomUUID()}.pdf`, // never uploaded
    `covers/${randomUUID()}.pdf`, // a PDF can't be in covers
    `documents/${randomUUID()}.png`,
    'documents/..%2F..%2Fsecret.pdf',
    `documents/${randomUUID()}`,
    `documents/report.pdf`,
    `videos/${randomUUID()}.pdf`,
  ]) {
    const r = await boss.get(`/admin/courses/${draftId}/files/${path}`)
    assert.equal(r.status, 404, path)
    assert.equal(r.headers.get('location'), null)
  }
})

test('covers: admins see drafts; learners only courses they can see', async () => {
  const student = learner('files-learner')
  const published = await publishedCourse(boss, 'Files cover')
  assert.equal((await student.get(`/courses/${published.id}/cover`)).status, 404, 'no cover yet')
  assert.equal((await boss.get(`/admin/courses/${published.id}/cover`)).status, 404)

  // A cover uploaded while the course was a draft (saving it comes in P7).
  const draft = await boss.expect(201, 'POST', '/admin/courses', { title: 'Files cover source' })
  const link = await uploadLink(draft.id, 'covers', 'image/webp', 2000)
  assert.equal((await putFile(link.upload_url, 'image/webp', 2000)).status, 200)
  await setCoverPath(published.id, link.path)
  await setCoverPath(draft.id, link.path)

  const seen = await student.get(`/courses/${published.id}/cover`)
  assert.equal(seen.status, 302)
  assert.equal(seen.headers.get('cache-control'), 'private, max-age=300')
  noSecret(seen)
  const location = seen.headers.get('location') ?? ''
  assert.ok(location.startsWith(`${STORAGE_URL}/storage/v1/object/sign/covers/${link.path}?token=`))
  assert.equal((await fetch(location)).headers.get('content-type'), 'image/webp')

  // A draft: admins only.
  assert.equal((await student.get(`/courses/${draft.id}/cover`)).status, 404)
  assert.equal((await boss.get(`/admin/courses/${draft.id}/cover`)).status, 302)

  // Archived: only learners enrolled in it.
  await student.expect(200, 'POST', `/courses/${published.id}/enroll`)
  await boss.expect(200, 'POST', `/admin/courses/${published.id}/archive`)
  assert.equal((await student.get(`/courses/${published.id}/cover`)).status, 302)
  assert.equal((await learner('files-stranger').get(`/courses/${published.id}/cover`)).status, 404)

  // A stored path that isn't one the API picks is never signed.
  await setCoverPath(draft.id, '../../etc/passwd')
  assert.equal((await boss.get(`/admin/courses/${draft.id}/cover`)).status, 404)
})

test('learners and signed-out visitors get none of the admin file routes', async () => {
  const student = learner('files-nosy')
  await student.expect(200, 'GET', '/me')
  const link = await uploadLink(draftId, 'documents', 'application/pdf', 100)
  await putFile(link.upload_url, 'application/pdf', 100)
  const name = link.path.split('/')[1]
  const routes = [
    ['POST', `/admin/courses/${draftId}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 100 }],
    ['GET', `/admin/courses/${draftId}/files/documents/${name}`, undefined],
    ['GET', `/admin/courses/${draftId}/cover`, undefined],
  ] as const
  for (const [client, status] of [[student, 403], [new Client(null), 401]] as const) {
    for (const [method, path, body] of routes) {
      const res = await client.request(method, path, body)
      assert.equal(res.status, status, `${client.user ?? 'signed out'}: ${method} ${path}`)
      assert.equal(res.headers.get('location'), null)
    }
  }
})

test('Storage not set up or down: a clear error, no redirect', async () => {
  const link = await uploadLink(draftId, 'documents', 'application/pdf', 100)
  await putFile(link.upload_url, 'application/pdf', 100)
  const name = link.path.split('/')[1]

  storage.failWith = 500
  try {
    const up = await boss.post(`/admin/courses/${draftId}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 100 })
    assert.equal(up.status, 502)
    assert.equal(up.body.error, 'storage_failed')
    const view = await boss.get(`/admin/courses/${draftId}/files/documents/${name}`)
    assert.equal(view.status, 502)
  } finally {
    storage.failWith = null
  }

  const key = process.env.SUPABASE_SECRET_KEY
  delete process.env.SUPABASE_SECRET_KEY
  try {
    const res = await boss.post(`/admin/courses/${draftId}/files`, { bucket: 'documents', content_type: 'application/pdf', size: 100 })
    assert.equal(res.status, 503)
    assert.equal(res.body.error, 'storage_not_configured')
    assert.equal((await boss.get(`/admin/courses/${draftId}/files/documents/${name}`)).status, 503)
  } finally {
    process.env.SUPABASE_SECRET_KEY = key
  }

  // A wrong key: Storage refuses, the API answers 502 and says nothing about the key.
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_wrong'
  try {
    const res = await boss.get(`/admin/courses/${draftId}/files/documents/${name}`)
    assert.equal(res.status, 502)
    assert.ok(!res.text.includes('sb_secret'))
  } finally {
    process.env.SUPABASE_SECRET_KEY = key
  }
})
