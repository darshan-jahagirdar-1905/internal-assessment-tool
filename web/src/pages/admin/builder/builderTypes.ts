import { ApiError } from '../../../api/client.ts'

// Shared by the builder's steps (BuilderPage.tsx).

export type Notice = { tone: 'ok' | 'danger' | 'info'; text: string; list?: string[] } | null
export type Focus = { module: number | 'final' | null; item: number | null; question: number | null }

export function saveErrorNotice(err: unknown, fallback: string): Notice {
  if (err instanceof ApiError) {
    if (err.message === 'not_draft') return { tone: 'danger', text: 'This course is no longer a draft, so it can’t be changed. Duplicate it to make changes.' }
    if (err.message === 'file_not_in_course') return { tone: 'danger', text: 'A PDF or cover doesn’t belong to this course. Upload it again.' }
    if (err.message === 'validation' && Array.isArray(err.details)) {
      return { tone: 'danger', text: 'Please check these fields:', list: (err.details as { path: string; message: string }[]).map((d) => `${d.path || 'form'}: ${d.message}`) }
    }
  }
  return { tone: 'danger', text: fallback }
}
