import { Hono } from 'hono'
import { z } from 'zod'
import { logActivity } from '../../lib/activity.js'
import { sql } from '../../lib/db.js'
import { HttpError, parseBody, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { courseAvailable, itemPoints, moduleAvailable, pointValues } from '../../lib/points.js'
import { isCoverPath } from '../../lib/storage.js'
import { learnerQuestions } from '../../learner/questions.js'
import { itemBucket, loadCourse, lockCourse, lockDraft } from '../course.js'

// Admin courses (architecture.md sections 5, 7.3, 9.7 and 9.13): the list,
// creating a draft, its details, preview, duplicate, archive and the pass
// mark. The path is saved in content.ts and published in publish.ts.

const passPercentage = z.number().int().min(1).max(100)
const dueAt = z.iso.datetime({ offset: true }).nullable()

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  pass_percentage: passPercentage.default(70),
  due_at: dueAt.optional(),
  // "Paste an outline" (9.13): each non-empty line becomes an empty module.
  outline: z.array(z.string().max(200)).max(200).optional(),
})

// Every field is optional: one left out keeps its value (the V1 editor
// sends the first four, the V2 builder what its step changes).
const detailsSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  pass_percentage: passPercentage.optional(),
  due_at: dueAt.optional(),
  category: z.enum(['communication']).optional(),
  cover_path: z.string().max(200).nullable().optional(),
  build_step: z.number().int().min(1).max(4).optional(),
})

const passMarkSchema = z.object({ pass_percentage: passPercentage })

export const courses = new Hono<AppEnv>()

courses.get('/courses', async (c) => {
  const rows = await sql()`
    select c.id, c.title, c.status, c.category, c.build_step, c.cover_path is not null as has_cover,
      c.pass_percentage, c.due_at, c.published_at, c.created_at,
      (select count(*) from videos v where v.course_id = c.id)::int as video_count,
      (select count(*) from levels l where l.course_id = c.id)::int as level_count,
      (select count(*) from lessons l where l.course_id = c.id)::int as item_count,
      (select count(*) from questions q where q.course_id = c.id)::int as question_count,
      (select count(*) from enrollments e where e.course_id = c.id)::int as enrolled,
      (select count(*) from enrollments e where e.course_id = c.id and e.status = 'completed')::int as completed,
      (select round(avg(e.best_score_pct), 2)::float8 from enrollments e
        where e.course_id = c.id and e.best_score_pct is not null) as average_score
    from courses c
    order by case c.status when 'draft' then 0 when 'published' then 1 else 2 end, c.created_at desc`
  const [summary] = await sql()<{ published: number; drafts: number; learners: number; completions: number }[]>`
    select (select count(*) from courses where status = 'published')::int as published,
           (select count(*) from courses where status = 'draft')::int as drafts,
           (select count(distinct user_id) from enrollments)::int as learners,
           (select count(*) from enrollments where status = 'completed')::int as completions`
  return c.json({ summary, courses: rows })
})

courses.post('/courses', async (c) => {
  const body = await parseBody(c, createSchema)
  const outline = (body.outline ?? []).map((line) => line.trim()).filter(Boolean)
  if (outline.length > 20) throw new HttpError(422, 'too_many_modules', { max: 20 })
  const user = c.get('user')
  const id = await sql().begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into courses (title, description, pass_percentage, due_at, created_by)
      values (${body.title}, ${body.description ?? null}, ${body.pass_percentage},
              ${body.due_at ? new Date(body.due_at) : null}, ${user.id})
      returning id`
    const titles = outline.length > 0 ? outline : ['Module 1']
    for (const [i, title] of titles.entries()) {
      await tx`insert into levels (course_id, position, title) values (${row.id}, ${i + 1}, ${title})`
    }
    await logActivity(tx, { actorUserId: user.id, action: 'course.created', courseId: row.id })
    return row.id
  })
  return c.json(await loadCourse(sql(), id), 201)
})

courses.get('/courses/:id', async (c) => c.json(await loadCourse(sql(), uuidParam(c, 'id'))))

courses.put('/courses/:id', async (c) => {
  const id = uuidParam(c, 'id')
  const body = await parseBody(c, detailsSchema)
  await sql().begin(async (tx) => {
    const course = await lockDraft(tx, id)
    // A cover uploaded for this course, or the one it already has (a copied
    // course keeps the original's, 9.12).
    if (body.cover_path != null && !(isCoverPath(body.cover_path)
        && (body.cover_path.startsWith(`${id}/`) || body.cover_path === course.cover_path))) {
      throw new HttpError(422, 'file_not_in_course', { paths: [body.cover_path] })
    }
    const next = {
      title: body.title ?? course.title,
      description: body.description === undefined ? course.description : body.description,
      pass_percentage: body.pass_percentage ?? course.pass_percentage,
      due_at: body.due_at === undefined ? course.due_at : body.due_at && new Date(body.due_at),
      category: body.category ?? course.category,
      cover_path: body.cover_path === undefined ? course.cover_path : body.cover_path,
      // The furthest step reached: never goes down.
      build_step: Math.max(course.build_step, body.build_step ?? 1),
    }
    await tx`update courses set ${tx(next)} where id = ${id}`
  })
  return c.json(await loadCourse(sql(), id))
})

// The course as a learner would see it (7.2), for any status: everything
// unlocked, nothing done or recorded, and no answer key (the builder checks
// answers in the browser with its own copy of the key). Files open through
// the admin file route.
courses.get('/courses/:id/preview', async (c) => {
  const id = uuidParam(c, 'id')
  const course = await loadCourse(sql(), id)
  const values = await pointValues(sql())
  const levels = await Promise.all(course.levels.map(async (l) => {
    const items = l.items.map((i) => {
      const bucket = itemBucket(i.kind)
      return {
        id: i.id,
        level_id: l.id,
        position: i.position,
        kind: i.kind,
        title: i.title,
        done: false,
        unlocked: true,
        points: itemPoints(values, i.kind),
        duration_seconds: i.video?.duration_seconds ?? null,
        video: i.video
          ? { id: i.video.id, youtube_video_id: i.video.youtube_video_id, watched_pct: 0, resume_position_seconds: 0 }
          : null,
        body: i.body,
        url: i.url,
        file_url: bucket && i.file_path ? `/api/admin/courses/${id}/files/${bucket}/${i.file_path.split('/').pop()}` : null,
      }
    })
    return {
      id: l.id,
      position: l.position,
      title: l.title,
      goal: l.goal,
      unlocked: true,
      cleared: false,
      points: { earned: 0, available: moduleAvailable(values, items, l.questions.length) },
      items,
      quiz: {
        question_count: l.questions.length,
        solved_count: 0,
        unlocked: l.questions.length > 0,
        cleared: false,
        questions: await learnerQuestions(sql(), { levelId: l.id }),
      },
    }
  }))
  const allItems = levels.flatMap((l) => l.items)
  return c.json({
    id: course.id,
    title: course.title,
    description: course.description,
    status: course.status,
    due_at: course.due_at,
    has_cover: course.has_cover,
    points: {
      earned: 0,
      available: courseAvailable(values, {
        video_items: allItems.filter((i) => i.kind === 'video').length,
        other_items: allItems.filter((i) => i.kind !== 'video').length,
        quiz_questions: course.levels.reduce((n, l) => n + l.questions.length, 0),
        levels: course.levels.length,
      }),
    },
    levels,
    assessment: {
      state: 'available',
      question_count: course.questions.length,
      questions: await learnerQuestions(sql(), { finalTestOf: id }),
    },
  })
})

// Copy as a new draft (7.3, 9.7): details, cover, modules with goals, items
// of every kind (files are shared, not copied, 9.12) and questions with
// their answer keys.
courses.post('/courses/:id/duplicate', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  const newId = await sql().begin(async (tx) => {
    const source = await lockCourse(tx, id)
    const [copy] = await tx<{ id: string }[]>`
      insert into courses (title, description, pass_percentage, max_attempts, due_at, created_by, category, cover_path, build_step)
      values (${`${source.title} (copy)`.slice(0, 200)}, ${source.description}, ${source.pass_percentage},
              ${source.max_attempts}, ${source.due_at}, ${user.id}, ${source.category}, ${source.cover_path}, ${source.build_step})
      returning id`
    const levelMap = new Map((await tx<{ old_id: string; new_id: string }[]>`
      with src as (select id, position, title, goal from levels where course_id = ${id}),
      ins as (
        insert into levels (course_id, position, title, goal)
        select ${copy.id}, position, title, goal from src
        returning id, position)
      select src.id as old_id, ins.id as new_id from src join ins using (position)`).map((r) => [r.old_id, r.new_id]))
    const videoMap = new Map<string, string>()
    const videos = await tx<{ id: string; level_id: string; position: number; title: string; youtube_video_id: string; duration_seconds: number }[]>`
      select id, level_id, position, title, youtube_video_id, duration_seconds from videos where course_id = ${id}`
    for (const v of videos) {
      const [nv] = await tx<{ id: string }[]>`
        insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds)
        values (${copy.id}, ${levelMap.get(v.level_id)!}, ${v.position}, ${v.title}, ${v.youtube_video_id}, ${v.duration_seconds})
        returning id`
      videoMap.set(v.id, nv.id)
    }
    const lessons = await tx<{ level_id: string; position: number; kind: string; title: string; video_id: string | null; file_path: string | null; url: string | null; body: string | null }[]>`
      select level_id, position, kind, title, video_id, file_path, url, body from lessons where course_id = ${id}`
    for (const l of lessons) {
      await tx`
        insert into lessons (course_id, level_id, position, kind, title, video_id, file_path, url, body)
        values (${copy.id}, ${levelMap.get(l.level_id)!}, ${l.position}, ${l.kind}, ${l.title},
                ${l.video_id ? videoMap.get(l.video_id)! : null}, ${l.file_path}, ${l.url}, ${l.body})`
    }
    const questions = await tx<{ id: string; level_id: string | null; position: number; text: string; type: string; points: number }[]>`
      select id, level_id, position, text, type, points from questions where course_id = ${id} order by position`
    for (const q of questions) {
      const [nq] = await tx<{ id: string }[]>`
        insert into questions (course_id, level_id, position, text, type, points)
        values (${copy.id}, ${q.level_id ? levelMap.get(q.level_id)! : null}, ${q.position}, ${q.text}, ${q.type}, ${q.points})
        returning id`
      await tx`
        insert into options (question_id, position, text, is_correct, match_text)
        select ${nq.id}, position, text, is_correct, match_text from options where question_id = ${q.id}`
    }
    await logActivity(tx, { actorUserId: user.id, action: 'course.duplicated', courseId: copy.id, details: { from_course_id: id } })
    return copy.id
  })
  return c.json(await loadCourse(sql(), newId), 201)
})

courses.post('/courses/:id/archive', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  await sql().begin(async (tx) => {
    const course = await lockCourse(tx, id)
    if (course.status === 'archived') throw new HttpError(409, 'already_archived')
    await tx`update courses set status = 'archived' where id = ${id}`
    await logActivity(tx, { actorUserId: user.id, action: 'course.archived', courseId: id })
  })
  return c.json(await loadCourse(sql(), id))
})

// The pass mark can change at any time; pass/fail is computed from it (9.3).
courses.put('/courses/:id/pass-mark', async (c) => {
  const id = uuidParam(c, 'id')
  const body = await parseBody(c, passMarkSchema)
  const user = c.get('user')
  await sql().begin(async (tx) => {
    const course = await lockCourse(tx, id)
    if (course.pass_percentage === body.pass_percentage) return
    await tx`update courses set pass_percentage = ${body.pass_percentage} where id = ${id}`
    await logActivity(tx, {
      actorUserId: user.id,
      action: 'course.pass_mark_changed',
      courseId: id,
      details: { from: course.pass_percentage, to: body.pass_percentage },
    })
  })
  return c.json(await loadCourse(sql(), id))
})
