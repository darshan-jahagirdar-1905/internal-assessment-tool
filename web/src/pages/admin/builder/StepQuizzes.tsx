import { useState } from 'react'
import type { QuestionTypeV2 } from '../../../api/adminApi.ts'
import { Card, EmptyState } from '../../../components/ui.tsx'
import { FORMAT_GUIDE, parseImport } from '../parseImport.ts'
import type { Focus } from './builderTypes.ts'
import { blankQuestion, LIMITS, QUESTION_TYPES, TYPE_LABEL, type Draft, type DraftQuestion } from './draft.ts'
import { QuestionEditor, QuestionPreview } from './QuestionEditor.tsx'
import { SortableList } from './SortableList.tsx'

// Step 3, Quizzes & final test (architecture.md 9.13): every module quiz and
// the final test; for the one picked, its questions (drag to reorder), an
// editor for each of the seven types with a learner preview, and Import
// questions (9.14).

type Props = { draft: Draft; focus: Focus; go(step: number, f?: Partial<Focus>): void; onChange(d: Draft): void }

export function StepQuizzes({ draft, focus, go, onChange }: Props) {
  const which: number | 'final' = focus.module === 'final' || draft.modules.length === 0
    ? 'final'
    : typeof focus.module === 'number' && focus.module < draft.modules.length ? focus.module : 0
  const questions = which === 'final' ? draft.final : draft.modules[which].questions
  const [min, max] = which === 'final' ? LIMITS.final : LIMITS.quiz
  const name = which === 'final' ? 'Final test' : `Module ${which + 1} quiz`
  const [open, setOpen] = useState<string | null>(focus.question !== null ? questions[focus.question]?.key ?? null : null)
  const [newType, setNewType] = useState<QuestionTypeV2>('single')

  function setQuestions(next: DraftQuestion[]) {
    if (which === 'final') onChange({ ...draft, final: next })
    else onChange({ ...draft, modules: draft.modules.map((m, i) => (i === which ? { ...m, questions: next } : m)) })
  }
  function add() {
    const q = blankQuestion(newType)
    setQuestions([...questions, q])
    setOpen(q.key)
  }

  return (
    <div className="builder-split">
      <Card title="Quizzes">
        <ol className="outline">
          {draft.modules.map((m, i) => (
            <li key={m.key}>
              <button type="button" className={`outline-row${which === i ? ' is-current' : ''}`} onClick={() => { setOpen(null); go(3, { module: i }) }}>
                <span className="outline-title">Module {i + 1}: {m.title.trim() || <em>Untitled</em>}</span>
                <span className="muted">{m.questions.length} of 3–10</span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" className={`outline-row${which === 'final' ? ' is-current' : ''}`} onClick={() => { setOpen(null); go(3, { module: 'final' }) }}>
              <span className="outline-title">Final test</span>
              <span className="muted">{draft.final.length} of 5–40</span>
            </button>
          </li>
        </ol>
      </Card>

      <Card>
        <div className="item-head">
          <h2 className="card-title" style={{ margin: 0 }}>{name}</h2>
          <span className={questions.length >= min && questions.length <= max ? 'muted' : 'error-text'}>
            {questions.length} question{questions.length === 1 ? '' : 's'} ({min}–{max})
          </span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          {which === 'final'
            ? 'Taken once after every module is cleared. One attempt, no checking; learners see only their score.'
            : 'Learners answer one question at a time and check each one, fixing it until it is right. The module is cleared when every question is right.'}
        </p>
        {questions.length === 0 && <EmptyState title="No questions yet" text="Add a question below, or import several at once." />}
        <SortableList items={questions} onReorder={setQuestions}>
          {(q, i, handle) => (
            <div className={`question-row${open === q.key ? ' is-open' : ''}`}>
              <div className="item-row-head">
                {handle(`question ${i + 1}`)}
                <button type="button" className="question-row-summary grow" aria-expanded={open === q.key} onClick={() => setOpen(open === q.key ? null : q.key)}>
                  <strong>{i + 1}.</strong> {q.text.trim() || <em>No question text yet</em>}
                  <span className="muted"> · {TYPE_LABEL[q.type]}</span>
                </button>
                <button type="button" className="button button-danger button-small" aria-label={`Remove question ${i + 1}`}
                  onClick={() => { if (!q.text.trim() || window.confirm(`Remove question ${i + 1}?`)) setQuestions(questions.filter((_, j) => j !== i)) }}>×</button>
              </div>
              {open === q.key && (
                <div className="question-edit-split">
                  <QuestionEditor question={q} onChange={(next) => setQuestions(questions.map((x, j) => (j === i ? next : x)))} />
                  <QuestionPreview question={q} />
                </div>
              )}
            </div>
          )}
        </SortableList>
        <div className="add-item">
          <label htmlFor="new-type" className="muted">Add a question:</label>
          <select id="new-type" className="input" style={{ width: 'auto' }} value={newType} onChange={(e) => setNewType(e.target.value as QuestionTypeV2)}>
            {QUESTION_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
          <button type="button" className="button button-secondary" onClick={add} disabled={questions.length >= (which === 'final' ? 200 : 50)}>+ Add question</button>
        </div>
        <ImportBox target={name} onImport={(qs) => setQuestions([...questions, ...qs])} />
      </Card>
    </div>
  )
}

function ImportBox({ target, onImport }: { target: string; onImport(qs: DraftQuestion[]): void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const result = text.trim() ? parseImport(text) : null

  async function copyGuide() {
    try {
      await navigator.clipboard.writeText(FORMAT_GUIDE)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setText((t) => t || FORMAT_GUIDE) // no clipboard: show the guide in the box instead
    }
  }

  return (
    <div style={{ marginTop: 'var(--space-4)' }}>
      {!open ? (
        <div className="row">
          <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>Import questions</button>
          <button type="button" className="button button-secondary" onClick={() => void copyGuide()}>{copied ? 'Format guide copied' : 'Copy format guide'}</button>
        </div>
      ) : (
        <div className="import-box">
          <label htmlFor="import-text" className="muted" style={{ display: 'block', marginBottom: 'var(--space-2)' }}>
            Paste questions as plain text: each starts on a line with its number ("1."), with a tag such as [true/false], [scenario],
            [match], [order] or [blank] for types other than single or multiple choice. <button type="button" className="link-button" onClick={() => void copyGuide()}>{copied ? 'Format guide copied' : 'Copy format guide'}</button>
          </label>
          <textarea id="import-text" className="input" rows={10} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={'1. What does email etiquette mean?\nA. Replying within an hour\nB. Using appropriate language (correct)\nC. Writing short emails\n\n2. [true/false] Teams chat is fine for an outage.\nAnswer: false'} />
          {result && (
            <div className="import-preview">
              <p style={{ margin: 'var(--space-2) 0' }}>
                <strong>{result.found.length} question{result.found.length === 1 ? '' : 's'} found, {result.questions.length} ready to add.</strong>
              </p>
              {result.problems.length > 0 && (
                <div className="alert alert-danger" role="alert">
                  Fix these in the text above (those questions won't be added):
                  <ul style={{ margin: 'var(--space-2) 0 0' }}>{result.problems.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              )}
              <ol className="import-list">
                {result.found.map((f) => (
                  <li key={f.question.key} value={Number(f.label.replace(/\D/g, '')) || undefined} className={f.problems.length ? 'error-text' : undefined}>
                    {f.question.text || <em>No text</em>}
                    <span className="muted"> · {TYPE_LABEL[f.question.type]}{f.problems.length ? ' · has problems' : ''}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="row" style={{ marginTop: 'var(--space-3)' }}>
            <button type="button" className="button button-primary" disabled={!result || result.questions.length === 0}
              onClick={() => { if (result) onImport(result.questions); setText(''); setOpen(false) }}>
              Add {result?.questions.length ?? 0} question{result?.questions.length === 1 ? '' : 's'} to the {target.toLowerCase()}
            </button>
            <button type="button" className="button button-secondary" onClick={() => { setText(''); setOpen(false) }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}
