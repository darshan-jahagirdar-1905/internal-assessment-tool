import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client.ts'
import { getCoursePage, markItemDone, openItem, type CoursePage as Course, type OpenedItem } from '../../api/learnerApi.ts'
import { Card, EmptyState } from '../../components/ui.tsx'
import { useRefreshMe } from '../../lib/sessionContext.ts'
import { itemPath, KIND_LABEL, moduleOf, stepAfter, stepLabel } from './coursePath.ts'
import { PointsEarned } from './courseUi.tsx'

// Slides, document, reading or link item (architecture.md 8, 9.9, 9.12).
// Opening the page records "opened" and fetches what to show: a signed PDF
// link (about 10 minutes), the reading's text or the link's address. Then
// Mark as done. After the due date or once the course is closed, the item
// opens read-only and Mark as done isn't offered.

// Signed PDF links last about 10 minutes; links to open are refreshed before.
const REFRESH_LINK_MS = 8 * 60 * 1000

const REFUSALS: Record<string, string> = {
  lesson_locked: 'Finish the items before this one first. Items unlock in order.',
  not_opened: 'Open the item first.',
  past_due: "This course's due date has passed, so nothing more is recorded.",
  course_not_open: 'This course is closed, so nothing more is recorded.',
}

function ItemPage() {
  const { id = '', lessonId = '' } = useParams()
  const [course, setCourse] = useState<Course | null>(null)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    setCourse(null)
    setNotFound(false)
    getCoursePage(id).then(setCourse).catch(() => setNotFound(true))
  }, [id, lessonId])

  if (notFound) return <EmptyState title="Course not found" text="It may not be published yet." />
  if (!course) return <p className="muted">Loading…</p>

  const level = course.levels.find((l) => l.items.some((i) => i.id === lessonId))
  const item = level?.items.find((i) => i.id === lessonId)
  const back = <p style={{ margin: 0 }}><Link to={`/courses/${course.id}`}>← {course.title}</Link></p>

  if (!level || !item) return <div className="stack">{back}<EmptyState title="Item not found" text="It may have been removed from this course." /></div>
  if (item.kind === 'video') return <Navigate to={itemPath(course.id, item)} replace />
  if (!course.enrollment || !item.unlocked) {
    return (
      <div className="stack">
        {back}
        <EmptyState title={item.title} text={course.enrollment ? REFUSALS.lesson_locked : 'Enroll in this course to start it.'} />
      </div>
    )
  }

  const after = stepAfter(course, item.id)
  return (
    <div className="stack">
      <div>
        {back}
        <h1 style={{ marginBottom: 0 }}>{item.title}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {moduleOf(course, level)}: {level.title} · {KIND_LABEL[item.kind]} · {item.points} pts
        </p>
      </div>
      <OpenItem key={item.id} lessonId={item.id} title={item.title} points={item.points} after={{ to: after.to, label: stepLabel(after) }} />
    </div>
  )
}

function OpenItem(props: { lessonId: string; title: string; points: number; after: { to: string; label: string } }) {
  const { lessonId, title, points, after } = props
  const refreshMe = useRefreshMe()
  const [opened, setOpened] = useState<OpenedItem | null>(null)
  const [frameUrl, setFrameUrl] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [earned, setEarned] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () =>
      openItem(lessonId)
        .then((o) => {
          if (cancelled) return
          setOpened(o)
          setDone(o.done)
          // The PDF in the page keeps its first link (a new one would reload
          // it); only the "Open" button's link is refreshed.
          if (o.kind === 'slides' || o.kind === 'document') setFrameUrl((u) => u ?? o.url)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          setProblem(err instanceof ApiError && REFUSALS[err.message] ? REFUSALS[err.message] : 'Could not open this item. Reload the page to try again.')
        })
    void load()
    const timer = window.setInterval(() => {
      if (!document.hidden) void load()
    }, REFRESH_LINK_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [lessonId])

  async function onDone() {
    setBusy(true)
    setError(null)
    try {
      const r = await markItemDone(lessonId)
      setDone(true)
      setEarned(r.points_earned)
      if (r.points_earned > 0) refreshMe()
    } catch (err) {
      setError(err instanceof ApiError && REFUSALS[err.message] ? REFUSALS[err.message] : 'Could not mark it as done. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (problem) return <div className="alert alert-danger">{problem}</div>
  if (!opened) return <p className="muted">Opening…</p>

  return (
    <>
      {opened.read_only && <div className="alert alert-info">This course is closed or past its due date: you can view this item, but nothing more is recorded.</div>}
      {opened.kind === 'reading' && <Card><Reading text={opened.body} /></Card>}
      {(opened.kind === 'slides' || opened.kind === 'document') && (
        <Card>
          {frameUrl && <iframe className="pdf-frame" src={frameUrl} title={title} />}
          <p className="pdf-actions">
            <a className="button button-secondary" href={opened.url} target="_blank" rel="noopener noreferrer">Open PDF</a>
            <span className="muted pdf-hint">Opens in a new tab or your phone’s PDF viewer.</span>
          </p>
        </Card>
      )}
      {opened.kind === 'link' && (
        <Card>
          <p style={{ marginTop: 0 }}>This item is a web page outside the platform. Open it, read it, then come back to mark it as done.</p>
          <p className="muted" style={{ wordBreak: 'break-all' }}>{opened.url}</p>
          <a className="button button-secondary" href={opened.url} target="_blank" rel="noopener noreferrer">Open link</a>
        </Card>
      )}

      {error && <div className="alert alert-danger">{error}</div>}
      <Card>
        <div className="player-progress">
          <div className="grow">
            {done ? (
              <>
                <strong>Done</strong> <PointsEarned points={earned} />
                <p className="muted" style={{ margin: 'var(--space-2) 0 0' }}>On to the next step.</p>
              </>
            ) : opened.read_only ? (
              <p className="muted" style={{ margin: 0 }}>Mark as done isn’t available any more.</p>
            ) : (
              <p className="muted" style={{ margin: 0 }}>When you’ve finished, mark it as done ({points} pts).</p>
            )}
          </div>
          {!done && !opened.read_only && (
            <button className="button button-primary" onClick={() => void onDone()} disabled={busy}>
              {busy ? 'Saving…' : 'Mark as done'}
            </button>
          )}
          {done && <Link className="button button-primary" to={after.to}>{after.label}</Link>}
        </div>
      </Card>
    </>
  )
}

// Readings are plain text (9.9): blank lines split paragraphs, line breaks
// stay, and http(s) addresses become links. React escapes everything else.
export function Reading({ text }: { text: string }) {
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim())
  return (
    <div className="reading">
      {paragraphs.map((p, i) => (
        <p key={i}>
          {p.split('\n').map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              {linkify(line)}
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}

const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/g

function linkify(line: string): ReactNode[] {
  return line.split(URL_PATTERN).map((part, i) => {
    if (i % 2 === 0) return part
    // Trailing punctuation belongs to the sentence, not the address.
    const [, url, tail] = /^(.*?)([.,;:!?)]*)$/.exec(part) ?? [part, part, '']
    return (
      <span key={i}>
        <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
        {tail}
      </span>
    )
  })
}

export default ItemPage
