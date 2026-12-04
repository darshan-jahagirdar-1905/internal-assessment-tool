// A stand-in for the Supabase Storage REST API (v2_execution_plan.md P4).
//
// The sandbox and CI can't reach Supabase, so the smoke tests answer Storage
// calls in this process, the way Storage does for the three private buckets
// (architecture.md 6.3):
// - POST /storage/v1/object/upload/sign/<bucket>/<path>  -> { url, token }
// - PUT  <that url>                                       -> stores the file, if the
//   bucket allows its type and size (the limits set on each bucket)
// - POST /storage/v1/object/sign/<bucket>/<path>          -> { signedURL }, or 400
//   "Object not found" when nothing is stored there
// - GET  <that signed url>                                -> the file
// Every call to the API (not the signed URLs) must carry the secret key in
// the apikey header, and no Authorization header.

export const STORAGE_URL = 'http://storage.smoke.test'
export const STORAGE_KEY = 'sb_secret_smoke-test-only'

const MB = 1024 * 1024
const LIMITS: Record<string, { types: string[]; maxBytes: number }> = {
  covers: { types: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 5 * MB },
  documents: { types: ['application/pdf'], maxBytes: 5 * MB },
  slides: { types: ['application/pdf'], maxBytes: 15 * MB },
}

type Stored = { type: string; body: Uint8Array }

export const storage = {
  objects: new Map<string, Stored>(), // "<bucket>/<path>"
  uploadTokens: new Map<string, string>(), // token -> "<bucket>/<path>"
  readTokens: new Map<string, { key: string; expiresAt: number }>(),
  calls: [] as { method: string; path: string; body: unknown }[],
  // Set to a status to make every API call fail (Storage down).
  failWith: null as number | null,
}

let tokenCounter = 0
function token(): string {
  tokenCounter += 1
  return `tok${tokenCounter}${Math.random().toString(36).slice(2)}`
}

function storageError(status: number, error: string, message: string): Response {
  return Response.json({ statusCode: String(status), error, message }, { status })
}

export async function answerStorage(href: string, init?: RequestInit): Promise<Response> {
  const url = new URL(href)
  const method = (init?.method ?? 'GET').toUpperCase()
  const p = decodeURIComponent(url.pathname)
  const headers = new Headers(init?.headers)

  // Signed URLs: no key, the token is the permission.
  const upload = /^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(p)
  if (upload && method === 'PUT') {
    const key = storage.uploadTokens.get(url.searchParams.get('token') ?? '')
    if (key !== `${upload[1]}/${upload[2]}`) return storageError(400, 'InvalidJWT', 'invalid signature')
    const limits = LIMITS[upload[1]]
    const type = headers.get('content-type') ?? ''
    const body = new Uint8Array(await new Response(init?.body).arrayBuffer())
    if (!limits.types.includes(type)) return storageError(415, 'invalid_mime_type', `mime type ${type} is not supported`)
    if (body.byteLength > limits.maxBytes) return storageError(413, 'Payload too large', 'The object exceeded the maximum allowed size')
    if (storage.objects.has(key)) return storageError(409, 'Duplicate', 'The resource already exists')
    storage.objects.set(key, { type, body })
    storage.uploadTokens.delete(url.searchParams.get('token') ?? '')
    return Response.json({ Key: key })
  }
  const read = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(p)
  if (read && method === 'GET') {
    const grant = storage.readTokens.get(url.searchParams.get('token') ?? '')
    const key = `${read[1]}/${read[2]}`
    if (!grant || grant.key !== key || grant.expiresAt < Date.now()) return storageError(400, 'InvalidJWT', 'invalid signature')
    const object = storage.objects.get(key)
    if (!object) return storageError(400, 'not_found', 'Object not found')
    return new Response(object.body, { headers: { 'content-type': object.type } })
  }

  // The API: needs the secret key.
  const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
  storage.calls.push({ method, path: p, body })
  // The secret key goes only in apikey; Supabase refuses an sb_ key as a bearer token.
  if (headers.get('apikey') !== STORAGE_KEY || headers.has('authorization')) {
    return storageError(403, 'Unauthorized', 'Invalid Compact JWS')
  }
  if (storage.failWith) return storageError(storage.failWith, 'internal', 'Storage is down')
  if (upload && method === 'POST') {
    if (!LIMITS[upload[1]]) return storageError(400, 'Bucket not found', 'Bucket not found')
    const t = token()
    storage.uploadTokens.set(t, `${upload[1]}/${upload[2]}`)
    return Response.json({ url: `/object/upload/sign/${upload[1]}/${upload[2]}?token=${t}`, token: t })
  }
  if (read && method === 'POST') {
    const key = `${read[1]}/${read[2]}`
    if (!storage.objects.has(key)) return storageError(400, 'not_found', 'Object not found')
    const t = token()
    const expiresIn = Number((body as { expiresIn?: unknown } | null)?.expiresIn)
    storage.readTokens.set(t, { key, expiresAt: Date.now() + expiresIn * 1000 })
    return Response.json({ signedURL: `/object/sign/${read[1]}/${read[2]}?token=${t}` })
  }
  return storageError(404, 'not_found', 'Route not found')
}
