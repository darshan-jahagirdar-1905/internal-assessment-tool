import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createCourseV2, duplicateCourse, listCourses, type CourseSummary } from '../../api/adminApi.ts'
import { ApiError } from '../../api/client.ts'
import { Card } from '../../components/ui.tsx'
import { statusBadge } from './courseStatus.ts'

// Create course, step 1 for a new course (architecture.md 8, 9.13): start
// from Blank, Copy a course (a duplicate as a new draft) or Paste an outline
// (each non-empty line becomes an empty module). Then the builder opens.

type Mode = 'blank' | 'copy' | 'outline'

const MODES: { mode: Mode; title: string; text: string }[] = [
  { mode: 'blank', title: 'Blank', text: 'Start with one empty module.' },
  { mode: 'copy', title: 'Copy a course', text: 'A new draft with everything from an existing course.' },
  { mode: 'outline', title: 'Paste an outline', text: 'One module for each line you paste.' },
]

function CreateCourse() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('blank')
  const [title, setTitle] = useState('')
  const [outline, setOutline] = useState('')
  const [courses, setCourses] = useState<CourseSummary[] | null>(null)
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (mode === 'copy' && courses === null) listCourses().then((r) => setCourses(r.courses)).catch(() => setError('Could not load the courses.'))
  }, [mode, courses])

  const lines = outline.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const course = mode === 'copy'
        ? await duplicateCourse(source)
        : await createCourseV2(title.trim(), mode === 'outline' ? lines : undefined)
      navigate(`/admin/courses/${course.id}/build?step=1`)
    } catch (err) {
      setError(err instanceof ApiError && err.message === 'too_many_modules' ? 'An outline can have 20 modules at most.' : 'Could not create the course.')
      setBusy(false)
    }
  }

  const canStart = mode === 'copy' ? Boolean(source) : Boolean(title.trim()) && (mode !== 'outline' || (lines.length > 0 && lines.length <= 20))

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <p style={{ margin: 0 }}><Link to="/admin">← Manage courses</Link></p>
          <h1>Create course</h1>
        </div>
      </div>
      <Card title="How do you want to start?">
        <div className="choice-grid" role="radiogroup" aria-label="Start from">
          {MODES.map((m) => (
            <label key={m.mode} className={`choice-card${mode === m.mode ? ' is-selected' : ''}`}>
              <input type="radio" name="mode" value={m.mode} checked={mode === m.mode} onChange={() => setMode(m.mode)} />
              <span className="choice-title">{m.title}</span>
              <span className="muted">{m.text}</span>
            </label>
          ))}
        </div>
        <form onSubmit={onSubmit} style={{ marginTop: 'var(--space-5)' }}>
          {error && <div className="alert alert-danger">{error}</div>}
          {mode !== 'copy' && (
            <div className="field">
              <label htmlFor="title">Course title</label>
              <input id="title" className="input" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Email Etiquette" />
            </div>
          )}
          {mode === 'outline' && (
            <div className="field">
              <label htmlFor="outline">Outline: one module title per line (20 at most)</label>
              <textarea id="outline" className="input" rows={8} value={outline} onChange={(e) => setOutline(e.target.value)}
                placeholder={'Writing clear emails\nChoosing the right channel\nStatus updates'} />
              <span className={lines.length > 20 ? 'error-text' : 'muted'}>{lines.length} module{lines.length === 1 ? '' : 's'}</span>
            </div>
          )}
          {mode === 'copy' && (
            <div className="field">
              <label htmlFor="source">Course to copy</label>
              <select id="source" className="input" required value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">{courses === null ? 'Loading…' : 'Choose a course'}</option>
                {courses?.map((c) => <option key={c.id} value={c.id}>{c.title} ({statusBadge[c.status].label})</option>)}
              </select>
              <span className="muted">The copy is a new draft named "… (copy)". Its PDFs and cover are shared with the original.</span>
            </div>
          )}
          <div className="row row-end">
            <button type="submit" className="button button-primary" disabled={busy || !canStart}>{busy ? 'Creating…' : 'Start building →'}</button>
          </div>
        </form>
      </Card>
    </div>
  )
}

export default CreateCourse
