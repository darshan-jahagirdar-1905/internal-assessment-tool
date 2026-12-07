import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getCourse, getPreview, type Course, type CoursePreview, type PreviewItem, type PreviewQuestion } from '../../api/adminApi.ts'
import { Card, EmptyState } from '../../components/ui.tsx'
import { ItemIcon } from '../learner/courseUi.tsx'
import { Reading } from '../learner/ItemPage.tsx'
import { QuestionInput, QuestionText } from '../learner/QuestionInput.tsx'
import { emptyAnswer, isAnswered, typeHint, type Answer } from '../learner/questionAnswers.ts'
import { isRightAnswer } from './builder/previewKey.ts'
import { fromCourse, KIND_LABEL, type DraftQuestion } from './builder/draft.ts'
import { formatDuration } from '../../lib/youtube.ts'

// Preview as learner (architecture.md 8): the course as learners see it
// (GET /admin/courses/:id/preview, no answer key), with everything open and
// nothing recorded. Answers are checked in the browser with the admin's own
// copy of the key (GET /admin/courses/:id).

function PreviewPage() {
  const { id = '' } = useParams()
  const [preview, setPreview] = useState<CoursePreview | null>(null)
  const [keys, setKeys] = useState<Map<string, DraftQuestion> | null>(null)
  const [course, setCourse] = useState<Course | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    Promise.all([getPreview(id), getCourse(id)])
      .then(([p, c]) => {
        setPreview(p)
        setCourse(c)
        const draft = fromCourse(c)
        const ids = [...c.levels.flatMap((l) => l.questions), ...c.questions].map((q) => q.id)
        const questions = [...draft.modules.flatMap((m) => m.questions), ...draft.final]
        setKeys(new Map(questions.map((q, i) => [ids[i] ?? '', q])))
      })
      .catch(() => setError(true))
  }, [id])

  if (error) return <EmptyState title="Course not found" text="It may have been removed." />
  if (!preview || !keys || !course) return <p className="muted">Loading…</p>

  const back = course.status === 'draft' ? `/admin/courses/${id}/build?step=${course.build_step}` : `/admin/courses/${id}`
  return (
    <div className="stack">
      <div className="alert alert-info preview-banner">
        Preview as learner: everything is open and nothing is recorded. <Link to={back}>← Back to {course.status === 'draft' ? 'the builder' : 'the course'}</Link>
      </div>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1>{preview.title}</h1>
          {preview.description && <p className="muted" style={{ margin: 0 }}>{preview.description}</p>}
        </div>
        <span className="points-chip">Up to {preview.points.available} pts</span>
      </div>

      {preview.levels.map((l) => (
        <Card key={l.id}>
          <div className="level-head">
            <span className="level-kicker">Module {l.position}</span>
            <span className="muted">{l.points.available} pts</span>
          </div>
          <h2 style={{ marginTop: 0 }}>{l.title || <em>Untitled</em>}</h2>
          {l.goal && <p className="muted">{l.goal}</p>}
          {l.items.length === 0 && <p className="muted">No items.</p>}
          {l.items.map((item) => <PreviewItemRow key={item.id} item={item} />)}
          <details className="module-details">
            <summary>Module quiz · {l.quiz.question_count} question{l.quiz.question_count === 1 ? '' : 's'}</summary>
            <PreviewQuestions questions={l.quiz.questions} keys={keys} />
          </details>
        </Card>
      ))}

      <Card>
        <div className="level-head">
          <span className="level-kicker">Final test</span>
          <span className="muted">up to 100 pts</span>
        </div>
        <details className="module-details">
          <summary>{preview.assessment.question_count} question{preview.assessment.question_count === 1 ? '' : 's'} (learners take it once and see only their score)</summary>
          <PreviewQuestions questions={preview.assessment.questions} keys={keys} />
        </details>
      </Card>
    </div>
  )
}

function PreviewItemRow({ item }: { item: PreviewItem }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="item-row">
      <div className="item-row-head">
        <span className="item-icon"><ItemIcon kind={item.kind} /></span>
        <div className="grow">
          <strong>{item.position}. {item.title}</strong>
          <div className="muted item-row-meta">
            {KIND_LABEL[item.kind]}{item.duration_seconds ? ` · ${formatDuration(item.duration_seconds)}` : ''} · {item.points} pts
          </div>
        </div>
        <button type="button" className="button button-secondary button-small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Close' : 'Open'}</button>
      </div>
      {open && (
        <div className="item-row-body">
          {item.video && (
            <div className="player-frame">
              <iframe src={`https://www.youtube-nocookie.com/embed/${item.video.youtube_video_id}`} title={item.title} allowFullScreen />
            </div>
          )}
          {item.file_url && (
            <>
              <iframe className="pdf-frame" src={item.file_url} title={item.title} />
              <p><a href={item.file_url} target="_blank" rel="noreferrer">Open PDF</a></p>
            </>
          )}
          {item.kind === 'reading' && <Reading text={item.body ?? ''} />}
          {item.kind === 'link' && item.url && <a className="button button-secondary" href={item.url} target="_blank" rel="noopener noreferrer">Open link</a>}
          <p className="muted">Learners then press Mark as done{item.kind === 'video' ? ' (videos finish at 80% watched)' : ''}.</p>
        </div>
      )}
    </div>
  )
}

function PreviewQuestions({ questions, keys }: { questions: PreviewQuestion[]; keys: Map<string, DraftQuestion> }) {
  if (questions.length === 0) return <p className="muted">No questions.</p>
  return (
    <ol className="preview-questions">
      {questions.map((q) => <li key={q.id}><PreviewQuestionCard question={q} answerKey={keys.get(q.id)} /></li>)}
    </ol>
  )
}

// One question as learners see it, with a Check against the admin's key. The
// draft key's options are matched to the preview's option ids by text.
function PreviewQuestionCard({ question, answerKey }: { question: PreviewQuestion; answerKey: DraftQuestion | undefined }) {
  const [answer, setAnswer] = useState<Answer>(() => emptyAnswer(question))
  const [result, setResult] = useState<boolean | null>(null)
  const hint = typeHint(question.type)

  function check() {
    if (!answerKey) return
    // Map preview option ids to the key's local option keys (same texts, 9.10).
    const keyOf = new Map(question.options.map((o) => [o.id, answerKey.options.find((k) => k.text.trim() === o.text)?.key ?? '']))
    const mapped: Answer = answer.kind === 'options' ? { kind: 'options', ids: answer.ids.map((x) => keyOf.get(x) ?? '') }
      : answer.kind === 'pairs' ? { kind: 'pairs', pairs: Object.fromEntries(Object.entries(answer.pairs).map(([k, v]) => [keyOf.get(k) ?? '', v])) }
      : answer.kind === 'order' ? { ...answer, ids: answer.ids.map((x) => keyOf.get(x) ?? '') }
      : answer
    setResult(isRightAnswer(answerKey, mapped))
  }

  return (
    <div className="question">
      <QuestionText question={question} />
      {hint && <p className="question-hint">{hint}</p>}
      <QuestionInput question={question} answer={answer} onChange={(a) => { setAnswer(a); setResult(null) }} />
      <div className="row" style={{ marginTop: 'var(--space-3)' }}>
        <button type="button" className="button button-secondary button-small" disabled={!isAnswered(question, answer) || !answerKey} onClick={check}>Check</button>
        {result !== null && <span className={`check-feedback ${result ? 'is-right' : 'is-wrong'}`} role="status">{result ? 'Right' : 'Not right yet'}</span>}
      </div>
    </div>
  )
}

export default PreviewPage
