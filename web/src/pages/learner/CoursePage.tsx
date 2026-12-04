import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { enroll, getCoursePage, type CourseItem, type CourseLevel, type CoursePage as Course } from '../../api/learnerApi.ts'
import { Badge, Card, EmptyState } from '../../components/ui.tsx'
import { Icon } from '../../components/Icon.tsx'
import { dueText } from './courseFormat.ts'
import { currentStep, itemMeta, itemPath, moduleDone, quizPath, testPath } from './coursePath.ts'
import { CourseCover, ItemIcon, ProgressBar } from './courseUi.tsx'

// Course page (architecture.md 8, 9.8, 9.9): points earned of available,
// then the module path. Cleared modules fold to one line, the current module
// shows its items (Resume on the next one) and its quiz, later modules show
// what they hold; the final test comes last.

type ModuleState = 'cleared' | 'current' | 'locked' | 'preview'

function CoursePage() {
  const { id = '' } = useParams()
  const [course, setCourse] = useState<Course | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [enrolling, setEnrolling] = useState(false)

  useEffect(() => {
    getCoursePage(id).then(setCourse).catch(() => setNotFound(true))
  }, [id])

  if (notFound) return <EmptyState title="Course not found" text="It may not be published yet." />
  if (!course) return <p className="muted">Loading…</p>

  async function onEnroll() {
    setEnrolling(true)
    setError(null)
    try {
      setCourse(await enroll(id))
    } catch {
      setError('Could not enroll. The course may have closed.')
    } finally {
      setEnrolling(false)
    }
  }

  const enrolled = Boolean(course.enrollment)
  const step = currentStep(course)
  const itemCount = course.levels.reduce((sum, l) => sum + l.items.length, 0)
  const cleared = course.levels.filter(moduleDone).length
  const pct = course.points.available > 0 ? Math.round((course.points.earned * 100) / course.points.available) : 0
  const testState = course.assessment.state
  // The current module: the first one not done.
  const current = course.levels.find((l) => !moduleDone(l))

  function stateOf(level: CourseLevel): ModuleState {
    if (!enrolled) return 'preview'
    if (moduleDone(level)) return 'cleared'
    return level === current && (level.unlocked || level.items.some((i) => i.unlocked)) ? 'current' : 'locked'
  }

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <p style={{ margin: 0 }}><Link to="/">← My learning</Link></p>
          <h1>{course.title}</h1>
          {dueText(course.due_at) && <p className={course.past_due ? 'error-text' : 'muted'} style={{ margin: 0 }}>{dueText(course.due_at)}</p>}
        </div>
        {!enrolled && course.status === 'published' && !course.past_due && (
          <button className="button button-primary" onClick={() => void onEnroll()} disabled={enrolling}>
            {enrolling ? 'Enrolling…' : 'Enroll'}
          </button>
        )}
      </div>
      {error && <div className="alert alert-danger">{error}</div>}
      {course.status === 'archived' && <div className="alert alert-info">This course has been closed. Your results are kept, and you can still open what you reached.</div>}
      {course.status === 'published' && course.past_due && enrolled && (
        <div className="alert alert-info">This course is past its due date. You can still open what you reached, but nothing more is recorded.</div>
      )}

      {(course.has_cover || course.description) && (
        <Card>
          {course.has_cover && <CourseCover courseId={course.id} />}
          {course.description && <p style={{ margin: 0 }}>{course.description}</p>}
        </Card>
      )}

      <Card>
        {enrolled ? (
          <div className="course-summary">
            <div className="grow">
              <strong>{course.points.earned} of {course.points.available} pts</strong>
              <ProgressBar value={pct} label={`${course.title} points`} />
              <p className="muted" style={{ margin: 'var(--space-2) 0 0' }}>
                {cleared} of {course.levels.length} module{course.levels.length === 1 ? '' : 's'} cleared
              </p>
            </div>
            {step && <Link className="button button-primary" to={step.to}>{step.kind === 'test' ? 'Go to the final test' : 'Resume'}</Link>}
          </div>
        ) : (
          <p style={{ margin: 0 }}>
            {course.levels.length} module{course.levels.length === 1 ? '' : 's'} · {itemCount} item{itemCount === 1 ? '' : 's'} · up to {course.points.available} pts.
            {course.status === 'published' && !course.past_due ? ' Enroll to start: work through each module, then clear its quiz to unlock the next.' : ''}
          </p>
        )}
      </Card>

      <ol className="level-path">
        {course.levels.map((level, index) => (
          <ModuleNode key={level.id} course={course} level={level} number={index + 1} state={stateOf(level)} nextItemId={step?.kind === 'item' ? step.item.id : null} />
        ))}
        <li className={`level-node is-final${testState === 'locked' || testState === 'not_enrolled' ? ' is-locked' : ''}`}>
          <span className="level-marker" aria-hidden="true">
            {testState === 'completed' ? <Icon name="check" /> : <Icon name="chart" />}
          </span>
          <FinalTestCard course={course} />
        </li>
      </ol>
    </div>
  )
}

function ModuleNode(props: { course: Course; level: CourseLevel; number: number; state: ModuleState; nextItemId: string | null }) {
  const { course, level, number, state } = props
  const marker = state === 'cleared' ? <Icon name="check" /> : state === 'locked' ? <span className="lock">🔒</span> : <strong>{number}</strong>
  const counts = `${level.items.length} item${level.items.length === 1 ? '' : 's'}${level.quiz.question_count > 0 ? ` · quiz of ${level.quiz.question_count} question${level.quiz.question_count === 1 ? '' : 's'}` : ''}`
  const nodeClass = state === 'cleared' ? 'is-passed' : state === 'current' ? 'is-open' : state === 'locked' ? 'is-locked' : ''

  return (
    <li className={`level-node ${nodeClass}`}>
      <span className="level-marker" aria-hidden="true">{marker}</span>
      <Card>
        <div className="level-head">
          <div>
            <div className="muted level-kicker">Module {number}</div>
            <h2 className="level-title">{level.title}</h2>
            {level.goal && state !== 'cleared' && <p className="muted" style={{ margin: 0 }}>{level.goal}</p>}
          </div>
          {state === 'cleared' && <Badge tone="ok">Cleared · {level.points.earned} pts</Badge>}
          {state === 'current' && <Badge tone="warn">{level.points.earned} of {level.points.available} pts</Badge>}
        </div>
        {state === 'cleared' && (
          <details className="module-details">
            <summary>Show items</summary>
            <ItemList course={course} items={level.items} nextItemId={null} />
            {level.quiz.question_count > 0 && <QuizRow course={course} level={level} />}
          </details>
        )}
        {state === 'current' && (
          <>
            <ItemList course={course} items={level.items} nextItemId={props.nextItemId} />
            {level.quiz.question_count > 0 && <QuizRow course={course} level={level} />}
          </>
        )}
        {state === 'locked' && <p className="muted" style={{ margin: 0 }}>{counts} · clear the module before it to unlock</p>}
        {state === 'preview' && (
          <>
            <ItemList course={course} items={level.items} nextItemId={null} />
            {level.quiz.question_count > 0 && <p className="muted" style={{ margin: 'var(--space-2) 0 0' }}>Then a quiz of {level.quiz.question_count} question{level.quiz.question_count === 1 ? '' : 's'}</p>}
          </>
        )}
      </Card>
    </li>
  )
}

function ItemList({ course, items, nextItemId }: { course: Course; items: CourseItem[]; nextItemId: string | null }) {
  const enrolled = Boolean(course.enrollment)
  return (
    <ol className="video-list">
      {items.map((item) => {
        const locked = !item.unlocked
        const watched = item.video?.watched_pct ?? 0
        const to = itemPath(course.id, item)
        return (
          <li key={item.id} className={`video-row${enrolled && locked ? ' is-locked' : ''}`}>
            <span className="video-status" aria-hidden="true">
              {item.done ? <Icon name="check" /> : enrolled && locked ? <span className="lock">🔒</span> : <ItemIcon kind={item.kind} />}
            </span>
            <div className="grow">
              <div className="video-title">{item.title}</div>
              <div className="muted">
                {itemMeta(item)} · {item.points} pts
                {item.kind === 'video' && watched > 0 && !item.done ? ` · ${watched}% watched` : ''}
              </div>
              {item.kind === 'video' && !item.done && watched > 0 && <ProgressBar value={watched} label={`${item.title} watched`} />}
            </div>
            {enrolled && (
              <span>
                {item.done ? (
                  <span className="row-actions">
                    <Badge tone="ok">Done</Badge>
                    <Link className="button button-secondary button-small" to={to}>{item.kind === 'video' ? 'Watch again' : 'Open again'}</Link>
                  </span>
                ) : locked ? (
                  <span className="muted">Locked</span>
                ) : (
                  <Link className={`button button-small ${item.id === nextItemId ? 'button-primary' : 'button-secondary'}`} to={to}>
                    {item.id === nextItemId ? 'Resume' : 'Open'}
                  </Link>
                )}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function QuizRow({ course, level }: { course: Course; level: CourseLevel }) {
  const q = level.quiz
  const to = quizPath(course.id, level.id)
  return (
    <div className={`video-row quiz-row${q.unlocked || q.cleared ? '' : ' is-locked'}`}>
      <span className="video-status" aria-hidden="true">{q.cleared ? <Icon name="check" /> : <Icon name="layers" />}</span>
      <div className="grow">
        <div className="video-title">Module quiz</div>
        <div className="muted">
          {q.question_count} question{q.question_count === 1 ? '' : 's'}, one at a time · get each one right to clear the module
          {!q.cleared && q.solved_count > 0 ? ` · ${q.solved_count} of ${q.question_count} solved` : ''}
        </div>
      </div>
      <span>
        {q.cleared ? <span className="row-actions"><Badge tone="ok">Cleared</Badge><Link className="button button-secondary button-small" to={to}>Practise</Link></span>
          : q.unlocked ? <Link className="button button-primary button-small" to={to}>{q.solved_count > 0 ? 'Continue the quiz' : 'Take the quiz'}</Link>
          : <span className="muted">Finish the items first</span>}
      </span>
    </div>
  )
}

function FinalTestCard({ course }: { course: Course }) {
  const a = course.assessment
  return (
    <Card title="Final test">
      <p style={{ marginTop: 0 }}>
        {a.question_count} question{a.question_count === 1 ? '' : 's'} · up to 100 pts. You can take it once; this is your score for the course.
      </p>
      {a.state === 'not_enrolled' && <p className="muted" style={{ marginBottom: 0 }}>Enroll and work through the course to unlock it.</p>}
      {a.state === 'locked' && <p className="muted" style={{ marginBottom: 0 }}>Unlocks when you’ve cleared every module.</p>}
      {(a.state === 'available' || a.state === 'in_progress') && (
        <div className="row-actions">
          <Link className="button button-primary" to={testPath(course.id)}>{a.state === 'available' ? 'Go to the final test' : 'Continue the final test'}</Link>
          <span className="muted">{a.state === 'available' ? 'Ready when you are.' : 'Your answers so far are saved.'}</span>
        </div>
      )}
      {a.state === 'completed' && a.score_pct !== null && (
        <div className="score"><span className="stat-value">{a.score_pct}%</span><span className="muted">Your score</span></div>
      )}
      {a.state === 'closed' && <p className="muted" style={{ marginBottom: 0 }}>This test is closed.</p>}
    </Card>
  )
}

export default CoursePage
