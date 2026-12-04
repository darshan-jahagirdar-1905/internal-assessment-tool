import type { AnswerInput, AttemptQuestion, QuestionResponse, QuestionType } from '../../api/learnerApi.ts'

// Answering every question type (architecture.md 9.10), for the module quiz
// and the final test. Learners get no answer key: options, right-hand choices
// and steps come shuffled from the API, and only the learner's own answer is
// ever marked (module quiz, 9.8).

export type Answer =
  | { kind: 'options'; ids: string[] }
  | { kind: 'pairs'; pairs: Record<string, string> } // left option id -> chosen right-hand text
  | { kind: 'order'; ids: string[]; moved: boolean }
  | { kind: 'text'; text: string }

// Per-part marks after a wrong module-quiz check: true right, false wrong.
export type Marks = {
  options?: Record<string, boolean> // multiple choice: each selected option
  ruledOut?: string[] // single, true/false, scenario: options already checked wrong
  pairs?: Record<string, boolean> // match pairs: each left item
  positions?: boolean[] // order the steps: each position
}

export const ONE_OPTION: ReadonlySet<QuestionType> = new Set(['single', 'true_false', 'scenario'])

export function emptyAnswer(q: AttemptQuestion): Answer {
  if (q.type === 'matching') return { kind: 'pairs', pairs: {} }
  if (q.type === 'ordering') return { kind: 'order', ids: q.options.map((o) => o.id), moved: false }
  if (q.type === 'fill_blank') return { kind: 'text', text: '' }
  return { kind: 'options', ids: [] }
}

// A saved final-test answer, back into the form's shape.
export function savedAnswer(q: AttemptQuestion, saved: { selected_option_ids: string[]; response: QuestionResponse | null } | undefined): Answer {
  const empty = emptyAnswer(q)
  if (!saved) return empty
  const r = saved.response
  if (empty.kind === 'pairs' && r && 'pairs' in r) {
    return { kind: 'pairs', pairs: Object.fromEntries(r.pairs.map((p) => [p.option_id, p.match_text])) }
  }
  if (empty.kind === 'order' && r && 'order' in r) {
    const known = new Set(q.options.map((o) => o.id))
    const ids = r.order.filter((id) => known.has(id))
    return ids.length === q.options.length ? { kind: 'order', ids, moved: true } : empty
  }
  if (empty.kind === 'text' && r && 'text' in r) return { kind: 'text', text: r.text }
  if (empty.kind === 'options') return { kind: 'options', ids: saved.selected_option_ids }
  return empty
}

// Answered enough to check or to count as answered. A step order counts once
// the learner has moved something (the steps never start in the right order).
export function isAnswered(q: AttemptQuestion, a: Answer): boolean {
  if (a.kind === 'options') return a.ids.length > 0
  if (a.kind === 'pairs') return q.options.every((o) => Boolean(a.pairs[o.id]))
  if (a.kind === 'order') return a.moved
  return a.text.trim().length > 0
}

// What a module-quiz check sends (9.10).
export function checkResponse(a: Answer): { selected_option_ids: string[] } | QuestionResponse {
  if (a.kind === 'options') return { selected_option_ids: a.ids }
  if (a.kind === 'pairs') {
    return { pairs: Object.entries(a.pairs).filter(([, text]) => text).map(([option_id, match_text]) => ({ option_id, match_text })) }
  }
  if (a.kind === 'order') return { order: a.ids }
  return { text: a.text.trim() }
}

// What a final-test save or submit sends for one question. A question not
// answered yet sends nothing (it scores 0); match pairs send the pairs chosen
// so far (partial credit, 9.3).
export function answerInput(q: AttemptQuestion, a: Answer): AnswerInput {
  const partialPairs = a.kind === 'pairs' && Object.values(a.pairs).some(Boolean)
  if (!isAnswered(q, a) && !partialPairs) {
    return a.kind === 'options' ? { question_id: q.id, selected_option_ids: [] } : { question_id: q.id, response: null }
  }
  const r = checkResponse(a)
  return 'selected_option_ids' in r ? { question_id: q.id, selected_option_ids: r.selected_option_ids } : { question_id: q.id, response: r }
}

export function typeHint(type: QuestionType): string | null {
  switch (type) {
    case 'multiple': return 'Choose all that apply.'
    case 'true_false': return 'True or false?'
    case 'matching': return 'Pick the match for each item.'
    case 'ordering': return 'Put the steps in order with the arrows.'
    case 'fill_blank': return 'Type the missing word or words.'
    default: return null
  }
}
