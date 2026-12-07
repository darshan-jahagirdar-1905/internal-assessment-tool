import type { Question, QuestionTypeV2 } from '../../api/adminApi.ts'
import { LIMITS, newKey, type DraftOption, type DraftQuestion } from './builder/draft.ts'

// "Import questions" (architecture.md 9.14): turns pasted plain text into
// builder questions. A question starts on a line with its number and a full
// stop ("1."; "1)" also works, except inside an [order] question, where "1)"
// lines are its steps). An optional tag after the number gives its type:
//
//   1. What does email etiquette mean?        (no tag: single or multiple)
//   A. Replying within an hour
//   B. Using appropriate language (correct)
//   2. [true/false] Teams chat is fine for an outage.
//   Answer: false
//   3. [scenario] ...  options A.–F., exactly one (correct)
//   4. [match] ...     one pair per line: left = right
//   5. [order] ...     steps in the correct order: 1), 2), ...
//   6. [blank] Reply within ___ hours.
//   Answer: 24 | twenty-four
//
// Headings, notes and blank lines are ignored; bold markers and timestamps
// like "(0:47)" are removed. The same rules as the editor and the publish
// checks apply (9.10, 9.13); a question with a problem is listed and left out.

export type ImportedQuestion = { label: string; question: DraftQuestion; problems: string[] }
export type ImportResult = { found: ImportedQuestion[]; questions: DraftQuestion[]; problems: string[] }

const QUESTION = /^(?:[QS]\s*)?(\d+)\s*([.)])\s+(.+)$/i
const OPTION = /^(?:[-*•]\s*)?([A-H])\s*[.)]\s+(.+)$/i
const STEP = /^(\d+)\s*\)\s+(.+)$/
const ANSWER = /^answer\s*:\s*(.*)$/i
const TAG = /^\[\s*([^\]]+?)\s*\]\s*(.*)$/
const CORRECT = /\(\s*correct\s*\)/i

const TAGS: Record<string, QuestionTypeV2> = {
  single: 'single', multiple: 'multiple', 'true/false': 'true_false', truefalse: 'true_false',
  scenario: 'scenario', match: 'matching', order: 'ordering', blank: 'fill_blank',
}

function clean(text: string): string {
  return text
    .replace(/\*\*|(?<!_)__(?!_)/g, '')
    .replace(/\s*\*?\(\s*\d{1,2}:\d{2}(?:\s*[–-]\s*\d{1,2}:\d{2})?\s*\)\*?\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

type Building = {
  label: string
  tag: string | null // as written, when it isn't a known tag
  type: QuestionTypeV2 | null // null: untagged (single or multiple from the marks)
  text: string
  options: { text: string; is_correct: boolean }[]
  pairs: { left: string; right: string }[]
  steps: string[]
  answer: string | null
}

const between = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max
const distinct = (texts: string[]) => new Set(texts.map((t) => t.toLowerCase())).size === texts.length
const opt = (text: string, is_correct = false, match_text = ''): DraftOption => ({ key: newKey(), text: text.slice(0, 500), is_correct, match_text: match_text.slice(0, 500) })

function finish(b: Building): ImportedQuestion {
  const problems: string[] = []
  if (b.tag) problems.push(`unknown tag [${b.tag}] (use single, multiple, true/false, scenario, match, order or blank)`)
  if (!b.text) problems.push('needs its question text')
  const correct = b.options.filter((o) => o.is_correct).length
  const type: QuestionTypeV2 = b.type ?? (correct > 1 ? 'multiple' : 'single')
  let options: DraftOption[] = []

  switch (type) {
    case 'single':
    case 'multiple':
    case 'scenario':
      if (!between(b.options.length, LIMITS.options)) problems.push('needs 3–6 options (lines starting A., B., …)')
      if (correct === 0) problems.push('has no option marked "(correct)"')
      else if (type !== 'multiple' && correct > 1) problems.push('needs exactly one option marked "(correct)"')
      options = b.options.map((o) => opt(o.text, o.is_correct))
      break
    case 'true_false': {
      const a = (b.answer ?? '').trim().toLowerCase()
      if (a !== 'true' && a !== 'false') problems.push('needs a line "Answer: true" or "Answer: false"')
      options = [opt('True', a === 'true'), opt('False', a === 'false')]
      break
    }
    case 'matching':
      if (!between(b.pairs.length, LIMITS.options)) problems.push('needs 3–6 pairs (lines like "left = right")')
      else if (!distinct(b.pairs.map((p) => p.left)) || !distinct(b.pairs.map((p) => p.right))) problems.push('needs different texts on each side of its pairs')
      options = b.pairs.map((p) => opt(p.left, false, p.right))
      break
    case 'ordering':
      if (!between(b.steps.length, LIMITS.options)) problems.push('needs 3–6 steps (lines starting 1), 2), …)')
      else if (!distinct(b.steps)) problems.push('needs a different text for every step')
      options = b.steps.map((s) => opt(s))
      break
    case 'fill_blank': {
      if ((b.text.match(/___/g) ?? []).length !== 1) problems.push('needs one blank written as ___ in the question')
      const accepted = (b.answer ?? '').split('|').map((x) => clean(x)).filter(Boolean)
      if (!between(accepted.length, LIMITS.accepted)) problems.push('needs a line "Answer:" with 1–5 accepted answers separated by |')
      options = accepted.map((a) => opt(a, true))
      break
    }
  }
  return {
    label: b.label,
    question: { key: newKey(), type, text: b.text.slice(0, 2000), points: 1, options },
    problems,
  }
}

export function parseImport(input: string): ImportResult {
  const found: ImportedQuestion[] = []
  let current: Building | null = null
  const done = () => {
    if (current) found.push(finish(current))
    current = null
  }

  for (const raw of input.split(/\r?\n/)) {
    const line = raw.replace(/\*\*/g, '').trim()
    if (!line) continue

    if (current) {
      const c: Building = current
      // Inside [order], "1)" lines are steps; only "7." starts a new question.
      const step = c.type === 'ordering' ? STEP.exec(line) : null
      if (step) {
        c.steps.push(clean(step[2]))
        continue
      }
      const answer = ANSWER.exec(line)
      if (answer && (c.type === 'true_false' || c.type === 'fill_blank')) {
        c.answer = answer[1]
        continue
      }
      const option = OPTION.exec(line)
      if (option && (c.type === null || c.type === 'single' || c.type === 'multiple' || c.type === 'scenario')) {
        const text = clean(option[2].replace(CORRECT, ''))
        if (text) c.options.push({ text, is_correct: CORRECT.test(option[2]) })
        continue
      }
      if (c.type === 'matching' && line.includes('=') && !QUESTION.test(line)) {
        const at = line.indexOf('=')
        const left = clean(line.slice(0, at))
        const right = clean(line.slice(at + 1))
        if (left || right) c.pairs.push({ left, right })
        continue
      }
    }

    const question = QUESTION.exec(line)
    if (question) {
      done()
      const prefix = /^[QS]/i.test(line) ? line[0].toUpperCase() : ''
      let rest = question[3]
      let type: QuestionTypeV2 | null = null
      let tag: string | null = null
      const tagged = TAG.exec(rest)
      if (tagged) {
        const name = tagged[1].toLowerCase().replace(/\s+/g, '')
        type = TAGS[name] ?? null
        if (!type) tag = tagged[1]
        rest = tagged[2]
      }
      current = { label: `${prefix}${question[1]}`, tag, type, text: clean(rest), options: [], pairs: [], steps: [], answer: null }
    }
  }
  done()

  const problems = found.flatMap((f) => f.problems.map((p) => `Question ${f.label}: ${p}.`))
  if (found.length === 0) problems.push('No questions found. Each question starts on a line with its number, like "1. Question".')
  return { found, questions: found.filter((f) => f.problems.length === 0).map((f) => f.question), problems }
}

// The V1 editor's import (single and multiple choice only), until P9.
export function parseQuestions(input: string): { questions: Question[]; problems: string[] } {
  const result = parseImport(input)
  const questions = result.questions
    .filter((q) => q.type === 'single' || q.type === 'multiple')
    .map((q) => ({ text: q.text, type: q.type, points: 1, options: q.options.map((o) => ({ text: o.text, is_correct: o.is_correct })) }))
  return { questions, problems: result.problems }
}

// The format guide behind "Copy format guide" (9.14).
export const FORMAT_GUIDE = `Write each question on a line starting with its number and a full stop. Add a tag in square brackets for any type other than single or multiple choice.

1. What does email etiquette mean?
A. Replying within an hour
B. Using appropriate language (correct)
C. Writing short emails

2. [true/false] Teams chat is fine for a production outage.
Answer: false

3. [scenario] Your manager pings "quick call?" at 7 pm. What do you do?
A. Ignore it until morning
B. Reply with when you can talk (correct)
C. Call back straight away

4. [match] Match each situation to the best channel
Production is down for a client = Teams call
Weekly update to the client = Email
Quick yes/no from a teammate = Teams chat

5. [order] Put a status update in the right order
1) What I finished
2) What I'm doing next
3) What is blocking me

6. [blank] Reply to client emails within ___ hours.
Answer: 24 | twenty-four

Rules: single choice, multiple choice and scenario questions have 3 to 6 options (A. to F.) with "(correct)" after each right one (scenario: exactly one). Match pairs and order the steps have 3 to 6 lines. Fill the blank has one ___ and 1 to 5 accepted answers separated by |.`
