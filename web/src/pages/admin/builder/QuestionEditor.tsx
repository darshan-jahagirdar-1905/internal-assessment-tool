import { useMemo, useState } from 'react'
import type { QuestionTypeV2 } from '../../../api/adminApi.ts'
import type { AttemptQuestion } from '../../../api/learnerApi.ts'
import { QuestionInput, QuestionText } from '../../learner/QuestionInput.tsx'
import { emptyAnswer, isAnswered, typeHint, type Answer } from '../../learner/questionAnswers.ts'
import { isRightAnswer, toLearnerQuestion } from './previewKey.ts'
import { changeType, LIMITS, move, newKey, QUESTION_TYPES, TYPE_LABEL, type DraftOption, type DraftQuestion } from './draft.ts'

// The editor for one question of any of the seven types (architecture.md
// 9.10, 9.13 step 3), and a learner preview of it.

const MAX_ROWS = LIMITS.options[1]

export function QuestionEditor({ question: q, onChange }: { question: DraftQuestion; onChange(q: DraftQuestion): void }) {
  const set = (options: DraftOption[]) => onChange({ ...q, options })
  const edit = (i: number, change: Partial<DraftOption>) => set(q.options.map((o, j) => (j === i ? { ...o, ...change } : o)))
  const remove = (i: number) => set(q.options.filter((_, j) => j !== i))
  const add = (o: Partial<DraftOption> = {}) => set([...q.options, { key: newKey(), text: '', is_correct: false, match_text: '', ...o }])
  const id = `q-${q.key}`

  return (
    <div className="question-editor">
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-type`}>Question type</label>
          <select id={`${id}-type`} className="input" value={q.type}
            onChange={(e) => onChange(changeType(q, e.target.value as QuestionTypeV2))}>
            {QUESTION_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${id}-text`}>{q.type === 'fill_blank' ? 'Sentence (write the blank as ___)' : q.type === 'scenario' ? 'Situation and question' : 'Question'}</label>
        <textarea id={`${id}-text`} className="input" rows={q.type === 'scenario' ? 4 : 2} maxLength={2000} value={q.text}
          onChange={(e) => onChange({ ...q, text: e.target.value })}
          placeholder={q.type === 'fill_blank' ? 'Reply to client emails within ___ hours.' : ''} />
        {q.type === 'fill_blank' && (q.text.match(/___/g) ?? []).length !== 1 && (
          <span className="error-text">Write exactly one blank as three underscores: ___</span>
        )}
      </div>

      {(q.type === 'single' || q.type === 'multiple' || q.type === 'scenario') && (
        <fieldset className="editor-rows">
          <legend>Options ({q.type === 'multiple' ? 'tick every right one' : 'pick the right one'}; 3–6)</legend>
          {q.options.map((o, i) => (
            <div className="option-row" key={o.key}>
              <input type={q.type === 'multiple' ? 'checkbox' : 'radio'} name={`${id}-correct`} checked={o.is_correct}
                aria-label={`Option ${i + 1} is right`}
                onChange={(e) => set(q.options.map((x, j) => q.type === 'multiple'
                  ? (j === i ? { ...x, is_correct: e.target.checked } : x)
                  : { ...x, is_correct: j === i }))} />
              <input className="input grow" maxLength={500} value={o.text} placeholder={`Option ${String.fromCharCode(65 + i)}`}
                aria-label={`Option ${i + 1}`} onChange={(e) => edit(i, { text: e.target.value })} />
              <RowButtons index={i} count={q.options.length} label={`option ${i + 1}`} onMove={(to) => set(move(q.options, i, to))} onRemove={() => remove(i)} />
            </div>
          ))}
          <button type="button" className="button button-secondary button-small" disabled={q.options.length >= MAX_ROWS} onClick={() => add()}>+ Add option</button>
        </fieldset>
      )}

      {q.type === 'true_false' && (
        <fieldset className="editor-rows">
          <legend>The statement is</legend>
          <div className="row">
            {q.options.map((o, i) => (
              <label key={o.key} className="row" style={{ gap: 'var(--space-2)' }}>
                <input type="radio" name={`${id}-tf`} checked={o.is_correct}
                  onChange={() => set(q.options.map((x, j) => ({ ...x, is_correct: j === i })))} />
                {o.text}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {q.type === 'matching' && (
        <fieldset className="editor-rows">
          <legend>Pairs (left item = its match; 3–6). Learners see the right-hand side shuffled.</legend>
          {q.options.map((o, i) => (
            <div className="option-row pair-edit" key={o.key}>
              <input className="input grow" maxLength={500} value={o.text} placeholder="Left" aria-label={`Pair ${i + 1}, left`}
                onChange={(e) => edit(i, { text: e.target.value })} />
              <span aria-hidden="true">=</span>
              <input className="input grow" maxLength={500} value={o.match_text} placeholder="Right" aria-label={`Pair ${i + 1}, right`}
                onChange={(e) => edit(i, { match_text: e.target.value })} />
              <RowButtons index={i} count={q.options.length} label={`pair ${i + 1}`} onMove={(to) => set(move(q.options, i, to))} onRemove={() => remove(i)} />
            </div>
          ))}
          <button type="button" className="button button-secondary button-small" disabled={q.options.length >= MAX_ROWS} onClick={() => add()}>+ Add pair</button>
        </fieldset>
      )}

      {q.type === 'ordering' && (
        <fieldset className="editor-rows">
          <legend>Steps in the correct order (3–6). Learners see them shuffled.</legend>
          {q.options.map((o, i) => (
            <div className="option-row" key={o.key}>
              <span className="step-number">{i + 1}</span>
              <input className="input grow" maxLength={500} value={o.text} placeholder={`Step ${i + 1}`} aria-label={`Step ${i + 1}`}
                onChange={(e) => edit(i, { text: e.target.value })} />
              <RowButtons index={i} count={q.options.length} label={`step ${i + 1}`} onMove={(to) => set(move(q.options, i, to))} onRemove={() => remove(i)} />
            </div>
          ))}
          <button type="button" className="button button-secondary button-small" disabled={q.options.length >= MAX_ROWS} onClick={() => add()}>+ Add step</button>
        </fieldset>
      )}

      {q.type === 'fill_blank' && (
        <fieldset className="editor-rows">
          <legend>Accepted answers (1–5; capitals and extra spaces are ignored)</legend>
          {q.options.map((o, i) => (
            <div className="option-row" key={o.key}>
              <input className="input grow" maxLength={500} value={o.text} placeholder="e.g. 24" aria-label={`Accepted answer ${i + 1}`}
                onChange={(e) => edit(i, { text: e.target.value, is_correct: true })} />
              <RowButtons index={i} count={q.options.length} label={`answer ${i + 1}`} onRemove={() => remove(i)} />
            </div>
          ))}
          <button type="button" className="button button-secondary button-small" disabled={q.options.length >= LIMITS.accepted[1]} onClick={() => add({ is_correct: true })}>+ Add answer</button>
        </fieldset>
      )}
    </div>
  )
}

function RowButtons({ index, count, label, onMove, onRemove }: {
  index: number; count: number; label: string; onMove?(to: number): void; onRemove(): void
}) {
  return (
    <span className="row-buttons">
      {onMove && (
        <>
          <button type="button" className="button button-secondary button-small" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${label} up`}>↑</button>
          <button type="button" className="button button-secondary button-small" disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${label} down`}>↓</button>
        </>
      )}
      <button type="button" className="button button-danger button-small" onClick={onRemove} aria-label={`Remove ${label}`}>×</button>
    </span>
  )
}

// --- Learner preview ---------------------------------------------------------

export function QuestionPreview({ question }: { question: DraftQuestion }) {
  const learnerQuestion = useMemo(() => toLearnerQuestion(question), [question])
  const shape = JSON.stringify([learnerQuestion.type, learnerQuestion.options.map((o) => o.id), learnerQuestion.choices])
  return <PreviewCard key={shape} question={question} learnerQuestion={learnerQuestion} />
}

// Remounted (answer reset) whenever the options change.
function PreviewCard({ question, learnerQuestion }: { question: DraftQuestion; learnerQuestion: AttemptQuestion }) {
  const [answer, setAnswer] = useState<Answer>(() => emptyAnswer(learnerQuestion))
  const [result, setResult] = useState<boolean | null>(null)
  const hint = typeHint(learnerQuestion.type)
  return (
    <div className="question-preview">
      <p className="preview-label">Learner preview</p>
      <QuestionText question={learnerQuestion} />
      {hint && <p className="question-hint">{hint}</p>}
      <QuestionInput question={learnerQuestion} answer={answer} onChange={(a) => { setAnswer(a); setResult(null) }} />
      <div className="row" style={{ marginTop: 'var(--space-3)' }}>
        <button type="button" className="button button-secondary button-small" disabled={!isAnswered(learnerQuestion, answer)}
          onClick={() => setResult(isRightAnswer(question, answer))}>Check</button>
        {result !== null && (
          <span className={`check-feedback ${result ? 'is-right' : 'is-wrong'}`} role="status">{result ? 'Right' : 'Not right yet'}</span>
        )}
      </div>
    </div>
  )
}
