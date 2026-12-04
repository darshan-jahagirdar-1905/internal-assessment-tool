import { randomUUID } from 'node:crypto'
import { storageSettings } from './config.js'
import { HttpError } from './http.js'

// Supabase Storage through its REST API with fetch (architecture.md 6.3, 9.12).
// The buckets are private with no policies; the browser only ever gets a
// short-lived signed URL for one file, made here after the route has checked
// the user. The secret key never leaves the server.

const MB = 1024 * 1024

// Allowed types and sizes per bucket (6.3). The same limits are set on each
// bucket in Supabase, so Storage refuses anything else too.
export const BUCKETS = {
  covers: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }, maxBytes: 5 * MB },
  documents: { types: { 'application/pdf': 'pdf' }, maxBytes: 5 * MB },
  slides: { types: { 'application/pdf': 'pdf' }, maxBytes: 15 * MB },
} as const satisfies Record<string, { types: Record<string, string>; maxBytes: number }>

export type Bucket = keyof typeof BUCKETS

export function isBucket(value: string): value is Bucket {
  return Object.hasOwn(BUCKETS, value)
}

// How long a signed read URL works (9.12: "about 10 minutes"). Signed upload
// URLs last as long as Storage gives them (2 hours, fixed by Supabase); each
// one can write only the single path the API picked.
export const READ_URL_SECONDS = 600

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const OBJECT_NAME = new RegExp(`^${UUID}\\.(jpg|png|webp|pdf)$`)

// An object name the API could have picked: "<uuid>.<ext>", with an extension
// that bucket accepts. Anything else (slashes, "..", other names) is refused.
export function isObjectName(bucket: Bucket, name: string): boolean {
  const match = OBJECT_NAME.exec(name)
  return match !== null && (Object.values(BUCKETS[bucket].types) as string[]).includes(match[1])
}

// A stored cover path as the API picks it: "<course id>/<uuid>.<ext>". A
// copied course keeps the original's path, so the course id may differ.
const COVER_PATH = new RegExp(`^${UUID}/${UUID}\\.(jpg|png|webp)$`)
export function isCoverPath(path: string): boolean {
  return COVER_PATH.test(path)
}

// A stored slides or document path, picked the same way: "<course id>/<uuid>.pdf".
const PDF_PATH = new RegExp(`^${UUID}/${UUID}\\.pdf$`)
export function isPdfPath(path: string): boolean {
  return PDF_PATH.test(path)
}

// Checks the type and size against 6.3 and picks the object path
// "<course id>/<random uuid>.<ext>" (never the uploader's file name).
export function newObjectPath(bucket: Bucket, courseId: string, contentType: string, size: number): string {
  const rules = BUCKETS[bucket]
  const ext = (rules.types as Record<string, string>)[contentType.toLowerCase()]
  if (!ext) throw new HttpError(422, 'file_type_not_allowed', { allowed: Object.keys(rules.types) })
  if (size > rules.maxBytes) throw new HttpError(422, 'file_too_large', { max_bytes: rules.maxBytes })
  return `${courseId}/${randomUUID()}.${ext}`
}

function settings() {
  const s = storageSettings()
  if (!s) throw new HttpError(503, 'storage_not_configured')
  return s
}

function objectUrl(base: string, kind: 'sign' | 'upload/sign', bucket: Bucket, path: string): string {
  return `${base}/storage/v1/object/${kind}/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`
}

async function storagePost(url: string, key: string, body: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method: 'POST',
      // A secret key (sb_secret_...) goes only in apikey: it isn't a JWT, so it
      // must not be sent as a bearer token. Supabase's gateway turns it into
      // the service role for Storage.
      headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new HttpError(502, 'storage_failed')
  }
}

// The URL Storage returns is relative to /storage/v1; only accept one that
// points back at the same object.
function absolute(base: string, relative: unknown, expectedPrefix: string): string {
  if (typeof relative !== 'string' || !relative.startsWith(expectedPrefix)) throw new HttpError(502, 'storage_failed')
  return `${base}/storage/v1${relative}`
}

// A signed URL the browser can PUT the file to (9.12 step 3).
export async function signedUploadUrl(bucket: Bucket, path: string): Promise<string> {
  const { url, key } = settings()
  const res = await storagePost(objectUrl(url, 'upload/sign', bucket, path), key, {})
  if (!res.ok) {
    console.error(`storage upload sign failed: ${res.status}`)
    throw new HttpError(502, 'storage_failed')
  }
  const body = (await res.json().catch(() => ({}))) as { url?: unknown }
  return absolute(url, body.url, `/object/upload/sign/${bucket}/`)
}

// A signed URL to view one file for READ_URL_SECONDS. 404 when the file
// isn't there (for example, an upload that never finished).
export async function signedReadUrl(bucket: Bucket, path: string): Promise<string> {
  const { url, key } = settings()
  const res = await storagePost(objectUrl(url, 'sign', bucket, path), key, { expiresIn: READ_URL_SECONDS })
  if (res.status === 400 || res.status === 404) {
    // Storage answers 400 with "not_found" / "Object not found" for a missing file.
    const text = await res.text().catch(() => '')
    if (res.status === 404 || /not.?found/i.test(text)) throw new HttpError(404, 'not_found')
  }
  if (!res.ok) {
    console.error(`storage read sign failed: ${res.status}`)
    throw new HttpError(502, 'storage_failed')
  }
  const body = (await res.json().catch(() => ({}))) as { signedURL?: unknown }
  return absolute(url, body.signedURL, `/object/sign/${bucket}/`)
}
