import { Hono } from 'hono'
import { requireAdmin, type AppEnv } from '../lib/identity.js'
import { content } from './routes/content.js'
import { courses } from './routes/courses.js'
import { files } from './routes/files.js'
import { publish } from './routes/publish.js'
import { tracking } from './routes/tracking.js'
import { users } from './routes/users.js'
import { videos } from './routes/videos.js'

// Admin routes (/api/admin/*): a signed-in admin is required before any handler.
export const admin = new Hono<AppEnv>()
admin.use('*', requireAdmin)
admin.route('/', courses)
admin.route('/', content)
admin.route('/', publish)
admin.route('/', files)
admin.route('/', videos)
admin.route('/', tracking)
admin.route('/', users)
