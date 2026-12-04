import type postgres from 'postgres'

type Sql = postgres.Sql

// Learner points and ranks (architecture.md 9.11). Points are only ever
// awarded inside the database functions (points_ledger); this file reads
// them, works out the rank and what a course is worth.

export const RANKS = [
  { name: 'Starter', min: 0 },
  { name: 'Learner', min: 100 },
  { name: 'Contributor', min: 300 },
  { name: 'Achiever', min: 600 },
  { name: 'Expert', min: 1000 },
] as const

export type Rank = { name: string; min: number }

export function rankFor(total: number): { rank: Rank; next_rank: Rank | null } {
  let i = 0
  while (i + 1 < RANKS.length && total >= RANKS[i + 1].min) i += 1
  const rank = RANKS[i]
  const next = RANKS[i + 1]
  return { rank: { name: rank.name, min: rank.min }, next_rank: next ? { name: next.name, min: next.min } : null }
}

export type MyPoints = { total: number; last_7_days: number; rank: Rank; next_rank: Rank | null }

export async function myPoints(db: Sql, userId: string): Promise<MyPoints> {
  const [row] = await db<{ total: number; last_7_days: number }[]>`
    select coalesce(sum(points), 0)::int as total,
           coalesce(sum(points) filter (where created_at > now() - interval '7 days'), 0)::int as last_7_days
    from points_ledger where user_id = ${userId}`
  return { total: row.total, last_7_days: row.last_7_days, ...rankFor(row.total) }
}

// The final test pays its score % (rounded), so at most 100 (9.11).
export const FINAL_TEST_POINTS = 100

export type PointValues = {
  video: number
  item: number
  question_first: number
  question_later: number
  module_cleared: number
  course_completed: number
}

// The values live in point_values so they can be tuned by a migration.
export async function pointValues(db: Sql): Promise<PointValues> {
  const rows = await db<{ kind: keyof PointValues; points: number }[]>`select kind, points from point_values`
  const values: PointValues = { video: 0, item: 0, question_first: 0, question_later: 0, module_cleared: 0, course_completed: 0 }
  for (const r of rows) values[r.kind] = r.points
  return values
}

// What an item pays when it is done.
export function itemPoints(values: PointValues, kind: string): number {
  return kind === 'video' ? values.video : values.item
}

// The most a module can pay: its items, every quiz question right at the
// first check, and the module bonus.
export function moduleAvailable(values: PointValues, items: { kind: string }[], questionCount: number): number {
  return items.reduce((sum, i) => sum + itemPoints(values, i.kind), 0)
    + questionCount * values.question_first
    + values.module_cleared
}

// The most a course can pay (6.1.3): every module, the final test and the
// completion bonus.
export function courseAvailable(
  values: PointValues,
  counts: { video_items: number; other_items: number; quiz_questions: number; levels: number },
): number {
  return counts.video_items * values.video
    + counts.other_items * values.item
    + counts.quiz_questions * values.question_first
    + counts.levels * values.module_cleared
    + FINAL_TEST_POINTS
    + values.course_completed
}
