import type {
  AdminItem, Course, ItemInput, ItemKind, ModulesContent, Question, QuestionInput, QuestionTypeV2,
} from '../../../api/adminApi.ts'
import { formatDuration, parseDuration } from '../../../lib/youtube.ts'

// The course as the builder edits it (architecture.md 9.13): modules with
// their items and quiz questions, and the final test. Every row has a local
// key (for React and drag and drop); `id` is the saved row's id, used to
// match publish problems to what they point at. Saving replaces the whole
// path (PUT /admin/courses/:id/content, V2 shape), so ids change on every
// save and the draft is rebuilt from the course the save returns.

export type DraftOption = { key: string; text: string; is_correct: boolean; match_text: string }
export type DraftQuestion = { key: string; id?: string; type: QuestionTypeV2; text: string; points: number; options: DraftOption[] }
export type DraftItem = {
  key: string; id?: string; kind: ItemKind; title: string
  youtube_video_id: string; duration: string // video: the length as m:ss
  file_path: string; body: string; url: string
}
export type DraftModule = { key: string; id?: string; title: string; goal: string; items: DraftItem[]; questions: DraftQuestion[] }
export type Draft = { modules: DraftModule[]; final: DraftQuestion[] }

let counter = 0
export const newKey = () => `k${++counter}`

export const TYPE_LABEL: Record<QuestionTypeV2, string> = {
  single: 'Single choice',
  multiple: 'Multiple choice',
  true_false: 'True / false',
  scenario: 'Scenario',
  matching: 'Match pairs',
  ordering: 'Order the steps',
  fill_blank: 'Fill the blank',
}
export const QUESTION_TYPES = Object.keys(TYPE_LABEL) as QuestionTypeV2[]

export const KIND_LABEL: Record<ItemKind, string> = {
  video: 'Video', slides: 'Slides', document: 'Document', reading: 'Reading', link: 'Link',
}
export const ITEM_KINDS = Object.keys(KIND_LABEL) as ItemKind[]

// Points and "done when" per item kind (9.9, 9.11).
export const itemPoints = (kind: ItemKind) => (kind === 'video' ? 10 : 5)
export const doneWhen = (kind: ItemKind) => (kind === 'video' ? '80% watched' : 'Opened, then Mark as done')

// Limits shared with the publish checks (9.10, 9.13).
export const LIMITS = { quiz: [3, 10], final: [5, 40], options: [3, 6], accepted: [1, 5], modules: 20, items: 50 } as const

const option = (text = '', is_correct = false, match_text = ''): DraftOption => ({ key: newKey(), text, is_correct, match_text })

// A new question of a type, with empty rows ready to fill in.
export function blankQuestion(type: QuestionTypeV2): DraftQuestion {
  const q: DraftQuestion = { key: newKey(), type, text: '', points: 1, options: [] }
  return { ...q, options: defaultOptions(type) }
}

function defaultOptions(type: QuestionTypeV2): DraftOption[] {
  switch (type) {
    case 'true_false': return [option('True', true), option('False')]
    case 'fill_blank': return [option('', true)]
    case 'single':
    case 'scenario': return [option('', true), option(), option()]
    default: return [option(), option(), option()]
  }
}

// Changing a question's type keeps what still makes sense: the texts of
// choices, pairs and steps; accepted blanks only between fill-the-blank.
export function changeType(q: DraftQuestion, type: QuestionTypeV2): DraftQuestion {
  if (type === q.type) return q
  const choice = (t: QuestionTypeV2) => t === 'single' || t === 'multiple' || t === 'scenario'
  const listy = (t: QuestionTypeV2) => choice(t) || t === 'matching' || t === 'ordering'
  if (listy(q.type) && listy(type)) {
    let options = q.options.map((o) => ({ ...o, is_correct: choice(type) ? o.is_correct : false }))
    if ((type === 'single' || type === 'scenario') && options.filter((o) => o.is_correct).length !== 1) {
      options = options.map((o, i) => ({ ...o, is_correct: i === 0 }))
    }
    return { ...q, type, options }
  }
  return { ...q, type, options: defaultOptions(type) }
}

// --- From the saved course -------------------------------------------------

function fromQuestion(q: Question): DraftQuestion {
  return {
    key: newKey(), id: q.id, type: q.type, text: q.text, points: q.points,
    options: q.options.map((o) => option(o.text, o.is_correct, o.match_text ?? '')),
  }
}

function fromItem(i: AdminItem): DraftItem {
  return {
    key: newKey(), id: i.id, kind: i.kind, title: i.title,
    youtube_video_id: i.video?.youtube_video_id ?? '',
    duration: i.video ? formatDuration(i.video.duration_seconds) : '',
    file_path: i.file_path ?? '', body: i.body ?? '', url: i.url ?? '',
  }
}

export function fromCourse(c: Course): Draft {
  return {
    modules: c.levels.map((l) => ({
      key: newKey(), id: l.id, title: l.title, goal: l.goal ?? '',
      items: (l.items ?? []).map(fromItem),
      questions: l.questions.map(fromQuestion),
    })),
    final: c.questions.map(fromQuestion),
  }
}

export function newModule(title = ''): DraftModule {
  return { key: newKey(), title, goal: '', items: [], questions: [] }
}

export function newItem(kind: ItemKind, fields: Partial<DraftItem>): DraftItem {
  return { key: newKey(), kind, title: '', youtube_video_id: '', duration: '', file_path: '', body: '', url: '', ...fields }
}

// --- To the save body --------------------------------------------------------

// What can't be saved yet (the API refuses it), as messages. Everything else
// may be incomplete in a draft: the publish checks list it (Review & publish).
export function saveProblems(d: Draft): string[] {
  const out: string[] = []
  d.modules.forEach((m, mi) => m.items.forEach((i, ii) => {
    const where = `Module ${mi + 1}, item ${ii + 1}`
    if (!i.title.trim()) out.push(`${where} needs a title.`)
    if (i.kind === 'video' && !(parseDuration(i.duration) ?? 0)) out.push(`${where}: enter the video's length as minutes:seconds, e.g. 3:25.`)
    if ((i.kind === 'slides' || i.kind === 'document') && !i.file_path) out.push(`${where}: upload the PDF.`)
    if (i.kind === 'link' && !/^https?:\/\/\S+$/.test(i.url.trim())) out.push(`${where}: the link must start with http:// or https://.`)
  }))
  return out
}

function toItem(i: DraftItem): ItemInput {
  const title = i.title.trim()
  switch (i.kind) {
    case 'video': return { kind: 'video', title, youtube_video_id: i.youtube_video_id, duration_seconds: parseDuration(i.duration) ?? 0 }
    case 'slides':
    case 'document': return { kind: i.kind, title, file_path: i.file_path }
    case 'reading': return { kind: 'reading', title, body: i.body }
    case 'link': return { kind: 'link', title, url: i.url.trim() }
  }
}

// Empty rows are left out (the editor keeps them only until the next save).
export function toQuestion(q: DraftQuestion): QuestionInput {
  const filled = q.options.filter((o) => o.text.trim())
  const options = q.type === 'matching'
    ? q.options.filter((o) => o.text.trim() && o.match_text.trim()).map((o) => ({ text: o.text.trim(), match_text: o.match_text.trim() }))
    : filled.map((o) => ({ text: o.text.trim(), is_correct: o.is_correct }))
  return { type: q.type, text: q.text.trim(), points: q.points, options }
}

export function toContent(d: Draft): ModulesContent {
  return {
    modules: d.modules.map((m) => ({
      title: m.title.trim(),
      goal: m.goal.trim() || null,
      items: m.items.map(toItem),
      questions: m.questions.map(toQuestion),
    })),
    final_questions: d.final.map(toQuestion),
  }
}

// Short description of where an item comes from, for its row.
export function itemSource(i: DraftItem): string {
  switch (i.kind) {
    case 'video': return `youtube.com/watch?v=${i.youtube_video_id}${i.duration ? ` · ${i.duration}` : ''}`
    case 'slides':
    case 'document': return i.file_path ? 'PDF uploaded' : 'No PDF yet'
    case 'reading': {
      const words = i.body.trim() ? i.body.trim().split(/\s+/).length : 0
      return `${words} word${words === 1 ? '' : 's'}`
    }
    case 'link': return i.url || 'No address yet'
  }
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list
  const copy = [...list]
  const [x] = copy.splice(from, 1)
  copy.splice(to, 0, x)
  return copy
}
