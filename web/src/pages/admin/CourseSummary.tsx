import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { archiveCourse, duplicateCourse, getCourse, setPassMark, type Course } from '../../api/adminApi.ts'
import { Badge, Card, EmptyState } from '../../components/ui.tsx'
import { ItemIcon } from '../learner/courseUi.tsx'
import { KIND_LABEL, TYPE_LABEL } from './builder/draft.ts'
import { statusBadge } from './courseStatus.ts'

// A published or archived course (architecture.md 8, 9.7): a read-only
// summary, the pass mark (the one thing that can still change), links to
// results and assigning, duplicate as a new draft, archive. Drafts open in
// the builder instead.

type Notice = { tone: 'ok' | 'danger'; text: string } | null

function CourseSummary() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [course, setCourse] = useState<Course | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [passMark, setPassMarkValue] = useState(70)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(() => {
    const text = (location.state as { notice?: string } | null)?.notice
    return text ? { tone: 'ok', text } : null
  })

  useEffect(() => {
    getCourse(id).then((c) => { setCourse(c); setPassMarkValue(c.pass_percentage) }).catch(() => setLoadError(true))
  }, [id])

  if (loadError) return <EmptyState title="Course not found" text="It may have been removed." />
  if (!course) return <p className="muted">Loading…</p>
  if (course.status === 'draft') return <Navigate to={`/admin/courses/${id}/build?step=${course.build_step}`} replace />

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true)
    setNotice(null)
    try {
      await action()
    } catch {
      setNotice({ tone: 'danger', text: fallback })
    } finally {
      setBusy(false)
    }
  }

  function onPassMark(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      const c = await setPassMark(id, passMark)
      setCourse(c)
      setNotice({ tone: 'ok', text: 'Pass mark updated. Pass/fail in results now uses the new mark; scores are unchanged.' })
    }, 'Could not change the pass mark.')
  }

  const badge = statusBadge[course.status]
  const items = course.levels.reduce((n, l) => n + (l.items?.length ?? 0), 0)

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <p style={{ margin: 0 }}><Link to="/admin">← Manage courses</Link></p>
          <h1 className="row">{course.title} <Badge tone={badge.tone}>{badge.label}</Badge></h1>
        </div>
        <div className="row">
          <Link className="button button-primary" to={`/admin/courses/${id}/results`}>Results &amp; assign</Link>
          <Link className="button button-secondary" to={`/admin/courses/${id}/preview`}>Preview as learner</Link>
          <button type="button" className="button button-secondary" disabled={busy}
            onClick={() => void run(async () => {
              const copy = await duplicateCourse(id)
              navigate(`/admin/courses/${copy.id}/build?step=1`)
            }, 'Could not duplicate the course.')}>Duplicate as new draft</button>
          {course.status !== 'archived' && (
            <button type="button" className="button button-danger" disabled={busy}
              onClick={() => {
                if (window.confirm('Archive this course? It disappears from the course catalog; learners keep their results.')) {
                  void run(async () => { setCourse(await archiveCourse(id)); setNotice({ tone: 'ok', text: 'Course archived.' }) }, 'Could not archive the course.')
                }
              }}>Archive</button>
          )}
        </div>
      </div>

      {notice && <div className={`alert alert-${notice.tone}`} role="status">{notice.text}</div>}
      <div className="alert alert-info">
        This course is {course.status}, so its modules, items and questions are locked. Only the pass mark can change; use Duplicate as new draft to make other changes.
      </div>

      <Card title="Details">
        {course.description && <p style={{ marginTop: 0 }}>{course.description}</p>}
        <p className="muted">
          Due: {course.due_at ? new Date(course.due_at).toLocaleString() : 'no due date'}
          {course.published_at && ` · Published ${new Date(course.published_at).toLocaleDateString()}`}
          {` · ${course.levels.length} modules, ${items} items, ${course.questions.length} final-test questions`}
        </p>
        <form className="row" onSubmit={onPassMark}>
          <label htmlFor="pass-live">Final test pass mark (%)</label>
          <input id="pass-live" className="input" style={{ width: 100 }} type="number" min={1} max={100} required
            value={passMark} onChange={(e) => setPassMarkValue(Number(e.target.value))} />
          <button className="button button-secondary" type="submit" disabled={busy || passMark === course.pass_percentage}>Change pass mark</button>
        </form>
      </Card>

      {course.levels.map((l) => (
        <Card key={l.id}>
          <span className="level-kicker">Module {l.position}</span>
          <h2 style={{ marginTop: 0 }}>{l.title}</h2>
          {l.goal && <p className="muted">{l.goal}</p>}
          <ol className="plain-list">
            {(l.items ?? []).map((i) => (
              <li key={i.id} className="row">
                <span className="item-icon"><ItemIcon kind={i.kind} /></span>
                <span className="grow">{i.title}</span>
                <span className="muted">{KIND_LABEL[i.kind]}</span>
              </li>
            ))}
          </ol>
          <p className="muted" style={{ marginBottom: 0 }}>
            Module quiz: {l.questions.length} question{l.questions.length === 1 ? '' : 's'}
            {l.questions.length > 0 && ` (${[...new Set(l.questions.map((q) => TYPE_LABEL[q.type]))].join(', ')})`}
          </p>
        </Card>
      ))}
      <Card title="Final test">
        <p className="muted" style={{ margin: 0 }}>
          {course.questions.length} question{course.questions.length === 1 ? '' : 's'}
          {course.questions.length > 0 && ` (${[...new Set(course.questions.map((q) => TYPE_LABEL[q.type]))].join(', ')})`} · pass mark {course.pass_percentage}%
        </p>
      </Card>
    </div>
  )
}

export default CourseSummary
