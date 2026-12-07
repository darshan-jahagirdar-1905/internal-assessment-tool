import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  assignByEmail, downloadExport, getStats, getTracking,
  type AssignResult, type CourseStats, type TrackingRow,
} from '../../api/adminApi.ts'
import { ApiError } from '../../api/client.ts'
import { Badge, Card, EmptyState, StatTile } from '../../components/ui.tsx'
import { ProgressBar } from '../learner/courseUi.tsx'
import { enrollmentBadge, formatDateTime } from './resultsFormat.ts'
import { ResultBadge } from './resultsUi.tsx'
import { TYPE_LABEL } from './builder/draft.ts'
import { statusBadge } from './courseStatus.ts'

// Course results (architecture.md 7.3, 8): assign by email, stats, everyone's
// modules cleared, items done, score and pass/fail from the current pass mark,
// module and question first-time rates, final-test question credit, and the
// CSV export.

function CourseResults() {
  const { id = '' } = useParams()
  const [stats, setStats] = useState<CourseStats | null>(null)
  const [rows, setRows] = useState<TrackingRow[]>([])
  const [loadError, setLoadError] = useState(false)
  const [filter, setFilter] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [s, t] = await Promise.all([getStats(id), getTracking(id)])
    setStats(s)
    setRows(t.enrollments)
  }, [id])

  useEffect(() => {
    load().catch(() => setLoadError(true))
  }, [load])

  if (loadError) return <EmptyState title="Course not found" text="It may have been removed." />
  if (!stats) return <p className="muted">Loading…</p>

  const course = stats.course
  const badge = statusBadge[course.status]
  const canAssign = course.status === 'published' && !course.past_due
  const needle = filter.trim().toLowerCase()
  const shown = needle
    ? rows.filter((r) => r.email.includes(needle) || (r.full_name ?? '').toLowerCase().includes(needle))
    : rows

  async function onExport() {
    setDownloading(true)
    setError(null)
    try {
      const { blob, filename } = await downloadExport(id)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setError('Could not download the export.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <p style={{ margin: 0 }}><Link to="/admin">← Manage courses</Link></p>
          <h1 className="row">{course.title}: results <Badge tone={badge.tone}>{badge.label}</Badge></h1>
          <p className="muted" style={{ margin: 0 }}>Pass mark {course.pass_percentage}%. Changing it on the course page updates pass/fail here straight away.</p>
        </div>
        <div className="row">
          <Link className="button button-secondary" to={`/admin/courses/${id}`}>Course</Link>
          <button className="button button-primary" onClick={() => void onExport()} disabled={downloading || rows.length === 0}>
            {downloading ? 'Downloading…' : 'Download CSV'}
          </button>
        </div>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}

      <div className="grid grid-stats">
        <StatTile icon="users" value={stats.enrolled} label="Enrolled" />
        <StatTile icon="play" value={stats.items_done} label="Finished every item" />
        <StatTile icon="check" value={stats.completed} label="Completed" />
        <StatTile icon="chart" value={stats.pass_rate === null ? '—' : `${stats.pass_rate}%`} label={`Pass rate (${stats.passed} of ${stats.completed})`} />
        <StatTile icon="chart" value={stats.average_score === null ? '—' : `${stats.average_score}%`} label="Average score" />
      </div>

      {canAssign && <AssignCard courseId={id} onAssigned={() => void load()} />}

      <Card title={`People · ${rows.length}`}>
        {rows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Nobody is enrolled yet.{canAssign ? ' Assign people above, or they can enroll from the course catalog.' : ''}</p>
        ) : (
          <>
            <input className="input" style={{ maxWidth: 320, marginBottom: 'var(--space-3)' }} placeholder="Filter by name or email"
              value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter people" />
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Source</th>
                    <th>Modules cleared</th>
                    <th>Items done</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Result</th>
                    <th>Completed</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const s = enrollmentBadge(r)
                    return (
                      <tr key={r.id}>
                        <td>
                          <div>{r.full_name ?? r.email}</div>
                          {r.full_name && <div className="muted">{r.email}</div>}
                          {!r.signed_in && <div className="muted">Hasn't signed in yet</div>}
                        </td>
                        <td>{r.source === 'admin' ? 'Assigned' : 'Self'}</td>
                        <td>{r.levels_cleared} of {r.levels_total}</td>
                        <td style={{ minWidth: 120 }}>
                          {r.items_done} of {r.items_total}
                          <ProgressBar value={r.items_total ? Math.round((r.items_done / r.items_total) * 100) : 0} label={`${r.email} items done`} />
                        </td>
                        <td><Badge tone={s.tone}>{s.label}</Badge></td>
                        <td>{r.score_pct === null ? '—' : `${r.score_pct}%`}</td>
                        <td><ResultBadge passed={r.passed} /></td>
                        <td>{formatDateTime(r.completed_at)}</td>
                        <td><Link to={`/admin/enrollments/${r.id}`}>Report</Link></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {stats.levels.length > 0 && (
        <Card title="Modules">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Module</th><th>Quiz questions</th><th>Cleared</th><th>Right first time</th></tr></thead>
              <tbody>
                {stats.levels.map((l) => (
                  <tr key={l.id}>
                    <td>{l.position}. {l.title}</td>
                    <td>{l.question_count}</td>
                    <td>{l.cleared} of {stats.enrolled}</td>
                    <td>{l.first_time_pct === null ? <span className="muted">No checks yet</span> : `${l.first_time_pct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {stats.level_questions.length > 0 && (
        <Card title="Module quiz questions">
          <p className="muted" style={{ marginTop: 0 }}>How often the first check of each question was right.</p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Module</th><th>Question</th><th>Type</th><th>Right first time</th></tr></thead>
              <tbody>
                {stats.level_questions.map((q) => (
                  <tr key={q.id}>
                    <td>{q.level_position}</td>
                    <td>{q.text}</td>
                    <td>{TYPE_LABEL[q.type]}</td>
                    <td style={{ minWidth: 160 }}>
                      {q.first_time_pct === null ? <span className="muted">No checks yet</span> : (
                        <>
                          {q.first_time_pct}% <span className="muted">({q.right_first_time} of {q.checked})</span>
                          <ProgressBar value={q.first_time_pct} label={`Question ${q.position} right first time`} />
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="Final test questions">
        {stats.questions.length === 0 ? <p className="muted" style={{ margin: 0 }}>No questions.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>#</th><th>Question</th><th>Type</th><th>Fully right</th><th>Average credit</th></tr></thead>
              <tbody>
                {stats.questions.map((q, i) => (
                  <tr key={q.id}>
                    <td>{i + 1}</td>
                    <td>{q.text}</td>
                    <td>{TYPE_LABEL[q.type]}</td>
                    <td>{q.pct_correct === null ? <span className="muted">No submissions yet</span> : <>{q.pct_correct}% <span className="muted">({q.correct} of {q.answered})</span></>}</td>
                    <td style={{ minWidth: 160 }}>
                      {q.avg_credit_pct === null ? <span className="muted">—</span> : (
                        <>
                          {q.avg_credit_pct}%
                          <ProgressBar value={q.avg_credit_pct} label={`Question ${i + 1} average credit`} />
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function AssignCard({ courseId, onAssigned }: { courseId: string; onAssigned(): void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<AssignResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const emails = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)
    if (emails.length === 0) return
    if (emails.length > 500) {
      setError('Up to 500 emails at a time.')
      return
    }
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const r = await assignByEmail(courseId, emails)
      setResult(r)
      setText(r.rejected.map((x) => x.input).join('\n'))
      onAssigned()
    } catch (err) {
      setError(err instanceof ApiError && err.message === 'past_due'
        ? "This course is past its due date, so nobody new can be assigned."
        : 'Could not assign. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Assign people">
      <form className="stack" onSubmit={onSubmit}>
        <label className="muted" htmlFor="assign-emails">
          Company email addresses, one per line or separated by commas. People who haven't signed in yet see the course when they first sign in.
        </label>
        <textarea id="assign-emails" className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'priya@transfunnel.com\nrahul@transfunnel.com'} />
        <div><button className="button button-primary" type="submit" disabled={busy || !text.trim()}>{busy ? 'Assigning…' : 'Assign'}</button></div>
      </form>
      {error && <div className="alert alert-danger" style={{ marginTop: 'var(--space-3)' }}>{error}</div>}
      {result && (
        <div className={`alert ${result.rejected.length ? 'alert-info' : 'alert-ok'}`} style={{ marginTop: 'var(--space-3)' }}>
          {result.enrolled} assigned{result.already_enrolled ? `, ${result.already_enrolled} already enrolled` : ''}.
          {result.rejected.length > 0 && (
            <>
              {' '}Not added (left in the box above):
              <ul style={{ margin: 'var(--space-2) 0 0' }}>
                {result.rejected.map((x) => (
                  <li key={x.input}>{x.input}: {x.reason === 'domain' ? 'not a company email address' : 'not an email address'}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </Card>
  )
}

export default CourseResults
