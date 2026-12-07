import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client.ts'
import { checkQuizQuestion, getLevelQuiz, type AttemptQuestion, type LevelQuiz, type QuizCheck } from '../../api/learnerApi.ts'
import { Card, EmptyState } from '../../components/ui.tsx'
import { useRefreshMe } from '../../lib/sessionContext.ts'
import { coursePath, testPath } from './coursePath.ts'
import { PointsEarned, ProgressBar } from './courseUi.tsx'
import { QuestionInput, QuestionText } from './QuestionInput.tsx'
import { checkResponse, emptyAnswer, isAnswered, typeHint, type Answer, type Marks } from './questionAnswers.ts'

// A module quiz (architecture.md 8, 9.8): one question at a time. Answer,
// Check, and see whether it's right or which parts of your own answer are
// wrong (never the correct answer); fix it and check again as often as
// needed. Solved questions stay solved. When every question is solved the
// module is cleared. A cleared module's quiz opens as practice: checked the
// same way, nothing stored or earned.

const REFUSALS: Record<string, string> = {
  level_locked: 'Clear the module before this one first.',
  items_not_done: 'Finish this module’s items first.',
  past_due: 'This course is past its due date, so the quiz is closed.',
  course_not_open: 'This course is closed, so the quiz is closed.',
}

type Feedback = { questionId: string; correct: boolean; points: number; missed: boolean }

function LevelQuizPage() {
  const { id = '', levelId = '' } = useParams()
  const [quiz, setQuiz] = useState<LevelQuiz | null>(null)
  const [blocked, setBlocked] = useState<string | null>(null)

  useEffect(() => {
    setQuiz(null)
    setBlocked(null)
    getLevelQuiz(levelId)
      .then(setQuiz)
      .catch((err: unknown) => {
        setBlocked(err instanceof ApiError && REFUSALS[err.message] ? REFUSALS[err.message] : 'This quiz isn’t available.')
      })
  }, [levelId])

  const back = <p style={{ margin: 0 }}><Link to={coursePath(id)}>← Back to the course</Link></p>
  if (blocked) return <div className="stack">{back}<EmptyState title="Quiz locked" text={blocked} /></div>
  if (!quiz) return <p className="muted">Loading…</p>
  if (quiz.questions.length === 0) return <div className="stack">{back}<EmptyState title="No quiz" text="This module has no quiz questions." /></div>
  return <Quiz key={quiz.level.id} quiz={quiz} courseId={id} back={back} />
}

function Quiz({ quiz, courseId, back }: { quiz: LevelQuiz; courseId: string; back: React.ReactNode }) {
  const refreshMe = useRefreshMe()
  const practice = quiz.practice
  const questions = quiz.questions
  // Practice goes through every question again; otherwise solved ones stay solved.
  const [solved, setSolved] = useState<Set<string>>(() => new Set(practice ? [] : questions.filter((q) => q.solved).map((q) => q.id)))
  const [currentId, setCurrentId] = useState(() => (questions.find((q) => !solved.has(q.id)) ?? questions[0]).id)
  const [answers, setAnswers] = useState<Record<string, Answer>>(() => Object.fromEntries(questions.map((q) => [q.id, emptyAnswer(q)])))
  const [marks, setMarks] = useState<Record<string, Marks>>({})
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [earned, setEarned] = useState(0)
  const [cleared, setCleared] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const q = questions.find((x) => x.id === currentId) ?? questions[0]
  const answer = answers[q.id]
  const index = questions.indexOf(q)
  const allDone = solved.size === questions.length
  const right = feedback?.questionId === q.id && feedback.correct

  // The next unsolved question after this one, going round.
  function nextUnsolved(after: string, done: Set<string>): AttemptQuestion | null {
    const from = questions.findIndex((x) => x.id === after)
    for (let i = 1; i <= questions.length; i += 1) {
      const candidate = questions[(from + i) % questions.length]
      if (!done.has(candidate.id)) return candidate
    }
    return null
  }

  function goTo(next: AttemptQuestion) {
    setCurrentId(next.id)
    setFeedback(null)
    setError(null)
  }

  function onAnswer(next: Answer) {
    const previous = answers[q.id]
    setAnswers((a) => ({ ...a, [q.id]: next }))
    if (feedback?.questionId === q.id && !feedback.correct) setFeedback(null)
    // After a change, only the marks that still describe the answer stay:
    // options already checked wrong (still shaded red), and the pairs the learner didn't touch.
    setMarks((m) => {
      const old = m[q.id]
      if (!old) return m
      const kept: Marks = { ruledOut: old.ruledOut }
      if (old.pairs && next.kind === 'pairs' && previous.kind === 'pairs') {
        kept.pairs = Object.fromEntries(Object.entries(old.pairs).filter(([optionId]) => next.pairs[optionId] === previous.pairs[optionId]))
      }
      return { ...m, [q.id]: kept }
    })
  }

  // The one option picked was already checked wrong: nothing new to check.
  const alreadyWrong = answer.kind === 'options' && answer.ids.length === 1 && (marks[q.id]?.ruledOut ?? []).includes(answer.ids[0])

  async function onCheck() {
    setChecking(true)
    setError(null)
    try {
      const r = await checkQuizQuestion(quiz.level.id, q.id, checkResponse(answer))
      afterCheck(r)
    } catch (err) {
      setError(
        err instanceof ApiError && REFUSALS[err.message] ? REFUSALS[err.message]
          : err instanceof ApiError && err.status === 401 ? 'Your session has ended. Sign in again; solved questions are kept.'
          : 'Could not check your answer. Try again.',
      )
    } finally {
      setChecking(false)
    }
  }

  function afterCheck(r: QuizCheck) {
    if (r.points_earned > 0) {
      setEarned((e) => e + r.points_earned)
      refreshMe()
    }
    if (r.correct) {
      setSolved((s) => new Set(s).add(q.id))
      setMarks((m) => ({ ...m, [q.id]: {} }))
      setFeedback({ questionId: q.id, correct: true, points: r.points_earned, missed: false })
      if (r.module_cleared) setCleared(true)
      return
    }
    const parts = r.parts
    const m: Marks = { ruledOut: marks[q.id]?.ruledOut ?? [] }
    let missed = false
    if (answer.kind === 'options' && parts && !Array.isArray(parts) && 'selected' in parts) {
      m.options = parts.selected as Record<string, boolean>
      missed = Boolean(parts.missed)
    } else if (answer.kind === 'options') {
      // One-option types: the chosen option is wrong. It stays shaded red
      // (and stays selectable) until the learner picks another.
      m.ruledOut = [...(m.ruledOut ?? []), ...answer.ids]
    } else if (answer.kind === 'pairs' && parts && !Array.isArray(parts)) {
      m.pairs = parts as Record<string, boolean>
    } else if (answer.kind === 'order' && Array.isArray(parts)) {
      m.positions = parts
    }
    setMarks((all) => ({ ...all, [q.id]: m }))
    setFeedback({ questionId: q.id, correct: false, points: 0, missed })
  }

  const nextModule = quiz.next_level
  if (cleared || (allDone && !practice)) {
    return (
      <div className="stack">
        {back}
        <Card>
          <div className="quiz-result is-passed" role="status">
            <div className="stat-value">Module cleared</div>
            <PointsEarned points={earned} />
          </div>
          <p>
            {quiz.level.title}: every question right.{' '}
            {nextModule ? `The next module, ${nextModule.title}, is unlocked.` : 'Every module is done: the final test is next.'}
          </p>
          <Link className="button button-primary" to={nextModule ? coursePath(courseId) : testPath(courseId)}>
            {nextModule ? 'Continue to the next module' : 'Go to the final test'}
          </Link>
        </Card>
      </div>
    )
  }
  if (allDone && practice) {
    return (
      <div className="stack">
        {back}
        <Card>
          <div className="quiz-result is-passed" role="status"><div className="stat-value">Practice done</div></div>
          <p>Every question right again. Practice isn’t recorded and earns no points.</p>
          <Link className="button button-primary" to={coursePath(courseId)}>Back to the course</Link>
        </Card>
      </div>
    )
  }

  const pct = Math.round((solved.size * 100) / questions.length)
  const next = nextUnsolved(q.id, solved)
  const m = marks[q.id]
  return (
    <div className="stack">
      {back}
      <div>
        <p className="muted" style={{ margin: 0 }}>{quiz.course.title}</p>
        <h1 style={{ margin: 0 }}>{quiz.level.title}: module quiz</h1>
      </div>
      {practice && <div className="alert alert-info">You’ve cleared this module. This is practice: answers are checked, but nothing is recorded or earned.</div>}

      <div className="quiz-progress">
        <span>{solved.size} of {questions.length} solved</span>
        {earned > 0 && <span className="muted">{earned} pts earned</span>}
        <ProgressBar value={pct} label="Questions solved" />
      </div>

      <Card>
        <fieldset className="question" disabled={checking}>
          <legend>
            <span className="question-number">Question {index + 1} of {questions.length}{solved.has(q.id) ? ' · solved' : ''}</span>
            <QuestionText question={q} />
            {typeHint(q.type) && <span className="muted question-hint">{typeHint(q.type)}</span>}
          </legend>
          <QuestionInput question={q} answer={answer} marks={right ? undefined : m} disabled={right || solved.has(q.id)} onChange={onAnswer} />
        </fieldset>

        {feedback?.questionId === q.id && (
          <div className={`check-feedback ${feedback.correct ? 'is-right' : 'is-wrong'}`} role="status">
            {feedback.correct ? (
              <><strong>Right!</strong> <PointsEarned points={feedback.points} /></>
            ) : (
              <><strong>Not quite.</strong> {wrongHint(q, feedback.missed)}</>
            )}
          </div>
        )}
        {error && <div className="alert alert-danger" style={{ marginTop: 'var(--space-3)' }}>{error}</div>}

        <div className="row-actions quiz-actions">
          {right || solved.has(q.id) ? (
            next && <button className="button button-primary" onClick={() => goTo(next)}>Next question</button>
          ) : (
            <>
              <button className="button button-primary" onClick={() => void onCheck()} disabled={checking || (!isAnswered(q, answer) && answer.kind !== 'order') || alreadyWrong}>
                {checking ? 'Checking…' : 'Check'}
              </button>
              {next && next.id !== q.id && <button className="button button-secondary" onClick={() => goTo(next)} disabled={checking}>Skip for now</button>}
            </>
          )}
        </div>
      </Card>
    </div>
  )
}

function wrongHint(q: AttemptQuestion, missed: boolean): string {
  switch (q.type) {
    case 'multiple': return missed ? 'Your picks are marked, and you missed some. Fix it and check again.' : 'Your picks are marked. Fix it and check again.'
    case 'matching': return 'Each pair is marked. Re-pair the wrong ones and check again.'
    case 'ordering': return 'Steps in the right place are marked right. Move the others and check again.'
    case 'fill_blank': return 'Try again.'
    default: return 'That answer isn’t right. Pick another and check again.'
  }
}

export default LevelQuizPage
