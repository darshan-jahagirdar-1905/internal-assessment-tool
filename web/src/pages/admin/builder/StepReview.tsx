import { useEffect, useState } from 'react'
import { getPublishCheck, type PublishCheck, type PublishProblem } from '../../../api/adminApi.ts'
import { Card } from '../../../components/ui.tsx'
import type { Focus } from './builderTypes.ts'
import type { Draft } from './draft.ts'
import type { Details } from './StepBasics.tsx'

// Step 4, Review & publish (architecture.md 9.13): the pass mark, then every
// publish check (GET /courses/:id/publish-check, the same checks Publish
// runs) with a link to the step and item that fixes it, then Publish.

type Props = {
  courseId: string
  draft: Draft
  details: Details
  onChange(d: Details): void
  dirty: boolean
  version: number
  busy: boolean
  save(): Promise<boolean>
  publish(): void
  go(step: number, f?: Partial<Focus>): void
}

// Where a problem is fixed, as builder focus (module, item or question index).
function focusOf(p: PublishProblem, draft: Draft): Partial<Focus> {
  const m = draft.modules.findIndex((x) => x.id === p.level_id)
  if (p.question_id) {
    if (m >= 0) return { module: m, question: draft.modules[m].questions.findIndex((q) => q.id === p.question_id) }
    return { module: 'final', question: draft.final.findIndex((q) => q.id === p.question_id) }
  }
  if (p.step === 3 && !p.level_id) return { module: 'final' }
  if (m < 0) return {}
  return { module: m, item: p.item_id ? draft.modules[m].items.findIndex((i) => i.id === p.item_id) : null }
}

export function StepReview({ courseId, draft, details, onChange, dirty, version, busy, save, publish, go }: Props) {
  const [check, setCheck] = useState<PublishCheck | null>(null)
  const [checkError, setCheckError] = useState(false)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (dirty) return
    let live = true
    setChecking(true)
    setCheckError(false)
    getPublishCheck(courseId)
      .then((c) => { if (live) setCheck(c) })
      .catch(() => { if (live) setCheckError(true) })
      .finally(() => { if (live) setChecking(false) })
    return () => { live = false }
  }, [courseId, version, dirty])

  const items = draft.modules.reduce((n, m) => n + m.items.length, 0)
  const quizQuestions = draft.modules.reduce((n, m) => n + m.questions.length, 0)
  const ready = !dirty && !checking && check !== null && check.problems.length === 0

  return (
    <div className="stack">
      <Card title="Pass mark">
        <div className="row">
          <label htmlFor="pass">Final test pass mark (%)</label>
          <input id="pass" className="input" style={{ width: 100 }} type="number" min={1} max={100} required value={details.pass_percentage}
            onChange={(e) => onChange({ ...details, pass_percentage: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} />
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Learners never see pass or fail; only their score. You can change the pass mark after publishing, and results update straight away.
        </p>
      </Card>

      <Card title="Summary">
        <p style={{ margin: 0 }}>
          {draft.modules.length} module{draft.modules.length === 1 ? '' : 's'}, {items} item{items === 1 ? '' : 's'},
          {' '}{quizQuestions} module quiz question{quizQuestions === 1 ? '' : 's'}, {draft.final.length} final-test question{draft.final.length === 1 ? '' : 's'}.
        </p>
      </Card>

      <Card title="Publish checks">
        {dirty ? (
          <div className="row">
            <span>Save your changes to run the checks.</span>
            <button type="button" className="button button-primary" disabled={busy} onClick={() => void save()}>Save draft</button>
          </div>
        ) : checking && !check ? (
          <p className="muted">Checking the course (videos and PDFs too)…</p>
        ) : checkError ? (
          <div className="alert alert-danger">Could not run the checks. Try again in a moment.</div>
        ) : check && check.problems.length === 0 ? (
          <div className="alert alert-ok">Everything is ready to publish.</div>
        ) : check && (
          <>
            <p style={{ marginTop: 0 }}>{check.problems.length} thing{check.problems.length === 1 ? '' : 's'} to fix before publishing:</p>
            <ul className="problem-list">
              {check.checks === 'v2'
                ? check.problems.map((p, i) => (
                  <li key={i}>
                    <span>{p.message}</span>{' '}
                    <button type="button" className="link-button" onClick={() => go(p.step, focusOf(p, draft))}>
                      Fix in step {p.step} →
                    </button>
                  </li>
                ))
                : check.problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </>
        )}
        <div className="row row-end" style={{ marginTop: 'var(--space-4)' }}>
          {checking && check && <span className="muted">Checking…</span>}
          <button type="button" className="button button-primary" disabled={busy || !ready} onClick={publish}
            title={ready ? undefined : 'Fix every problem above first'}>Publish</button>
        </div>
      </Card>
    </div>
  )
}
