import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getCoursePage, listMyCourses, type CourseListItem, type CoursePage } from '../../api/learnerApi.ts'
import { Icon } from '../../components/Icon.tsx'
import { Card, EmptyState, StatTile } from '../../components/ui.tsx'
import { useMe } from '../../lib/sessionContext.ts'
import { dueText } from './courseFormat.ts'
import { currentStep, itemMeta, moduleDone, moduleOf, stepLabel } from './coursePath.ts'
import { EnrollmentBadge, ItemIcon, ProgressBar } from './courseUi.tsx'

// My learning (architecture.md 8): points and rank, a Continue card for the
// course in progress, my courses, and how points are earned.
function Dashboard() {
  const me = useMe()
  const firstName = (me.full_name ?? me.email).split(/[ @.]/)[0]
  const [courses, setCourses] = useState<CourseListItem[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    listMyCourses().then((r) => setCourses(r.courses)).catch(() => setError(true))
  }, [])

  const mine = (courses ?? []).filter((c) => c.enrollment)
  const completed = mine.filter((c) => c.enrollment?.status === 'completed').length
  const cleared = mine.reduce((sum, c) => sum + (c.enrollment?.levels_cleared ?? 0), 0)
  const firstTime = mine.reduce((sum, c) => sum + (c.enrollment?.levels_first_time ?? 0), 0)
  const available = (courses ?? []).filter((c) => !c.enrollment && c.status === 'published').length
  // The most recent enrollment still being worked on.
  const inProgress = mine.find((c) => c.enrollment?.status !== 'completed' && c.status === 'published')

  const { total, last_7_days, rank, next_rank } = me.points
  const rankPct = next_rank ? Math.round(((total - rank.min) * 100) / (next_rank.min - rank.min)) : 100

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>Welcome back, {firstName}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {next_rank ? `${next_rank.min - total} more points to reach ${next_rank.name}.` : `You've reached the top rank, ${rank.name}.`}
          </p>
        </div>
      </div>
      <div className="grid grid-stats">
        <StatTile icon="star" value={total} label={last_7_days > 0 ? `Points · +${last_7_days} in the last 7 days` : 'Points'} />
        <div className="card stat">
          <span className="stat-icon"><Icon name="trophy" size={40} /></span>
          <div className="grow">
            <div className="stat-value">{rank.name}</div>
            <div className="stat-label">{next_rank ? `Rank · ${next_rank.name} at ${next_rank.min} pts` : 'Rank · top rank'}</div>
            <ProgressBar value={rankPct} label={`Progress to ${next_rank?.name ?? rank.name}`} />
          </div>
        </div>
        <StatTile
          icon="layers"
          value={cleared}
          label={cleared > 0 ? `Modules cleared · ${firstTime} all right first time` : 'Modules cleared'}
        />
        <StatTile icon="check" value={completed} label="Courses completed" />
      </div>

      {inProgress && <ContinueCard key={inProgress.id} courseId={inProgress.id} />}

      <Card title="My courses">
        {error && <div className="alert alert-danger">Could not load your courses.</div>}
        {!courses && !error && <p className="muted">Loading…</p>}
        {courses && mine.length === 0 && (
          <EmptyState
            title="No courses yet"
            text={available > 0 ? 'Browse the course catalog to enroll.' : 'Courses you enroll in or are assigned will show here.'}
          />
        )}
        {mine.length > 0 && (
          <div className="grid grid-cards">
            {mine.map((c) => {
              const e = c.enrollment!
              const pct = c.points_available > 0 ? Math.round((e.points_earned * 100) / c.points_available) : 0
              return (
                <Link key={c.id} to={`/courses/${c.id}`} className="course-card">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="course-card-title">{c.title}</span>
                    <EnrollmentBadge course={c} />
                  </div>
                  {e.status === 'completed' && e.score_pct !== null && (
                    <p className="course-card-meta">Your score: <strong>{e.score_pct}%</strong></p>
                  )}
                  <p className="course-card-meta">
                    {e.levels_cleared} of {c.level_count} module{c.level_count === 1 ? '' : 's'} cleared · {e.items_done} of {c.item_count} items done
                  </p>
                  <p className="course-card-meta">{e.points_earned} of {c.points_available} pts</p>
                  <ProgressBar value={pct} label={`${c.title} points`} />
                  {dueText(c.due_at) && <p className="course-card-meta">{dueText(c.due_at)}</p>}
                  {e.source === 'admin' && <p className="course-card-meta">Assigned by HR</p>}
                </Link>
              )
            })}
          </div>
        )}
        {courses && available > 0 && (
          <p style={{ marginBottom: 0 }}><Link to="/courses">See all {available} available course{available === 1 ? '' : 's'} →</Link></p>
        )}
      </Card>

      <Card title="How you earn points">
        <ul className="points-list">
          <li><span>Finish a video</span><strong>10</strong></li>
          <li><span>Finish slides, a document, a reading or a link</span><strong>5</strong></li>
          <li><span>A module-quiz question right at the first check</span><strong>10</strong></li>
          <li><span>A module-quiz question right after another try</span><strong>5</strong></li>
          <li><span>Clear a module</span><strong>+20</strong></li>
          <li><span>The final test</span><strong>your score %</strong></li>
          <li><span>Complete a course</span><strong>+50</strong></li>
        </ul>
        <p className="muted" style={{ marginBottom: 0 }}>
          Ranks: Starter, Learner (100), Contributor (300), Achiever (600), Expert (1000). Points are just for you: they never change your score.
        </p>
      </Card>
    </div>
  )
}

// The course in progress: where I am on its path and the next thing to do.
function ContinueCard({ courseId }: { courseId: string }) {
  const [course, setCourse] = useState<CoursePage | null>(null)

  useEffect(() => {
    getCoursePage(courseId).then(setCourse).catch(() => undefined)
  }, [courseId])

  if (!course) return null
  const step = currentStep(course)
  const level = step && step.kind !== 'test' ? step.level : course.levels.find((l) => !moduleDone(l))
  const pct = course.points.available > 0 ? Math.round((course.points.earned * 100) / course.points.available) : 0

  return (
    <section className="card continue-card">
      <div className="muted level-kicker">Continue</div>
      <h2 className="level-title">{course.title}</h2>
      <p className="muted" style={{ margin: 0 }}>
        {level ? `${moduleOf(course, level)}: ${level.title}` : 'Every module cleared'}
      </p>
      <div className="continue-points">
        <span>{course.points.earned} of {course.points.available} pts</span>
        <ProgressBar value={pct} label={`${course.title} points`} />
      </div>
      {step ? (
        <div className="continue-next">
          {step.kind === 'item' && <span className="item-icon"><ItemIcon kind={step.item.kind} /></span>}
          <div className="grow">
            <div className="video-title">
              {step.kind === 'item' ? step.item.title : step.kind === 'quiz' ? 'Module quiz' : 'Final test'}
            </div>
            <div className="muted">
              {step.kind === 'item' && `${itemMeta(step.item)} · ${step.item.points} pts`}
              {step.kind === 'quiz' && `${step.level.quiz.question_count - step.level.quiz.solved_count} question${step.level.quiz.question_count - step.level.quiz.solved_count === 1 ? '' : 's'} left`}
              {step.kind === 'test' && `${course.assessment.question_count} questions · up to 100 pts`}
            </div>
          </div>
          <Link className="button button-primary" to={step.to}>
            {step.kind === 'item' ? 'Continue' : stepLabel(step)}
          </Link>
        </div>
      ) : (
        <Link className="button button-secondary" to={`/courses/${course.id}`}>Open course</Link>
      )}
    </section>
  )
}

export default Dashboard
