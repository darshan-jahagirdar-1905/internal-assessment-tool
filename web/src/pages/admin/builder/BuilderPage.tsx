import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getCourse, publishCourse, saveModules, updateCourseV2, type Course } from '../../../api/adminApi.ts'
import { ApiError } from '../../../api/client.ts'
import { saveErrorNotice, type Focus, type Notice } from './builderTypes.ts'
import { Badge, EmptyState } from '../../../components/ui.tsx'
import { fromCourse, saveProblems, toContent, type Draft } from './draft.ts'
import { StepBasics, type Details } from './StepBasics.tsx'
import { StepContent } from './StepContent.tsx'
import { StepQuizzes } from './StepQuizzes.tsx'
import { StepReview } from './StepReview.tsx'

// Create course, steps 1–4 (architecture.md 8, 9.13), for a draft:
// /admin/courses/:id/build?step=N. Admins move between the steps freely; the
// furthest step reached is stored (build_step) and shown in Manage courses.
// Everything is edited here and saved with Save draft: details with
// PUT /courses/:id, the path with PUT /courses/:id/content (V2 shape).

const STEPS = ['Basics', 'Modules & content', 'Quizzes & final test', 'Review & publish'] as const

function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

const detailsOf = (c: Course): Details => ({
  title: c.title, description: c.description ?? '', due: toLocalInput(c.due_at), pass_percentage: c.pass_percentage, cover_path: c.cover_path,
})

function BuilderPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const step = Math.min(4, Math.max(1, Number(params.get('step')) || 1))
  const [course, setCourse] = useState<Course | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [details, setDetails] = useState<Details | null>(null)
  const [draft, setDraft] = useState<Draft>({ modules: [], final: [] })
  const [dirty, setDirty] = useState({ details: false, content: false })
  const [notice, setNotice] = useState<Notice>(null)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0) // bumped on every save, for the Review step's checks

  const load = useCallback((c: Course, keepDetails = false) => {
    setCourse(c)
    if (!keepDetails) setDetails(detailsOf(c))
    setDraft(fromCourse(c))
  }, [])

  useEffect(() => {
    getCourse(id).then((c) => load(c)).catch(() => setLoadError(true))
  }, [id, load])

  // Remember the furthest step reached (build_step never goes down).
  useEffect(() => {
    if (!course || course.status !== 'draft' || step <= course.build_step) return
    updateCourseV2(id, { build_step: step as 1 | 2 | 3 | 4 })
      .then((c) => setCourse((prev) => (prev ? { ...prev, build_step: c.build_step } : c)))
      .catch(() => undefined)
  }, [course, id, step])

  const anyDirty = dirty.details || dirty.content
  useEffect(() => {
    if (!anyDirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [anyDirty])

  if (loadError) return <EmptyState title="Course not found" text="It may have been removed." />
  if (!course || !details) return <p className="muted">Loading…</p>
  if (course.status !== 'draft') return <Navigate to={`/admin/courses/${id}`} replace />

  const focus: Focus = {
    module: params.get('m') === 'final' ? 'final' : params.get('m') !== null ? Number(params.get('m')) : null,
    item: params.get('item') !== null ? Number(params.get('item')) : null,
    question: params.get('q') !== null ? Number(params.get('q')) : null,
  }
  function go(next: number, f: Partial<Focus> = {}) {
    const p: Record<string, string> = { step: String(next) }
    if (f.module !== undefined && f.module !== null) p.m = String(f.module)
    if (f.item !== undefined && f.item !== null) p.item = String(f.item)
    if (f.question !== undefined && f.question !== null) p.q = String(f.question)
    setParams(p)
    window.scrollTo(0, 0)
  }

  function editDraft(next: Draft) {
    setDraft(next)
    setDirty((d) => ({ ...d, content: true }))
  }
  function editDetails(next: Details) {
    setDetails(next)
    setDirty((d) => ({ ...d, details: true }))
  }

  // Saves what changed. Returns false when something stopped it.
  async function save(quiet = false): Promise<boolean> {
    if (!details) return false
    const blocking = saveProblems(draft)
    if (!details.title.trim()) blocking.unshift('The course needs a title (step 1).')
    if (blocking.length) {
      setNotice({ tone: 'danger', text: 'Fix these before saving:', list: blocking })
      return false
    }
    setBusy(true)
    if (!quiet) setNotice(null)
    try {
      let latest: Course | null = null
      if (dirty.details) {
        latest = await updateCourseV2(id, {
          title: details.title.trim(),
          description: details.description.trim() || null,
          due_at: details.due ? new Date(details.due).toISOString() : null,
          pass_percentage: details.pass_percentage,
          cover_path: details.cover_path,
        })
      }
      if (dirty.content) latest = await saveModules(id, toContent(draft))
      if (latest) load(latest, !dirty.details)
      if (dirty.details && latest) setDetails(detailsOf(latest))
      setDirty({ details: false, content: false })
      setVersion((v) => v + 1)
      if (!quiet) setNotice({ tone: 'ok', text: 'Draft saved.' })
      return true
    } catch (err) {
      setNotice(saveErrorNotice(err, 'Could not save the draft.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function preview() {
    if (anyDirty && !(await save(true))) return
    navigate(`/admin/courses/${id}/preview`)
  }

  async function publish() {
    if (anyDirty && !(await save(true))) return
    if (!window.confirm('Publish this course? Learners can then enroll, and its modules, items and questions are locked. Only the pass mark can change afterwards.')) return
    setBusy(true)
    try {
      await publishCourse(id)
      navigate(`/admin/courses/${id}`, { state: { notice: 'Course published. Assign it to people from its Results page.' } })
    } catch (err) {
      setVersion((v) => v + 1) // re-run the checks
      setNotice(err instanceof ApiError && err.message === 'cannot_publish'
        ? { tone: 'danger', text: 'This course can’t be published yet. Fix the problems listed below.' }
        : saveErrorNotice(err, 'Could not publish the course.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <p style={{ margin: 0 }}><Link to="/admin">← Manage courses</Link></p>
          <h1 className="row">{course.title} <Badge tone="warn">Draft · step {course.build_step} of 4</Badge></h1>
        </div>
        <div className="row">
          {anyDirty && <span className="unsaved">Unsaved changes</span>}
          <button type="button" className="button button-secondary" onClick={() => void preview()} disabled={busy}>Preview as learner</button>
          <button type="button" className="button button-primary" onClick={() => void save()} disabled={busy || !anyDirty}>Save draft</button>
        </div>
      </div>

      {notice && (
        <div className={`alert alert-${notice.tone}`} role="status">
          {notice.text}
          {notice.list && <ul>{notice.list.map((item) => <li key={item}>{item}</li>)}</ul>}
        </div>
      )}

      <div className="builder">
        <nav className="builder-rail" aria-label="Steps">
          <ol>
            {STEPS.map((label, i) => (
              <li key={label}>
                <button type="button" className={`builder-step${step === i + 1 ? ' is-current' : ''}${i + 1 <= course.build_step ? ' is-reached' : ''}`}
                  aria-current={step === i + 1 ? 'step' : undefined} onClick={() => go(i + 1)}>
                  <span className="builder-step-number">{i + 1}</span> {label}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="builder-main">
          {step === 1 && <StepBasics courseId={id} details={details} onChange={editDetails} setNotice={setNotice} />}
          {step === 2 && <StepContent courseId={id} draft={draft} focus={focus} go={go} onChange={editDraft} setNotice={setNotice} />}
          {step === 3 && <StepQuizzes draft={draft} focus={focus} go={go} onChange={editDraft} />}
          {step === 4 && (
            <StepReview courseId={id} draft={draft} details={details} onChange={editDetails} dirty={anyDirty}
              version={version} busy={busy} save={() => save()} publish={() => void publish()} go={go} />
          )}
          <div className="row row-end builder-footer">
            {step > 1 && <button type="button" className="button button-secondary" onClick={() => go(step - 1)}>← {STEPS[step - 2]}</button>}
            {step < 4 && <button type="button" className="button button-primary" onClick={() => go(step + 1)}>Next: {STEPS[step]} →</button>}
          </div>
        </div>
      </div>
    </div>
  )
}

export default BuilderPage
