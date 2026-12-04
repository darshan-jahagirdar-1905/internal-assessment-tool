import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client.ts'
import {
  getAttempt,
  getCoursePage,
  saveAnswer,
  startAttempt,
  submitAttempt,
  type AttemptQuestion,
  type CoursePage as Course,
} from '../../api/learnerApi.ts'
import { Card, EmptyState } from '../../components/ui.tsx'
import { useRefreshMe } from '../../lib/sessionContext.ts'
import { PointsEarned } from './courseUi.tsx'
import { QuestionInput, QuestionText } from './QuestionInput.tsx'
import { answerInput, isAnswered, savedAnswer, typeHint, type Answer } from './questionAnswers.ts'

// The final test (architecture.md 8, 9.2, 9.3, 9.10): start or resume, every
// question type, answers save as soon as they change, an unanswered warning
// before submitting, then the score and the points it earned. Learners never
// see pass/fail or correct answers.

type View =
  | { kind: 'loading' }
  | { kind: 'not_found' }
  | { kind: 'message'; course: Course; title: string; text: string }
  | { kind: 'start'; course: Course }
  | { kind: 'take'; attemptId: string; courseTitle: string; questions: AttemptQuestion[]; answers: Record<string, Answer> }
  | { kind: 'score'; courseTitle: string; score: number; points: number | null }

type SaveState = 'saving' | 'saved' | 'error'

const SAVE_DELAY_MS = 500
const RETRY_MS = 3000

function AssessmentPage() {
  const { id = '' } = useParams()
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    let course: Course
    try {
      course = await getCoursePage(id)
    } catch {
      setView({ kind: 'not_found' })
      return
    }
    const a = course.assessment
    if (a.state === 'in_progress' && a.attempt_id) {
      const attempt = await getAttempt(a.attempt_id)
      if (attempt.status === 'submitted') {
        setView({ kind: 'score', courseTitle: attempt.course_title, score: attempt.score_pct, points: null })
        return
      }
      const saved = new Map(attempt.answers.map((ans) => [ans.question_id, ans]))
      const answers = Object.fromEntries(attempt.questions.map((q) => [q.id, savedAnswer(q, saved.get(q.id))]))
      setView({ kind: 'take', attemptId: attempt.id, courseTitle: attempt.course_title, questions: attempt.questions, answers })
    } else if (a.state === 'completed' && a.score_pct !== null) {
      setView({ kind: 'score', courseTitle: course.title, score: a.score_pct, points: null })
    } else if (a.state === 'available') {
      setView({ kind: 'start', course })
    } else if (a.state === 'not_enrolled') {
      setView({ kind: 'message', course, title: 'Not enrolled', text: 'Enroll in this course and clear its modules to unlock the final test.' })
    } else if (a.state === 'locked') {
      setView({ kind: 'message', course, title: 'Locked', text: "The final test unlocks when you've cleared every module." })
    } else {
      setView({ kind: 'message', course, title: 'Final test closed', text: 'This test is no longer open.' })
    }
  }, [id])

  useEffect(() => {
    load().catch(() => setError('Could not load the final test. Check your connection and reload the page.'))
  }, [load])

  async function onStart() {
    setBusy(true)
    setError(null)
    try {
      await startAttempt(id)
      await load()
    } catch {
      setError('Could not start the final test. Reload the page and try again.')
    } finally {
      setBusy(false)
    }
  }

  const back = <p style={{ margin: 0 }}><Link to={`/courses/${id}`}>← Back to the course</Link></p>

  if (view.kind === 'loading') return error ? <div className="alert alert-danger">{error}</div> : <p className="muted">Loading…</p>
  if (view.kind === 'not_found') return <EmptyState title="Course not found" text="It may not be published yet." />
  if (view.kind === 'message') {
    return <div className="stack">{back}<EmptyState title={view.title} text={view.text} /></div>
  }
  if (view.kind === 'score') return <div className="stack">{back}<ScoreCard courseTitle={view.courseTitle} score={view.score} points={view.points} /></div>
  if (view.kind === 'start') {
    const count = view.course.assessment.question_count
    return (
      <div className="stack">
        {back}
        <h1 style={{ margin: 0 }}>{view.course.title}: final test</h1>
        {error && <div className="alert alert-danger">{error}</div>}
        <Card>
          <ul className="plain-list">
            <li>{count} question{count === 1 ? '' : 's'}.</li>
            <li>You can take it <strong>once</strong>.</li>
            <li>Each answer saves as soon as you give it. You can leave and come back to finish.</li>
            <li>Some questions give part marks: match pairs and order the steps.</li>
            <li>After you submit, you'll see your score. It earns you up to 100 points.</li>
          </ul>
          <button className="button button-primary" onClick={() => void onStart()} disabled={busy}>
            {busy ? 'Starting…' : 'Start the final test'}
          </button>
        </Card>
      </div>
    )
  }
  return (
    <TakeAssessment
      key={view.attemptId}
      attemptId={view.attemptId}
      courseId={id}
      courseTitle={view.courseTitle}
      questions={view.questions}
      initialAnswers={view.answers}
      onDone={(score, points) => setView({ kind: 'score', courseTitle: view.courseTitle, score, points })}
      onClosed={() => void load()}
    />
  )
}

function ScoreCard({ courseTitle, score, points }: { courseTitle: string; score: number; points: number | null }) {
  return (
    <Card>
      <p className="muted" style={{ marginTop: 0 }}>{courseTitle}</p>
      <div className="score"><span className="stat-value">{score}%</span><span className="muted">Your score</span></div>
      {points !== null && <p><PointsEarned points={points} /></p>}
      <p style={{ marginBottom: 0 }}>Your result has been recorded. <Link to="/">Back to My learning</Link></p>
    </Card>
  )
}

function TakeAssessment(props: {
  attemptId: string
  courseId: string
  courseTitle: string
  questions: AttemptQuestion[]
  initialAnswers: Record<string, Answer>
  onDone(score: number, points: number): void
  onClosed(): void
}) {
  const { attemptId, questions, onDone, onClosed } = props
  const refreshMe = useRefreshMe()
  const [answers, setAnswers] = useState<Record<string, Answer>>(props.initialAnswers)
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({})
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Save bookkeeping lives in refs so timers always see the latest values.
  const latest = useRef(props.initialAnswers)
  const timers = useRef(new Map<string, number>())
  const inFlight = useRef(new Set<string>())
  const dirty = useRef(new Set<string>())
  const stopped = useRef(false)

  const setSaveState = (qid: string, state: SaveState) => setSaveStates((s) => ({ ...s, [qid]: state }))

  function schedule(qid: string, delay: number) {
    window.clearTimeout(timers.current.get(qid))
    timers.current.set(qid, window.setTimeout(() => void flush(qid), delay))
  }

  async function flush(qid: string) {
    if (stopped.current) return
    if (inFlight.current.has(qid)) {
      dirty.current.add(qid)
      return
    }
    inFlight.current.add(qid)
    dirty.current.delete(qid)
    setSaveState(qid, 'saving')
    try {
      const q = questions.find((x) => x.id === qid)
      if (!q) return
      await saveAnswer(attemptId, answerInput(q, latest.current[qid]))
      if (!dirty.current.has(qid)) setSaveState(qid, 'saved')
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Submitted elsewhere (another tab) or closed by the due date.
        stopped.current = true
        onClosed()
        return
      }
      if (err instanceof ApiError && err.status === 401) {
        setError('Your session has ended. Sign in again; your saved answers are kept.')
      }
      setSaveState(qid, 'error')
      schedule(qid, RETRY_MS)
    } finally {
      inFlight.current.delete(qid)
      if (dirty.current.has(qid) && !stopped.current) void flush(qid)
    }
  }

  useEffect(() => {
    const pending = timers.current
    stopped.current = false
    return () => {
      stopped.current = true
      pending.forEach((t) => window.clearTimeout(t))
    }
  }, [])

  const unsaved = Object.values(saveStates).some((s) => s !== 'saved')
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  function onAnswer(q: AttemptQuestion, next: Answer) {
    latest.current = { ...latest.current, [q.id]: next }
    setAnswers(latest.current)
    setConfirming(false)
    // Shown as saving (and guarded on leaving the page) from the change, not
    // only once the short save delay has passed.
    setSaveState(q.id, 'saving')
    schedule(q.id, SAVE_DELAY_MS)
  }

  async function onSubmit() {
    setSubmitting(true)
    setError(null)
    stopped.current = true
    timers.current.forEach((t) => window.clearTimeout(t))
    // Every answer goes with the submit, so unsaved changes aren't lost.
    const snapshot = questions.map((q) => answerInput(q, latest.current[q.id]))
    try {
      const { score_pct, points_earned } = await submitAttempt(attemptId, snapshot)
      refreshMe()
      onDone(score_pct, points_earned)
    } catch (err) {
      stopped.current = false
      setSubmitting(false)
      setConfirming(false)
      setError(err instanceof ApiError && err.status === 401
        ? 'Your session has ended. Sign in again; your saved answers are kept.'
        : 'Could not submit. Check your connection and try again; your answers are still here.')
    }
  }

  const answered = questions.filter((q) => isAnswered(q, answers[q.id])).length
  const unanswered = questions.length - answered
  const states = Object.values(saveStates)
  const status = states.includes('saving') ? 'Saving…' : states.includes('error') ? 'Not saved, retrying…' : states.length ? 'All answers saved' : ''

  return (
    <div className="stack">
      <p style={{ margin: 0 }}><Link to={`/courses/${props.courseId}`}>← Back to the course</Link></p>
      <h1 style={{ margin: 0 }}>{props.courseTitle}: final test</h1>
      <div className="assessment-bar">
        <span>{answered} of {questions.length} answered</span>
        <span className={states.includes('error') ? 'error-text' : 'muted'} role="status" aria-live="polite">{status}</span>
      </div>
      {error && <div className="alert alert-danger">{error}</div>}

      {questions.map((q, i) => {
        return (
          <Card key={q.id}>
            <fieldset className="question">
              <legend>
                <span className="question-number">Question {i + 1}</span>
                <QuestionText question={q} />
                {typeHint(q.type) && <span className="muted question-hint">{typeHint(q.type)}</span>}
              </legend>
              <QuestionInput question={q} answer={answers[q.id]} disabled={submitting} onChange={(a) => onAnswer(q, a)} />
              {saveStates[q.id] === 'error' && <p className="error-text" style={{ margin: 0 }}>Not saved yet. Retrying…</p>}
            </fieldset>
          </Card>
        )
      })}

      <Card>
        {!confirming ? (
          <button className="button button-primary" onClick={() => setConfirming(true)} disabled={submitting}>Submit the final test</button>
        ) : (
          <div className="stack">
            <p style={{ margin: 0 }}>
              {unanswered > 0
                ? <><strong>{unanswered} question{unanswered === 1 ? '' : 's'} unanswered.</strong> Submit anyway? Unanswered questions score 0.</>
                : "Submit your answers? You can't change them afterwards."}
            </p>
            <div className="row-actions">
              <button className="button button-primary" onClick={() => void onSubmit()} disabled={submitting}>
                {submitting ? 'Submitting…' : unanswered > 0 ? 'Submit anyway' : 'Submit'}
              </button>
              <button className="button button-secondary" onClick={() => setConfirming(false)} disabled={submitting}>Keep answering</button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}

export default AssessmentPage
