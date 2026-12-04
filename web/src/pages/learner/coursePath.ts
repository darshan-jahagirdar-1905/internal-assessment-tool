import type { CourseItem, CourseLevel, CoursePage, ItemKind } from '../../api/learnerApi.ts'
import { formatDuration } from '../../lib/youtube.ts'

// Where things live on the course path (architecture.md 8, 9.8, 9.9): each
// module's items in order, then its quiz; the final test after every module.

export const coursePath = (courseId: string) => `/courses/${courseId}`
export const quizPath = (courseId: string, levelId: string) => `/courses/${courseId}/levels/${levelId}/quiz`
export const testPath = (courseId: string) => `/courses/${courseId}/assessment`

// Videos keep their own page (the player); every other item uses the item page.
export function itemPath(courseId: string, item: CourseItem): string {
  return item.kind === 'video' && item.video
    ? `/courses/${courseId}/videos/${item.video.id}`
    : `/courses/${courseId}/items/${item.id}`
}

export const KIND_LABEL: Record<ItemKind, string> = {
  video: 'Video',
  slides: 'Slides',
  document: 'Document',
  reading: 'Reading',
  link: 'Link',
}

// "Video · 4:05" or "Reading".
export function itemMeta(item: CourseItem): string {
  return item.kind === 'video' && item.duration_seconds
    ? `${KIND_LABEL.video} · ${formatDuration(item.duration_seconds)}`
    : KIND_LABEL[item.kind]
}

// A module is done when its quiz is cleared and every item in it is done. (A
// module with no quiz counts as cleared in the database from the start: V1
// courses made before levels have one, so its items still have to be done.)
export function moduleDone(level: CourseLevel): boolean {
  return level.cleared && level.items.every((i) => i.done)
}

export type Step =
  | { kind: 'item'; level: CourseLevel; item: CourseItem; to: string }
  | { kind: 'quiz'; level: CourseLevel; to: string }
  | { kind: 'test'; to: string }

// What the learner should do now: the first module not cleared gives its
// first item not done, else its quiz; once every module is cleared, the final
// test while it can be taken. Null when nothing is open (not enrolled,
// waiting on a locked step, or the course is finished).
export function currentStep(course: CoursePage): Step | null {
  if (!course.enrollment) return null
  for (const level of course.levels) {
    if (moduleDone(level)) continue
    const item = level.items.find((i) => !i.done)
    if (item) return item.unlocked ? { kind: 'item', level, item, to: itemPath(course.id, item) } : null
    return level.quiz.unlocked && !level.quiz.cleared ? { kind: 'quiz', level, to: quizPath(course.id, level.id) } : null
  }
  const state = course.assessment.state
  return state === 'available' || state === 'in_progress' ? { kind: 'test', to: testPath(course.id) } : null
}

// What comes after an item, by the course's shape: the next item in its
// module, else the module's quiz (unless already cleared), else the next
// module's first item, else the final test.
export function stepAfter(course: CoursePage, itemId: string): Step {
  const index = course.levels.findIndex((l) => l.items.some((i) => i.id === itemId))
  const level = course.levels[index]
  if (level) {
    const items = level.items
    const next = items[items.findIndex((i) => i.id === itemId) + 1]
    if (next) return { kind: 'item', level, item: next, to: itemPath(course.id, next) }
    if (level.quiz.question_count > 0 && !level.quiz.cleared) {
      return { kind: 'quiz', level, to: quizPath(course.id, level.id) }
    }
    for (const later of course.levels.slice(index + 1)) {
      if (later.items[0]) return { kind: 'item', level: later, item: later.items[0], to: itemPath(course.id, later.items[0]) }
      if (later.quiz.question_count > 0) return { kind: 'quiz', level: later, to: quizPath(course.id, later.id) }
    }
  }
  return { kind: 'test', to: testPath(course.id) }
}

export function stepLabel(step: Step): string {
  if (step.kind === 'item') return `Next: ${step.item.title}`
  if (step.kind === 'quiz') return 'Take the module quiz'
  return 'Go to the final test'
}

// Position of a module, as learners see it: "Module 2 of 5".
export function moduleOf(course: CoursePage, level: CourseLevel): string {
  return `Module ${course.levels.indexOf(level) + 1} of ${course.levels.length}`
}
