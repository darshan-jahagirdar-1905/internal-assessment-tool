import type { AttemptQuestion } from '../../api/learnerApi.ts'
import { Icon } from '../../components/Icon.tsx'
import { ONE_OPTION, type Answer, type Marks } from './questionAnswers.ts'

// The inputs for every question type (architecture.md 9.10): radio buttons
// or checkboxes, a select per left item for match pairs, move up/down buttons
// for order the steps, a text box for fill the blank.

type InputProps = {
  question: AttemptQuestion
  answer: Answer
  marks?: Marks
  disabled?: boolean
  onChange(answer: Answer): void
}

// The inputs for one question. marks (module quiz only) colour the learner's
// own answer after a wrong check.
export function QuestionInput({ question: q, answer, marks, disabled, onChange }: InputProps) {
  if (answer.kind === 'options') {
    const one = ONE_OPTION.has(q.type)
    return (
      <div className="option-list">
        {q.options.map((o) => {
          const selected = answer.ids.includes(o.id)
          const ruledOut = marks?.ruledOut?.includes(o.id) ?? false
          const mark = ruledOut ? false : selected ? marks?.options?.[o.id] : undefined
          return (
            <label key={o.id} className={`option${selected ? ' is-selected' : ''}${mark === true ? ' is-right' : mark === false ? ' is-wrong' : ''}`}>
              <input
                type={one ? 'radio' : 'checkbox'}
                name={q.id}
                checked={selected && !ruledOut}
                disabled={disabled || ruledOut}
                onChange={(e) => {
                  const ids = one ? [o.id] : e.target.checked ? [...answer.ids, o.id] : answer.ids.filter((id) => id !== o.id)
                  onChange({ kind: 'options', ids })
                }}
              />
              <span className="grow">{o.text}</span>
              <MarkText mark={mark} />
            </label>
          )
        })}
      </div>
    )
  }

  if (answer.kind === 'pairs') {
    return (
      <div className="pair-list">
        {q.options.map((o) => {
          const mark = marks?.pairs?.[o.id]
          return (
            <div key={o.id} className={`pair-row${mark === true ? ' is-right' : mark === false ? ' is-wrong' : ''}`}>
              <label className="pair-left" htmlFor={`${q.id}-${o.id}`}>{o.text}</label>
              <select
                id={`${q.id}-${o.id}`}
                className="input pair-select"
                value={answer.pairs[o.id] ?? ''}
                disabled={disabled}
                onChange={(e) => onChange({ kind: 'pairs', pairs: { ...answer.pairs, [o.id]: e.target.value } })}
              >
                <option value="">Choose…</option>
                {(q.choices ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <MarkText mark={mark} />
            </div>
          )
        })}
      </div>
    )
  }

  if (answer.kind === 'order') {
    const text = new Map(q.options.map((o) => [o.id, o.text]))
    const move = (from: number, to: number) => {
      const ids = [...answer.ids]
      ;[ids[from], ids[to]] = [ids[to], ids[from]]
      onChange({ kind: 'order', ids, moved: true })
    }
    return (
      <ol className="step-list">
        {answer.ids.map((id, i) => {
          const mark = marks?.positions?.[i]
          return (
            <li key={id} className={`step-row${mark === true ? ' is-right' : mark === false ? ' is-wrong' : ''}`}>
              <span className="step-number">{i + 1}</span>
              <span className="grow">{text.get(id)}</span>
              <MarkText mark={mark} />
              <span className="step-buttons">
                <button type="button" className="icon-button" disabled={disabled || i === 0} onClick={() => move(i, i - 1)} aria-label={`Move “${text.get(id)}” up`}>
                  <Icon name="up" size={18} />
                </button>
                <button type="button" className="icon-button" disabled={disabled || i === answer.ids.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move “${text.get(id)}” down`}>
                  <Icon name="down" size={18} />
                </button>
              </span>
            </li>
          )
        })}
      </ol>
    )
  }

  return (
    <label className="blank-field">
      <span className="muted">Your answer</span>
      <input
        className="input"
        type="text"
        value={answer.text}
        maxLength={500}
        autoComplete="off"
        disabled={disabled}
        onChange={(e) => onChange({ kind: 'text', text: e.target.value })}
      />
    </label>
  )
}

function MarkText({ mark }: { mark: boolean | undefined }) {
  if (mark === undefined) return null
  return <span className={mark ? 'mark-right' : 'mark-wrong'}>{mark ? 'Right' : 'Wrong'}</span>
}

// The question text; for fill the blank, the blank is shown as a gap.
export function QuestionText({ question: q }: { question: AttemptQuestion }) {
  if (q.type !== 'fill_blank' || !q.text.includes('___')) return <span className="question-text">{q.text}</span>
  const [before, ...rest] = q.text.split('___')
  return (
    <span className="question-text">
      {before}<span className="blank-gap" aria-label="blank">______</span>{rest.join('___')}
    </span>
  )
}
