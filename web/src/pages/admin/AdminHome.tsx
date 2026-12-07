import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCourses, type CourseStatus, type CoursesSummary, type CourseSummary } from '../../api/adminApi.ts'
import { Badge, Card, EmptyState, StatTile } from '../../components/ui.tsx'
import { statusBadge } from './courseStatus.ts'

// Manage courses (architecture.md 8): tiles, tabs, search, and the course
// table with Continue building (drafts) or Results.

type Tab = 'all' | CourseStatus
const TABS: { tab: Tab; label: string }[] = [
  { tab: 'all', label: 'All' }, { tab: 'published', label: 'Published' }, { tab: 'draft', label: 'Drafts' }, { tab: 'archived', label: 'Archived' },
]

function AdminHome() {
  const [data, setData] = useState<{ summary: CoursesSummary; courses: CourseSummary[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('all')
  const [search, setSearch] = useState('')

  useEffect(() => {
    listCourses().then(setData).catch(() => setError('Could not load courses.'))
  }, [])

  const q = search.trim().toLowerCase()
  const shown = data?.courses.filter((c) => (tab === 'all' || c.status === tab) && (!q || c.title.toLowerCase().includes(q))) ?? []
  const count = (t: Tab) => data?.courses.filter((c) => t === 'all' || c.status === t).length ?? 0

  return (
    <div className="stack">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Manage courses</h1>
        <Link className="button button-primary" to="/admin/create">+ Create course</Link>
      </div>

      {data && (
        <div className="grid grid-stats">
          <StatTile icon="book" value={data.summary.published} label="Published" />
          <StatTile icon="layers" value={data.summary.drafts} label="Drafts" />
          <StatTile icon="users" value={data.summary.learners} label="Learners enrolled" />
          <StatTile icon="trophy" value={data.summary.completions} label="Completions" />
        </div>
      )}

      <Card>
        <div className="toolbar">
          <div className="tabs" role="tablist" aria-label="Course status">
            {TABS.map((t) => (
              <button key={t.tab} type="button" role="tab" aria-selected={tab === t.tab} className={`tab${tab === t.tab ? ' is-current' : ''}`} onClick={() => setTab(t.tab)}>
                {t.label} <span className="muted">{count(t.tab)}</span>
              </button>
            ))}
          </div>
          <input className="input search" type="search" placeholder="Search courses" aria-label="Search courses" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {error && <div className="alert alert-danger">{error}</div>}
        {data === null && !error && <p className="muted">Loading…</p>}
        {data && data.courses.length === 0 && <EmptyState title="No courses yet" text="Create your first course." />}
        {data && data.courses.length > 0 && shown.length === 0 && <EmptyState title="No courses match" />}
        {shown.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Status</th>
                  <th>Modules</th>
                  <th>Items</th>
                  <th>Questions</th>
                  <th>Enrolled</th>
                  <th>Completed</th>
                  <th>Avg. score</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={c.status === 'draft' ? `/admin/courses/${c.id}/build?step=${c.build_step}` : `/admin/courses/${c.id}`}>{c.title}</Link>
                    </td>
                    <td>
                      <Badge tone={statusBadge[c.status].tone}>
                        {c.status === 'draft' ? `Draft · step ${c.build_step} of 4` : statusBadge[c.status].label}
                      </Badge>
                    </td>
                    <td>{c.level_count}</td>
                    <td>{c.item_count}</td>
                    <td>{c.question_count}</td>
                    <td>{c.enrolled}</td>
                    <td>{c.completed}</td>
                    <td>{c.average_score === null ? '—' : `${c.average_score}%`}</td>
                    <td>
                      {c.status === 'draft'
                        ? <Link className="button button-secondary button-small" to={`/admin/courses/${c.id}/build?step=${c.build_step}`}>Continue building</Link>
                        : <Link className="button button-secondary button-small" to={`/admin/courses/${c.id}/results`}>Results</Link>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

export default AdminHome
