// All learner calls (/api/*). Endpoints: architecture.md section 7.2.
import { apiRequest } from './client.ts'

export type Health = { ok: boolean; db: boolean; testSignin: boolean }
// Points and ranks (architecture.md 9.11). The V1 fields beside the V2 ones
// stay until P9; the screens use the V2 ones (P6).
export type Rank = { name: string; min: number }
export type MyPoints = { total: number; last_7_days: number; rank: Rank; next_rank: Rank | null }

export type Me = { id: string; email: string; full_name: string | null; role: 'learner' | 'admin'; points: MyPoints }

export type EnrollmentStatus = 'enrolled' | 'videos_done' | 'assessment_in_progress' | 'completed'

export type CourseListItem = {
  id: string
  title: string
  description: string | null
  status: 'published' | 'archived' | 'draft'
  due_at: string | null
  video_count: number
  total_seconds: number
  question_count: number
  has_cover: boolean
  item_count: number
  level_count: number
  points_available: number
  enrollment: null | {
    status: EnrollmentStatus
    source: 'self' | 'admin'
    enrolled_at: string
    completed_at: string | null
    score_pct: number | null
    videos_completed: number
    started: boolean
    progress_pct: number
    levels_total: number
    levels_passed: number
    levels_cleared: number
    levels_first_time: number // modules whose every quiz question was right at its first check
    items_done: number
    points_earned: number
    // The first item that is open and not done (null: none open right now).
    next_item: { id: string; kind: ItemKind; title: string; level_id: string; video_id: string | null } | null
  }
}

export type ItemKind = 'video' | 'slides' | 'document' | 'reading' | 'link'

// An item in a module, in order (9.9).
export type CourseItem = {
  id: string
  level_id: string
  position: number
  kind: ItemKind
  title: string
  done: boolean
  unlocked: boolean
  points: number
  duration_seconds: number | null
  video: null | { id: string; youtube_video_id: string; watched_pct: number; resume_position_seconds: number }
}

export type AssessmentState = 'not_enrolled' | 'locked' | 'available' | 'in_progress' | 'completed' | 'closed'

export type CoursePage = {
  id: string
  title: string
  description: string | null
  status: 'published' | 'archived' | 'draft'
  due_at: string | null
  past_due: boolean
  has_cover: boolean
  enrollment: null | { status: EnrollmentStatus; score_pct: number | null; completed_at: string | null }
  points: { earned: number; available: number }
  videos: {
    id: string
    level_id: string
    position: number
    title: string
    youtube_video_id: string
    duration_seconds: number
    watched_pct: number
    completed: boolean
    locked: boolean
    resume_position_seconds: number
  }[]
  levels: CourseLevel[]
  assessment: { state: AssessmentState; question_count: number; attempt_id: string | null; score_pct: number | null }
}

// A level (a "Module" on screen) on the course path (architecture.md 9.8):
// its items, then its quiz.
export type CourseLevel = {
  id: string
  position: number
  title: string
  goal: string | null
  video_ids: string[]
  unlocked: boolean
  passed: boolean
  cleared: boolean
  points: { earned: number; available: number }
  items: CourseItem[]
  quiz: { question_count: number; solved_count: number; unlocked: boolean; passed: boolean; cleared: boolean; tries: number }
}

export const getHealth = () => apiRequest<Health>('/health')
export const getMe = () => apiRequest<Me>('/me')
export const listMyCourses = () => apiRequest<{ courses: CourseListItem[] }>('/courses')
export const getCoursePage = (id: string) => apiRequest<CoursePage>(`/courses/${id}`)
export const enroll = (id: string) => apiRequest<CoursePage>(`/courses/${id}/enroll`, { method: 'POST' })

export type VideoProgress = {
  watched_segments: number
  total_segments: number
  completed: boolean
  last_position_seconds: number
  watched_pct: number
  points_earned: number // non-zero only on the report that completed the video
}

// keepalive lets the last report finish when the page is being closed.
export const reportProgress = (videoId: string, segments: number[], position: number, keepalive = false) =>
  apiRequest<VideoProgress>(`/videos/${videoId}/progress`, {
    method: 'POST',
    body: JSON.stringify({ segments, position }),
    keepalive,
  })

// Items that are not videos (9.9): open, then Mark as done. After the due
// date, or once the course is archived, an item opens read-only.
export type OpenedItem =
  | { kind: 'slides' | 'document' | 'link'; url: string; done: boolean; read_only: boolean }
  | { kind: 'reading'; body: string; done: boolean; read_only: boolean }

export const openItem = (lessonId: string) => apiRequest<OpenedItem>(`/lessons/${lessonId}/open`, { method: 'POST' })
export const markItemDone = (lessonId: string) =>
  apiRequest<{ done: true; points_earned: number }>(`/lessons/${lessonId}/done`, { method: 'POST' })

export const reportVideoError = (videoId: string, code: number) =>
  apiRequest<{ ok: true }>(`/videos/${videoId}/error`, { method: 'POST', body: JSON.stringify({ code }) })

// The final test. Questions come without the answer key in any form (9.10);
// after submitting, only the score and the points come back.
export type QuestionType = 'single' | 'multiple' | 'true_false' | 'scenario' | 'matching' | 'ordering' | 'fill_blank'

export type AttemptQuestion = {
  id: string
  position: number
  text: string
  type: QuestionType
  // Choice types: the options; matching: the left items; ordering: the steps,
  // shuffled; fill_blank: none.
  options: { id: string; text: string }[]
  choices?: string[] // matching: the right-hand texts, shuffled, not linked to ids
}

// The answer for match pairs, order the steps and fill the blank (9.10).
export type QuestionResponse =
  | { pairs: { option_id: string; match_text: string }[] }
  | { order: string[] }
  | { text: string }

export type Attempt =
  | { id: string; course_id: string; course_title: string; due_at: string | null; status: 'submitted'; score_pct: number }
  | {
      id: string
      course_id: string
      course_title: string
      due_at: string | null
      status: 'in_progress'
      questions: AttemptQuestion[]
      answers: { question_id: string; selected_option_ids: string[]; response: QuestionResponse | null }[]
    }

// selected_option_ids for the choice types, response for the others.
export type AnswerInput = { question_id: string; selected_option_ids?: string[]; response?: QuestionResponse | null }

export const startAttempt = (courseId: string) =>
  apiRequest<{ attempt_id: string }>(`/courses/${courseId}/attempt`, { method: 'POST' })
export const getAttempt = (id: string) => apiRequest<Attempt>(`/attempts/${id}`)
export const saveAnswer = (id: string, answer: AnswerInput) =>
  apiRequest<{ ok: true }>(`/attempts/${id}/answers`, { method: 'PUT', body: JSON.stringify(answer) })
export const submitAttempt = (id: string, answers: AnswerInput[]) =>
  apiRequest<{ score_pct: number; points_earned: number }>(`/attempts/${id}/submit`, { method: 'POST', body: JSON.stringify({ answers }) })

// Module (level) quizzes: no answer key comes back. Questions come in an order
// fixed per learner; once the module is cleared the quiz is practice.
export type LevelQuiz = {
  level: { id: string; position: number; title: string; goal: string | null }
  course: { id: string; title: string }
  next_level: { id: string; title: string } | null
  questions: (AttemptQuestion & { solved: boolean })[]
  tries: number
  passed: boolean
  cleared: boolean
  practice: boolean
}

// One question checked (9.8). parts marks only the learner's own answer:
// multiple { selected: { [option_id]: boolean }, missed }, matching
// { [option_id]: boolean }, ordering one boolean per position; else null.
export type QuizCheckParts =
  | { selected: Record<string, boolean>; missed: boolean }
  | Record<string, boolean>
  | boolean[]
  | null

export type QuizCheck = {
  correct: boolean
  parts: QuizCheckParts
  points_earned: number
  module_cleared: boolean
  practice: boolean
}

export const checkQuizQuestion = (
  levelId: string,
  questionId: string,
  response: { selected_option_ids: string[] } | QuestionResponse,
) =>
  apiRequest<QuizCheck>(`/levels/${levelId}/quiz/check`, {
    method: 'POST',
    body: JSON.stringify({ question_id: questionId, response }),
  })

export type LevelQuizResult = {
  correct_count: number
  question_count: number
  score_pct: number
  passed: boolean
  wrong_question_ids: string[]
}

export const getLevelQuiz = (levelId: string) => apiRequest<LevelQuiz>(`/levels/${levelId}/quiz`)
export const submitLevelQuiz = (levelId: string, answers: AnswerInput[]) =>
  apiRequest<LevelQuizResult>(`/levels/${levelId}/quiz`, { method: 'POST', body: JSON.stringify({ answers }) })
