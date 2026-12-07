import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getEnrollmentReport, type EnrollmentReport as Report } from '../../api/adminApi.ts'
import { Badge, Card, EmptyState } from '../../components/ui.tsx'
import { ItemIcon } from '../learner/courseUi.tsx'
import { KIND_LABEL, TYPE_LABEL } from './builder/draft.ts'
import { enrollmentBadge, formatDateTime } from './resultsFormat.ts'
import { ResultBadge } from './resultsUi.tsx'

// One person's report for one course (architecture.md 7.3): each item's done
// date, each module quiz question's checks and whether it was right first
// time, module cleared dates, and every final-test attempt with every answer
// and its credit. Admins only.
function EnrollmentReport() {
  const { id = '' } = useParams()
  const [report, setReport] = useState<Report | null>(null)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    getEnrollmentReport(id).then(setReport).catch(() => setNotFound(true))
  }, [id])

  if (notFound) return <EmptyState title="Report not found" />
  if (!report) return <p className="muted">Loading…</p>

  const { course, enrollment: e, attempts } = report
  const s = enrollmentBadge(e)

  return (
    <div className="stack">
      <div>
        <p style={{ margin: 0 }}><Link to={`/admin/courses/${course.id}/results`}>← {course.title}: results</Link></p>
        <h1 style={{ marginBottom: 0 }}>{e.full_name ?? e.email}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {e.full_name ? `${e.email} · ` : ''}{e.source === 'admin' ? 'Assigned' : 'Enrolled themselves'} {formatDateTime(e.enrolled_at)}
          {!e.signed_in && ' · hasn’t signed in yet'}
        </p>
      </div>

      <Card>
        <div className="report-summary">
          <div><div className="muted">Status</div><Badge tone={s.tone}>{s.label}</Badge></div>
          <div><div className="muted">Score</div><strong>{e.score_pct === null ? '—' : `${e.score_pct}%`}</strong></div>
          <div><div className="muted">Result (pass mark {course.pass_percentage}%)</div><ResultBadge passed={e.passed} /></div>
          <div><div className="muted">Completed</div>{formatDateTime(e.completed_at)}</div>
        </div>
      </Card>

      <Card title={`Items · ${e.items_done} of ${e.items_total} done · ${e.levels_cleared} of ${e.levels_total} modules cleared`}>
        {report.levels.map((l) => {
          const items = report.items.filter((i) => i.level_id === l.id)
          return (
            <div key={l.id} className="report-module">
              <div className="item-head">
                <strong>Module {l.position}: {l.title}</strong>
                {l.cleared ? <Badge tone="ok">Cleared {formatDateTime(l.cleared_at)}</Badge> : <Badge tone="neutral">Not cleared</Badge>}
              </div>
              <ol className="video-list">
                {items.map((i) => (
                  <li key={i.id} className="video-row">
                    <span className="item-icon"><ItemIcon kind={i.kind} /></span>
                    <div className="grow">
                      <div className="video-title">{i.position}. {i.title}</div>
                      <div className="muted">
                        {KIND_LABEL[i.kind]}
                        {i.opened_at ? ` · opened ${formatDateTime(i.opened_at)}` : ''}
                        {i.done_at ? ` · done ${formatDateTime(i.done_at)}` : ''}
                      </div>
                    </div>
                    {i.done_at ? <Badge tone="ok">Done</Badge> : <Badge tone="neutral">Not yet</Badge>}
                  </li>
                ))}
              </ol>
              {l.questions.length > 0 && (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Quiz question</th><th>Type</th><th>Checks</th><th>Right first time</th></tr></thead>
                    <tbody>
                      {l.questions.map((q) => (
                        <tr key={q.id}>
                          <td>{q.position}. {q.text}</td>
                          <td>{TYPE_LABEL[q.type]}</td>
                          <td>{q.checks}</td>
                          <td>{q.checks === 0 ? <span className="muted">Not checked</span>
                            : q.right_first_time ? <Badge tone="ok">Yes</Badge>
                            : q.solved ? <Badge tone="warn">No, right later</Badge> : <Badge tone="danger">Not right yet</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        })}
      </Card>

      {attempts.length === 0 && <Card title="Final test"><p className="muted" style={{ margin: 0 }}>Not started.</p></Card>}
      {attempts.map((a) => (
        <Card key={a.id} title={`Final test · attempt ${a.attempt_no}`}>
          <p style={{ marginTop: 0 }}>
            {a.status === 'submitted'
              ? <>Submitted {formatDateTime(a.submitted_at)}{a.submit_reason === 'due_date' ? ' (automatically, at the due date)' : ''}: <strong>{a.score_points} of {a.max_points} points, {a.score_pct}%</strong> <ResultBadge passed={a.passed} /></>
              : <>Started {formatDateTime(a.started_at)}, not submitted yet. Answers saved so far are shown.</>}
          </p>
          <ol className="answer-list">
            {a.answers.map((q) => <AnswerRow key={q.question_id} answer={q} />)}
          </ol>
        </Card>
      ))}
    </div>
  )
}

type AnswerOut = Report['attempts'][number]['answers'][number]

const pairsOf = (r: unknown) =>
  r && typeof r === 'object' && 'pairs' in r && Array.isArray(r.pairs) ? (r.pairs as { option_id: string; match_text: string }[]) : null
const orderOf = (r: unknown) =>
  r && typeof r === 'object' && 'order' in r && Array.isArray(r.order) ? (r.order as string[]) : null
const textOf = (r: unknown) =>
  r && typeof r === 'object' && 'text' in r && typeof r.text === 'string' ? r.text : null

// One final-test answer with the key, by type (9.10), and its credit (9.3).
function AnswerRow({ answer: q }: { answer: AnswerOut }) {
  const answered = q.options.some((o) => o.selected) || q.response !== null
  const credit = q.credit === null ? null : Math.round(q.credit * 100)
  return (
    <li className="answer">
      <div className="answer-head">
        <strong>{q.position}. {q.text}</strong>
        <span className="row" style={{ gap: 'var(--space-2)' }}>
          <span className="muted">{TYPE_LABEL[q.type]}</span>
          {q.is_correct === null ? null
            : q.is_correct ? <Badge tone="ok">Correct</Badge>
            : !answered ? <Badge tone="danger">Unanswered</Badge>
            : credit !== null && credit > 0 ? <Badge tone="warn">Partly right · {q.points_awarded} of {q.points}</Badge>
            : <Badge tone="danger">Wrong</Badge>}
        </span>
      </div>
      <AnswerDetail answer={q} />
    </li>
  )
}

function AnswerDetail({ answer: q }: { answer: AnswerOut }) {
  if (q.type === 'matching') {
    const picked = new Map((pairsOf(q.response) ?? []).map((p) => [p.option_id, p.match_text]))
    return (
      <ul className="answer-options">
        {q.options.map((o) => {
          const pick = picked.get(o.id)
          const right = pick !== undefined && pick.trim().toLowerCase() === (o.match_text ?? '').trim().toLowerCase()
          return (
            <li key={o.id} className={right ? 'is-correct' : pick ? 'is-picked' : ''}>
              {o.text} = {pick ?? <span className="muted">(no match picked)</span>}
              {!right && <span className="correct-mark"> ✓ {o.match_text}</span>}
            </li>
          )
        })}
      </ul>
    )
  }
  if (q.type === 'ordering') {
    const text = new Map(q.options.map((o) => [o.id, o.text]))
    const order = orderOf(q.response)
    const correct = [...q.options].sort((x, y) => x.position - y.position)
    return (
      <div className="form-grid">
        <div><div className="muted">Their order</div>
          {order ? <ol>{order.map((id, i) => <li key={id} className={correct[i]?.id === id ? 'is-correct' : ''}>{text.get(id)}</li>)}</ol>
            : <p className="muted">Not answered</p>}
        </div>
        <div><div className="muted">Correct order</div><ol>{correct.map((o) => <li key={o.id}>{o.text}</li>)}</ol></div>
      </div>
    )
  }
  if (q.type === 'fill_blank') {
    return (
      <p style={{ margin: 0 }}>
        Answer: {textOf(q.response) ?? <span className="muted">(none)</span>}
        <span className="correct-mark"> ✓ accepted: {q.options.map((o) => o.text).join(' | ')}</span>
      </p>
    )
  }
  return (
    <ul className="answer-options">
      {q.options.map((o) => (
        <li key={o.id} className={`${o.is_correct ? 'is-correct' : ''}${o.selected ? ' is-picked' : ''}`}>
          <span aria-hidden="true">{o.selected ? '●' : '○'}</span> {o.text}
          {o.selected && <span className="muted"> (picked)</span>}
          {o.is_correct && <span className="correct-mark"> ✓ correct answer</span>}
        </li>
      ))}
    </ul>
  )
}

export default EnrollmentReport
