import type { AttemptQuestion } from '../../../api/learnerApi.ts'
import type { Answer } from '../../learner/questionAnswers.ts'
import type { DraftQuestion } from './draft.ts'

// The builder's and the preview's learner view of a question, and checking
// an answer with the admin's own copy of the key (never sent to learners).

// The question as a learner sees it (no answer key: right-hand sides and steps
// shuffled), built from the draft. Rows without text are left out, as on save.
export function toLearnerQuestion(q: DraftQuestion, position = 1): AttemptQuestion {
  const rows = q.type === 'matching'
    ? q.options.filter((o) => o.text.trim() && o.match_text.trim())
    : q.options.filter((o) => o.text.trim())
  const options = q.type === 'fill_blank' ? [] : rows.map((o) => ({ id: o.key, text: o.text.trim() }))
  return {
    id: q.key, position, text: q.text, type: q.type,
    options: q.type === 'ordering' ? shuffled(options) : options,
    choices: q.type === 'matching' ? shuffled(rows.map((o) => o.match_text.trim())) : undefined,
  }
}

// A fixed reshuffle (the same on every render), never the correct order.
function shuffled<T>(list: T[]): T[] {
  if (list.length < 2) return list
  return [...list.slice(1), list[0]]
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

// Checks an answer with the admin's own copy of the key (preview only).
export function isRightAnswer(q: DraftQuestion, a: Answer): boolean {
  const rows = q.options.filter((o) => o.text.trim())
  if (a.kind === 'options') {
    const right = rows.filter((o) => o.is_correct).map((o) => o.key).sort()
    return right.length > 0 && JSON.stringify([...a.ids].sort()) === JSON.stringify(right)
  }
  if (a.kind === 'pairs') {
    const pairs = q.options.filter((o) => o.text.trim() && o.match_text.trim())
    return pairs.length > 0 && pairs.every((o) => norm(a.pairs[o.key] ?? '') === norm(o.match_text))
  }
  if (a.kind === 'order') return JSON.stringify(a.ids) === JSON.stringify(rows.map((o) => o.key))
  return rows.some((o) => norm(o.text) === norm(a.text))
}
