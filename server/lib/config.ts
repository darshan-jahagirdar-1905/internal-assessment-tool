// Server settings read from environment variables (architecture.md section 2).
// Values are read on each call so tests and local runs can change them.

export function allowedEmailDomains(): string[] {
  return (process.env.ALLOWED_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
}

// Test sign-in (section 4.2): needs TEST_SIGNIN=on and a deployment that is
// not production. VERCEL_ENV is unset when running locally.
export function testSigninEnabled(): boolean {
  return process.env.TEST_SIGNIN === 'on' && process.env.VERCEL_ENV !== 'production'
}

// Supabase Storage (architecture.md 6.3, 9.12): the project URL and a secret
// API key, used only on the server to create signed URLs. Null when either is
// missing, so the file routes can answer "not configured" instead of failing.
export function storageSettings(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  const key = (process.env.SUPABASE_SECRET_KEY ?? '').trim()
  return url && key ? { url, key } : null
}
