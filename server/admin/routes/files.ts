import { Hono } from 'hono'
import { z } from 'zod'
import { logActivity } from '../../lib/activity.js'
import { sql } from '../../lib/db.js'
import { HttpError, parseBody, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { isBucket, isCoverPath, isObjectName, isPdfPath, newObjectPath, signedReadUrl, signedUploadUrl, type Bucket } from '../../lib/storage.js'

// Course files for the builder (architecture.md 7.3, 9.12): upload links for
// draft courses, and signed links to view a course's files and cover.
// Admin-only: the admin check runs in ../index.ts before any of these.

export const files = new Hono<AppEnv>()

const uploadSchema = z.object({
  bucket: z.enum(['covers', 'documents', 'slides']),
  content_type: z.string().trim().min(1).max(100),
  size: z.number().int().min(1),
})

async function courseRow(id: string) {
  const [course] = await sql()<{ status: string; cover_path: string | null }[]>`
    select status, cover_path from courses where id = ${id}`
  if (!course) throw new HttpError(404, 'not_found')
  return course
}

// The object path for <name>: a file the course refers to (its cover or an
// item's PDF, which for a copied course sits under the original course's
// folder, 9.12), or else one uploaded for this course, "<course id>/<name>".
// Names are random uuids, so a name matches at most one referenced file.
async function filePath(id: string, coverPath: string | null, bucket: Bucket, name: string): Promise<string> {
  const referenced = bucket === 'covers'
    ? (coverPath && isCoverPath(coverPath) ? [coverPath] : [])
    : (await sql()<{ file_path: string }[]>`
        select file_path from lessons
        where course_id = ${id} and kind = ${bucket === 'slides' ? 'slides' : 'document'} and file_path is not null`)
        .map((r) => r.file_path).filter(isPdfPath)
  return referenced.find((p) => p.endsWith(`/${name}`)) ?? `${id}/${name}`
}

// Step 1–2 of an upload (9.12): check the draft, the type and the size, pick
// the path and hand back a signed upload URL for that one path.
files.post('/courses/:id/files', async (c) => {
  const id = uuidParam(c, 'id')
  const body = await parseBody(c, uploadSchema)
  const course = await courseRow(id)
  if (course.status !== 'draft') throw new HttpError(409, 'not_draft')
  const path = newObjectPath(body.bucket, id, body.content_type, body.size)
  const uploadUrl = await signedUploadUrl(body.bucket, path)
  await logActivity(sql(), {
    actorUserId: c.get('user').id,
    action: 'file.upload_started',
    courseId: id,
    details: { bucket: body.bucket, path, content_type: body.content_type.toLowerCase(), size: body.size },
  })
  return c.json({ bucket: body.bucket, path, upload_url: uploadUrl }, 201)
})

// View one of the course's files: a redirect to a short-lived signed URL.
// Drafts included (the builder and the preview use it), and files a copied
// course shares with the course it was copied from.
files.get('/courses/:id/files/:bucket/:name', async (c) => {
  const id = uuidParam(c, 'id')
  const bucket = c.req.param('bucket')
  const name = c.req.param('name')
  if (!isBucket(bucket) || !isObjectName(bucket, name)) throw new HttpError(404, 'not_found')
  const course = await courseRow(id)
  const url = await signedReadUrl(bucket, await filePath(id, course.cover_path, bucket, name))
  c.header('cache-control', 'no-store')
  return c.redirect(url, 302)
})

files.get('/courses/:id/cover', async (c) => {
  const id = uuidParam(c, 'id')
  const course = await courseRow(id)
  if (!course.cover_path || !isCoverPath(course.cover_path)) throw new HttpError(404, 'not_found')
  const url = await signedReadUrl('covers', course.cover_path)
  c.header('cache-control', 'no-store')
  return c.redirect(url, 302)
})
