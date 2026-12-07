// All admin calls (/api/admin/*). Endpoints: architecture.md section 7.3.
import { apiDownload, apiRequest } from './client.ts'

export const adminRequest = <T>(path: string, init?: RequestInit) => apiRequest<T>(`/admin${path}`, init)

export type CourseStatus = 'draft' | 'published' | 'archived'

export type CourseSummary = {
  id: string
  title: string
  status: CourseStatus
  pass_percentage: number
  due_at: string | null
  published_at: string | null
  created_at: string
  video_count: number
  question_count: number
  // V2 (P7)
  category: string
  build_step: number
  has_cover: boolean
  level_count: number
  item_count: number
  enrolled: number
  completed: number
  average_score: number | null
}

export type Video = { id?: string; position?: number; title: string; youtube_video_id: string; duration_seconds: number }
export type Option = { id?: string; position?: number; text: string; is_correct: boolean; match_text?: string | null }
export type QuestionType = 'single' | 'multiple'
export type Question = { id?: string; position?: number; text: string; type: QuestionTypeV2; points: number; options: Option[] }

export type Course = {
  id: string
  title: string
  description: string | null
  pass_percentage: number
  due_at: string | null
  status: CourseStatus
  published_at: string | null
  created_at: string
  // V2 (P7)
  category: string
  cover_path: string | null
  has_cover: boolean
  build_step: number
  videos: Video[]
  levels: CourseLevel[]
  /** The final test: questions with no level. */
  questions: Question[]
}

// A level of the course path (architecture.md 9.8): its videos and quiz questions.
// V2 adds the module's goal and items (P7); the V1 editor leaves them out.
export type CourseLevel = {
  id?: string; position?: number; title: string; videos: Video[]; questions: Question[]
  goal?: string | null; items?: AdminItem[]
}

export type CourseContent = { levels: CourseLevel[]; final_questions: Question[] }

export type CourseDetails = { title: string; description: string | null; pass_percentage: number; due_at: string | null }
export type VideoCheck =
  | { ok: true; youtubeId: string; title: string }
  | { ok: false; reason: 'bad_url' | 'not_embeddable' | 'not_found' | 'check_failed' }

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export type CoursesSummary = { published: number; drafts: number; learners: number; completions: number }
export const listCourses = () => adminRequest<{ summary: CoursesSummary; courses: CourseSummary[] }>('/courses')
export const getCourse = (id: string) => adminRequest<Course>(`/courses/${id}`)
export const createCourse = (details: CourseDetails) => adminRequest<Course>('/courses', json('POST', details))
export const updateCourse = (id: string, details: CourseDetails) => adminRequest<Course>(`/courses/${id}`, json('PUT', details))
const questionBody = ({ text, type, points, options }: Question) => ({
  text, type, points, options: options.map(({ text, is_correct }) => ({ text, is_correct })),
})
export const saveContent = (id: string, content: CourseContent) =>
  adminRequest<Course>(`/courses/${id}/content`, json('PUT', {
    levels: content.levels.map((l) => ({
      title: l.title,
      videos: l.videos.map(({ title, youtube_video_id, duration_seconds }) => ({ title, youtube_video_id, duration_seconds })),
      questions: l.questions.map(questionBody),
    })),
    final_questions: content.final_questions.map(questionBody),
  }))
export const publishCourse = (id: string) => adminRequest<Course>(`/courses/${id}/publish`, { method: 'POST' })
export const duplicateCourse = (id: string) => adminRequest<Course>(`/courses/${id}/duplicate`, { method: 'POST' })
export const archiveCourse = (id: string) => adminRequest<Course>(`/courses/${id}/archive`, { method: 'POST' })
export const setPassMark = (id: string, pass_percentage: number) =>
  adminRequest<Course>(`/courses/${id}/pass-mark`, json('PUT', { pass_percentage }))
export const checkVideo = (url: string) => adminRequest<VideoCheck>('/videos/check', json('POST', { url }))

// Assign, tracking, reports, stats, export, users (step C5). Pass/fail is
// worked out by the API from the current pass mark.
export type CourseHead = {
  id: string; title: string; status: CourseStatus; pass_percentage: number
  video_count: number; question_count: number; past_due: boolean
  item_count: number; level_count: number // V2 (P7)
}

export type EnrollmentStatus = 'enrolled' | 'videos_done' | 'assessment_in_progress' | 'completed'

export type TrackingRow = {
  id: string
  email: string
  full_name: string | null
  employee_code: string | null
  signed_in: boolean
  source: 'self' | 'admin'
  enrolled_at: string
  status: EnrollmentStatus
  completed_at: string | null
  videos_completed: number
  levels_passed: number
  levels_total: number
  // V2 (P7): items done, and modules cleared (quiz cleared and every item done).
  items_done: number
  items_total: number
  levels_cleared: number
  progress_pct: number
  score_pct: number | null
  passed: boolean | null
}

export type CourseStats = {
  course: CourseHead
  levels: {
    position: number; title: string; question_count: number; passed: number; tried: number; passed_first_try: number; avg_tries_to_pass: number | null
    // V2 (P7): learners who cleared it; % of first checks of its questions that were right.
    id: string; cleared: number; first_time_pct: number | null
  }[]
  // V2 (P7): each module-quiz question's first checks.
  level_questions: {
    id: string; level_position: number; position: number; text: string; type: QuestionTypeV2
    checked: number; right_first_time: number; first_time_pct: number | null
  }[]
  enrolled: number
  videos_done: number
  items_done: number
  completed: number
  passed: number
  pass_rate: number | null
  average_score: number | null
  questions: {
    id: string; position: number; text: string; type: QuestionTypeV2; answered: number; correct: number; pct_correct: number | null
    avg_credit_pct: number | null // V2: average share of the points earned (partial credit)
  }[]
}

export type AssignResult = {
  enrolled: number
  already_enrolled: number
  rejected: { input: string; reason: 'invalid' | 'domain' }[]
}

export type EnrollmentReport = {
  course: CourseHead
  enrollment: TrackingRow
  videos: {
    id: string; position: number; title: string; duration_seconds: number
    watched_segments: number; total_segments: number; watched_pct: number
    completed_at: string | null; last_reported_at: string | null
  }[]
  // V2 (P7): each item's opened and done dates.
  items: {
    id: string; level_id: string; level_position: number; position: number; kind: ItemKind; title: string
    opened_at: string | null; done_at: string | null
  }[]
  levels: {
    id: string; position: number; title: string; question_count: number
    tries: number; passed: boolean | null; passed_at: string | null; first_try_correct: number | null
    // V2 (P7)
    cleared: boolean; cleared_at: string | null
    questions: { id: string; position: number; text: string; type: QuestionTypeV2; checks: number; solved: boolean; right_first_time: boolean }[]
  }[]
  attempts: {
    id: string; attempt_no: number; status: 'in_progress' | 'submitted'; submit_reason: 'learner' | 'due_date' | null
    started_at: string; submitted_at: string | null
    score_points: number | null; max_points: number | null; score_pct: number | null; passed: boolean | null
    answers: {
      question_id: string; position: number; text: string; type: QuestionTypeV2; points: number
      is_correct: boolean | null; points_awarded: number | null
      credit: number | null // V2: 0..1
      response: unknown // V2: { pairs } / { order } / { text }
      options: { id: string; position: number; text: string; is_correct: boolean; match_text: string | null; selected: boolean }[]
    }[]
  }[]
}

export type AdminUser = {
  id: string; email: string; full_name: string | null; role: 'learner' | 'admin'
  employee_code: string | null; first_signed_in_at: string | null; created_at: string; enrollments: number
}

export const assignByEmail = (id: string, emails: string[]) =>
  adminRequest<AssignResult>(`/courses/${id}/assign`, json('POST', { emails }))
export const getTracking = (id: string) =>
  adminRequest<{ course: CourseHead; enrollments: TrackingRow[] }>(`/courses/${id}/tracking`)
export const getStats = (id: string) => adminRequest<CourseStats>(`/courses/${id}/stats`)
export const getEnrollmentReport = (id: string) => adminRequest<EnrollmentReport>(`/enrollments/${id}/report`)
export const downloadExport = (id: string) => apiDownload(`/admin/courses/${id}/export`)
export const listUsers = (q: string) => adminRequest<{ users: AdminUser[] }>(`/users?q=${encodeURIComponent(q)}`)
export const setUserRole = (id: string, role: 'learner' | 'admin') =>
  adminRequest<AdminUser>(`/users/${id}/role`, json('PUT', { role }))

// --- V2 course builder (P7 API; the screens use it from P8) -------------------
// architecture.md 7.3, 9.9, 9.10, 9.12, 9.13.

export type ItemKind = 'video' | 'slides' | 'document' | 'reading' | 'link'
export type QuestionTypeV2 = QuestionType | 'true_false' | 'scenario' | 'matching' | 'ordering' | 'fill_blank'

// An item as GET /courses/:id returns it.
export type AdminItem = {
  id: string; level_id: string; position: number; kind: ItemKind; title: string
  video: { id: string; youtube_video_id: string; duration_seconds: number } | null
  file_path: string | null; url: string | null; body: string | null
}

// What the builder saves (PUT /courses/:id/content, V2 shape).
export type ItemInput =
  | { kind: 'video'; title: string; youtube_video_id: string; duration_seconds: number }
  | { kind: 'slides' | 'document'; title: string; file_path: string }
  | { kind: 'reading'; title: string; body: string }
  | { kind: 'link'; title: string; url: string }
// Options per type: choices with is_correct; match pairs with match_text;
// steps in the correct order; accepted blanks (text only); true/false: True and False.
export type OptionInput = { text: string; is_correct?: boolean; match_text?: string | null }
export type QuestionInput = { type: QuestionTypeV2; text: string; points?: number; options: OptionInput[] }
export type ModuleInput = { title: string; goal: string | null; items: ItemInput[]; questions: QuestionInput[] }
export type ModulesContent = { modules: ModuleInput[]; final_questions: QuestionInput[] }

// PUT /courses/:id: only the fields sent change; build_step never goes down.
export type CourseDetailsV2 = Partial<CourseDetails> & {
  category?: 'communication'; cover_path?: string | null; build_step?: 1 | 2 | 3 | 4
}

// One reason a V2 course can't be published, and where to fix it (422 cannot_publish details).
export type PublishProblem = { message: string; step: 2 | 3; level_id: string | null; item_id: string | null; question_id: string | null }

export type FileBucket = 'covers' | 'documents' | 'slides'
export type UploadLink = { bucket: FileBucket; path: string; upload_url: string }

// GET /courses/:id/preview: the learner view (7.2), all unlocked, no answer key.
export type PreviewQuestion = { id: string; position: number; text: string; type: QuestionTypeV2; options: { id: string; text: string }[]; choices?: string[] }
export type PreviewItem = {
  id: string; level_id: string; position: number; kind: ItemKind; title: string; done: false; unlocked: true; points: number
  duration_seconds: number | null
  video: { id: string; youtube_video_id: string; watched_pct: number; resume_position_seconds: number } | null
  body: string | null; url: string | null; file_url: string | null
}
export type CoursePreview = {
  id: string; title: string; description: string | null; status: CourseStatus; due_at: string | null; has_cover: boolean
  points: { earned: number; available: number }
  levels: {
    id: string; position: number; title: string; goal: string | null; unlocked: true; cleared: false
    points: { earned: number; available: number }
    items: PreviewItem[]
    quiz: { question_count: number; solved_count: number; unlocked: boolean; cleared: false; questions: PreviewQuestion[] }
  }[]
  assessment: { state: 'available'; question_count: number; questions: PreviewQuestion[] }
}

export const createCourseV2 = (title: string, outline?: string[]) =>
  adminRequest<Course>('/courses', json('POST', { title, outline }))
export const updateCourseV2 = (id: string, details: CourseDetailsV2) =>
  adminRequest<Course>(`/courses/${id}`, json('PUT', details))
export const saveModules = (id: string, content: ModulesContent) =>
  adminRequest<Course>(`/courses/${id}/content`, json('PUT', content))
export const getPreview = (id: string) => adminRequest<CoursePreview>(`/courses/${id}/preview`)
export const requestUpload = (id: string, bucket: FileBucket, content_type: string, size: number) =>
  adminRequest<UploadLink>(`/courses/${id}/files`, json('POST', { bucket, content_type, size }))
// Where the builder opens a course file (redirects to a short-lived signed
// URL). A copied course opens the files it shares through its own id.
export const fileViewUrl = (courseId: string, bucket: FileBucket, path: string) =>
  `/api/admin/courses/${courseId}/files/${bucket}/${path.split('/').pop()}`
export const coverUrl = (courseId: string) => `/api/admin/courses/${courseId}/cover`

// GET /courses/:id/publish-check: the publish checks without publishing (P8),
// for the builder's Review & publish step.
export type PublishCheck = { checks: 'v2'; problems: PublishProblem[] } | { checks: 'v1'; problems: string[] }
export const getPublishCheck = (id: string) => adminRequest<PublishCheck>(`/courses/${id}/publish-check`)

// Uploads a file straight to Storage through a one-time signed link (9.12),
// then returns its path for the course (cover_path) or an item (file_path).
export async function uploadFile(courseId: string, bucket: FileBucket, file: Blob, contentType: string): Promise<string> {
  const link = await requestUpload(courseId, bucket, contentType, file.size)
  const res = await fetch(link.upload_url, { method: 'PUT', headers: { 'Content-Type': contentType, 'x-upsert': 'false' }, body: file })
  if (!res.ok) throw new Error(`upload_failed_${res.status}`)
  return link.path
}
