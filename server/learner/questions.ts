import { randomInt } from 'node:crypto'
import type postgres from 'postgres'

// Questions as a learner may see them (architecture.md 9.4, 9.10), for module
// quizzes and the final test. The answer key never leaves the database:
// - choice types (single, multiple, true/false, scenario): options (id, text)
//   without is_correct;
// - match pairs: the left items (option id, text) and, separately, the
//   distinct right-hand texts, not linked to any id;
// - order the steps: the steps (option id, text), never in the correct
//   (position) order: a shuffle that lands on it is shuffled again;
// - fill the blank: the sentence only (the accepted answers are options, so
//   no options are sent).
// Options, right-hand texts and steps are reshuffled every time.

export type QuestionType = 'single' | 'multiple' | 'true_false' | 'scenario' | 'matching' | 'ordering' | 'fill_blank'

export type LearnerQuestion = {
  id: string
  position: number
  text: string
  type: QuestionType
  options: { id: string; text: string }[]
  choices?: string[] // matching only
}

export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

type Row = Omit<LearnerQuestion, 'choices'> & { choices: string[] | null }

// which: the questions of one module quiz, or a course's final test.
// orderSeed: questions come in an order fixed per learner (9.8: the
// enrollment id); without it, in the course's order.
export async function learnerQuestions(
  db: postgres.Sql,
  which: { levelId: string } | { finalTestOf: string },
  orderSeed?: string,
): Promise<LearnerQuestion[]> {
  const where = 'levelId' in which
    ? db`q.level_id = ${which.levelId}`
    : db`q.course_id = ${which.finalTestOf} and q.level_id is null`
  const order = orderSeed ? db`md5(${orderSeed} || q.id::text)` : db`q.position`
  const rows = await db<Row[]>`
    select q.id, q.position, q.text, q.type,
      case when q.type = 'fill_blank' then '[]'::json
           else coalesce((select json_agg(json_build_object('id', o.id, 'text', o.text) order by o.position)
                          from options o where o.question_id = q.id), '[]'::json) end as options,
      case when q.type = 'matching'
           then (select json_agg(distinct o.match_text) from options o
                 where o.question_id = q.id and o.match_text is not null) end as choices
    from questions q where ${where}
    order by ${order}`
  return rows.map(({ choices, ...q }) => ({
    ...q,
    options: q.type === 'ordering' ? shuffledSteps(q.options) : shuffled(q.options),
    ...(q.type === 'matching' ? { choices: shuffled(choices ?? []) } : {}),
  }))
}

// Steps arrive in position order (the correct order); with two or more, a
// shuffle that keeps that order is shuffled again, so the correct order is
// never shown.
function shuffledSteps<T extends { id: string }>(steps: readonly T[]): T[] {
  const correct = steps.map((s) => s.id).join()
  let out = shuffled(steps)
  while (steps.length > 1 && out.map((s) => s.id).join() === correct) out = shuffled(steps)
  return out
}

export const CHOICE_TYPES: ReadonlySet<string> = new Set(['single', 'multiple', 'true_false', 'scenario'])
// Choice types where exactly one option is picked.
export const ONE_OPTION_TYPES: ReadonlySet<string> = new Set(['single', 'true_false', 'scenario'])
