import { useState } from 'react'
import type { CourseListItem, ItemKind } from '../../api/learnerApi.ts'
import { Icon, type IconName } from '../../components/Icon.tsx'
import { Badge } from '../../components/ui.tsx'

// Small pieces shared by the dashboard, catalog and course page.

export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="progress-fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function EnrollmentBadge({ course }: { course: CourseListItem }) {
  const e = course.enrollment
  if (!e) return null
  if (e.status === 'completed') return <Badge tone="ok">Completed</Badge>
  if (course.due_at && new Date(course.due_at) < new Date()) return <Badge tone="danger">Overdue</Badge>
  if (e.status === 'enrolled' && !e.started) return <Badge tone="neutral">Not started</Badge>
  return <Badge tone="warn">In progress</Badge>
}

const KIND_ICON: Record<ItemKind, IconName> = {
  video: 'play',
  slides: 'slides',
  document: 'file',
  reading: 'text',
  link: 'link',
}

export function ItemIcon({ kind }: { kind: ItemKind }) {
  return <Icon name={KIND_ICON[kind]} />
}

// "+10 pts" after something earned points; nothing when it earned none
// (already done, practice, or read-only).
export function PointsEarned({ points }: { points: number }) {
  if (points <= 0) return null
  return (
    <span className="points-earned" role="status">
      <Icon name="star" size={16} /> +{points} pts
    </span>
  )
}

// The course's cover image (architecture.md 9.12): the API redirects to a
// short-lived signed URL. Hidden if it can't load.
export function CourseCover({ courseId }: { courseId: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <img className="course-cover" src={`/api/courses/${courseId}/cover`} alt="" loading="lazy" onError={() => setFailed(true)} />
}
