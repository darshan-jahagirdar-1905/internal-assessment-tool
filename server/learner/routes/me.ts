import { Hono } from 'hono'
import { sql } from '../../lib/db.js'
import type { AppEnv } from '../../lib/identity.js'
import { myPoints } from '../../lib/points.js'

// The signed-in user, with their points and rank (architecture.md 7.2, 9.11).
export const me = new Hono<AppEnv>().get('/me', async (c) => {
  const { id, email, full_name, role } = c.get('user')
  return c.json({ id, email, full_name, role, points: await myPoints(sql(), id) })
})
