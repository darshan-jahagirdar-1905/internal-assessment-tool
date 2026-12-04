import type postgres from 'postgres'
import { HttpError } from '../lib/http.js'

// Shared by the admin course routes (architecture.md 7.3): locking a course,
// and the course as the builder sees it, answer keys included.

export type Tx = postgres.TransactionSql
type Db = postgres.Sql | Tx

export type CourseRow = {
  id: string
  title: string
  description: string | null
  pass_percentage: number
  max_attempts: number
  due_at: Date | null
  status: 'draft' | 'published' | 'archived'
  published_at: Date | null
  created_at: Date
  category: string
  cover_path: string | null
  build_step: number
}

export async function lockCourse(tx: Tx, id: string): Promise<CourseRow> {
  const [course] = await tx<CourseRow[]>`
    select id, title, description, pass_percentage, max_attempts, due_at, status, published_at, created_at,
           category, cover_path, build_step
    from courses where id = ${id} for update`
  if (!course) throw new HttpError(404, 'not_found')
  return course
}

export async function lockDraft(tx: Tx, id: string): Promise<CourseRow> {
  const course = await lockCourse(tx, id)
  if (course.status !== 'draft') throw new HttpError(409, 'not_draft')
  return course
}

// Which bucket holds a slides or document item's PDF (6.3).
export function itemBucket(kind: string): 'slides' | 'documents' | null {
  if (kind === 'slides') return 'slides'
  if (kind === 'document') return 'documents'
  return null
}

type OptionOut = { id: string; position: number; text: string; is_correct: boolean; match_text: string | null }
export type QuestionOut = {
  id: string; level_id: string | null; position: number; text: string; type: string; points: number; options: OptionOut[]
}
type ItemOut = {
  id: string; level_id: string; position: number; kind: string; title: string
  video: { id: string; youtube_video_id: string; duration_seconds: number } | null
  file_path: string | null; url: string | null; body: string | null
}

// The course with its modules (levels) in order, each with its goal, items
// and quiz questions, and the final test; options carry the answer key
// (is_correct, match_text). The V1 fields (videos, levels[].videos) stay
// beside the V2 ones until P9: the V1 editor reads them.
export async function loadCourse(db: Db, id: string) {
  const [course] = await db<CourseRow[]>`
    select id, title, description, pass_percentage, max_attempts, due_at, status, published_at, created_at,
           category, cover_path, build_step
    from courses where id = ${id}`
  if (!course) throw new HttpError(404, 'not_found')
  const videos = await db<{ id: string; level_id: string; position: number; title: string; youtube_video_id: string; duration_seconds: number }[]>`
    select id, level_id, position, title, youtube_video_id, duration_seconds
    from videos where course_id = ${id} order by position`
  const allQuestions = await db<QuestionOut[]>`
    select q.id, q.level_id, q.position, q.text, q.type, q.points,
           coalesce(json_agg(json_build_object('id', o.id, 'position', o.position, 'text', o.text,
                                               'is_correct', o.is_correct, 'match_text', o.match_text)
                    order by o.position) filter (where o.id is not null), '[]') as options
    from questions q left join options o on o.question_id = q.id
    where q.course_id = ${id}
    group by q.id order by q.position`
  const levelRows = await db<{ id: string; position: number; title: string; goal: string | null }[]>`
    select id, position, title, goal from levels where course_id = ${id} order by position`
  const items = await db<ItemOut[]>`
    select l.id, l.level_id, l.position, l.kind, l.title,
      case when v.id is null then null else json_build_object(
        'id', v.id, 'youtube_video_id', v.youtube_video_id, 'duration_seconds', v.duration_seconds) end as video,
      l.file_path, l.url, l.body
    from lessons l left join videos v on v.id = l.video_id
    where l.course_id = ${id} order by l.position`
  const withoutLevel = ({ id, position, title, youtube_video_id, duration_seconds }: (typeof videos)[number]) =>
    ({ id, position, title, youtube_video_id, duration_seconds })
  const levels = levelRows.map((l) => ({
    ...l,
    videos: videos.filter((v) => v.level_id === l.id).map(withoutLevel),
    items: items.filter((i) => i.level_id === l.id),
    questions: allQuestions.filter((q) => q.level_id === l.id),
  }))
  return {
    ...course,
    has_cover: course.cover_path !== null,
    videos: videos.map(withoutLevel),
    levels,
    // `questions` = the final test (questions with no level).
    questions: allQuestions.filter((q) => q.level_id === null),
  }
}

export type AdminCourse = Awaited<ReturnType<typeof loadCourse>>
