import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError } from '../../api/client.ts'
import { getCoursePage, reportProgress, reportVideoError, type CoursePage as Course } from '../../api/learnerApi.ts'
import { Card, EmptyState } from '../../components/ui.tsx'
import { useRefreshMe } from '../../lib/sessionContext.ts'
import { loadYouTubeApi, PLAYER_STATE, type YTPlayer } from '../../lib/youtube.ts'
import { moduleOf, stepAfter, stepLabel, type Step } from './coursePath.ts'
import { PointsEarned, ProgressBar } from './courseUi.tsx'

// A video item with watch tracking (architecture.md 8, 9.1, 9.9). While the
// video plays in a visible tab, the 5-second segment under the playhead is
// noted each second. Noted segments are sent to the server, which decides
// what to credit. Seeking past a part never marks it watched. Watching 80%
// finishes the item; then the page points the way to the next step.

type PlayerVideo = {
  id: string
  title: string
  youtube_video_id: string
  duration_seconds: number
  watched_pct: number
  completed: boolean
  resume_position_seconds: number
  points: number
}

const SEGMENT_SECONDS = 5
const REPORT_EVERY_MS = 15000
const MAX_SEGMENTS_PER_REPORT = 500

const REFUSALS: Record<string, string> = {
  video_locked: 'Finish the item before this one first.',
  past_due: "This course's due date has passed, so watching no longer counts.",
  course_not_open: 'This course is closed, so watching no longer counts.',
}

function VideoPage() {
  const { id = '', videoId = '' } = useParams()
  const [course, setCourse] = useState<Course | null>(null)
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    setCourse(null)
    setNotFound(false)
    getCoursePage(id).then(setCourse).catch(() => setNotFound(true))
  }, [id, videoId])

  if (notFound) return <EmptyState title="Course not found" text="It may not be published yet." />
  if (!course) return <p className="muted">Loading…</p>

  const level = course.levels.find((l) => l.items.some((i) => i.video?.id === videoId))
  const item = level?.items.find((i) => i.video?.id === videoId)
  const back = <p style={{ margin: 0 }}><Link to={`/courses/${course.id}`}>← {course.title}</Link></p>

  if (!level || !item?.video) return <div className="stack">{back}<EmptyState title="Video not found" text="It may have been removed from this course." /></div>
  if (!course.enrollment || !item.unlocked) {
    return (
      <div className="stack">
        {back}
        <EmptyState
          title={item.title}
          text={course.enrollment ? 'Finish the items before this one first. Items unlock in order.' : 'Enroll in this course to start it.'}
        />
      </div>
    )
  }

  const video: PlayerVideo = {
    id: item.video.id,
    title: item.title,
    youtube_video_id: item.video.youtube_video_id,
    duration_seconds: item.duration_seconds ?? 0,
    watched_pct: item.video.watched_pct,
    completed: item.done,
    resume_position_seconds: item.video.resume_position_seconds,
    points: item.points,
  }
  const inModule = level.items.indexOf(item) + 1
  return (
    <div className="stack">
      <div>
        {back}
        <h1 style={{ marginBottom: 0 }}>{item.title}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {moduleOf(course, level)}: {level.title} · item {inModule} of {level.items.length} · {item.points} pts
        </p>
      </div>
      {course.past_due && <div className="alert alert-info">{REFUSALS.past_due}</div>}
      {course.status === 'archived' && <div className="alert alert-info">{REFUSALS.course_not_open}</div>}
      <Player key={video.id} video={video} after={stepAfter(course, item.id)} tracking={course.status === 'published' && !course.past_due} />
    </div>
  )
}

function Player({ video, after, tracking }: { video: PlayerVideo; after: Step; tracking: boolean }) {
  const refreshMe = useRefreshMe()
  const frameRef = useRef<HTMLDivElement>(null)
  const [pct, setPct] = useState(video.watched_pct)
  const [completed, setCompleted] = useState(video.completed)
  const [earned, setEarned] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [stopped, setStopped] = useState<string | null>(null)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    let cancelled = false
    let player: YTPlayer | null = null
    let blocked = !tracking
    let sending = false
    let started = false
    let playedSinceReport = false
    let lastReport = 0
    let errorReported = false
    const pending = new Set<number>()
    const totalSegments = Math.ceil(video.duration_seconds / SEGMENT_SECONDS)

    const position = () => Math.max(0, Math.floor(player?.getCurrentTime() ?? 0))

    function takeBatch(): number[] {
      return [...pending].sort((a, b) => a - b).slice(0, MAX_SEGMENTS_PER_REPORT)
    }

    // A report on page close can't wait for the reply; keepalive lets it finish.
    function reportOnClose() {
      if (blocked || !player || (!pending.size && !playedSinceReport)) return
      const batch = takeBatch()
      batch.forEach((s) => pending.delete(s))
      playedSinceReport = false
      void reportProgress(video.id, batch, position(), true).catch(() => undefined)
    }

    async function report() {
      if (blocked || sending || !player) return
      sending = true
      lastReport = Date.now()
      const batch = takeBatch()
      playedSinceReport = false
      try {
        const p = await reportProgress(video.id, batch, position())
        batch.forEach((s) => pending.delete(s))
        if (!cancelled) {
          setPct(p.watched_pct)
          if (p.completed) setCompleted(true)
          if (p.points_earned > 0) {
            setEarned(p.points_earned)
            refreshMe()
          }
        }
      } catch (err) {
        // Network problems: the segments stay pending and go with the next report.
        if (err instanceof ApiError && err.status === 409) {
          blocked = true
          if (!cancelled) setStopped(REFUSALS[err.message] ?? 'Watching no longer counts for this course.')
        }
      } finally {
        sending = false
      }
    }

    function tick() {
      if (!player || player.getPlayerState() !== PLAYER_STATE.PLAYING || document.hidden) return
      const segment = Math.floor(player.getCurrentTime() / SEGMENT_SECONDS)
      if (segment >= 0 && segment < totalSegments) pending.add(segment)
      playedSinceReport = true
      // The server credits at most one segment on the first report, so the
      // first one goes out as soon as playback starts.
      if (!started || Date.now() - lastReport >= REPORT_EVERY_MS) {
        started = true
        void report()
      }
    }

    function onStateChange(state: number) {
      if (state === PLAYER_STATE.PLAYING) tick()
      if ((state === PLAYER_STATE.PAUSED || state === PLAYER_STATE.ENDED) && (pending.size || playedSinceReport)) void report()
    }

    function onVisibility() {
      if (document.hidden && (pending.size || playedSinceReport)) void report()
    }

    const timer = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', reportOnClose)

    // A resume point near the end (or a finished video) starts from the top.
    const resume = video.resume_position_seconds
    const start = video.completed || resume >= video.duration_seconds - SEGMENT_SECONDS ? 0 : resume

    void loadYouTubeApi().then((YT) => {
      if (cancelled) return
      if (!YT) {
        setProblem("The video player couldn't load. Check your connection and reload the page.")
        return
      }
      // YouTube replaces this element with its iframe, so React never owns it.
      const holder = document.createElement('div')
      frame.appendChild(holder)
      player = new YT.Player(holder, {
        videoId: video.youtube_video_id,
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        playerVars: { rel: 0, playsinline: 1, start, origin: window.location.origin },
        events: {
          onStateChange: (e) => onStateChange(e.data),
          onError: (e) => {
            setProblem('This video is unavailable. Contact HR.')
            if (!errorReported) {
              errorReported = true
              void reportVideoError(video.id, e.data).catch(() => undefined)
            }
          },
        },
      })
    })

    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', reportOnClose)
      reportOnClose()
      player?.destroy()
      player = null
      frame.replaceChildren()
    }
  }, [video, tracking, refreshMe])

  return (
    <div className="player-column stack">
      <div className="player-frame" ref={frameRef}>
        {problem && <div className="player-problem">{problem}</div>}
      </div>
      {stopped && <div className="alert alert-info">{stopped}</div>}
      <Card>
        <div className="player-progress">
          <div className="grow">
            <strong>{completed ? 'Done' : `Watched ${pct}%`}</strong> {completed && <PointsEarned points={earned} />}
            <ProgressBar value={pct} label={`${video.title} watched`} />
            <p className="muted" style={{ margin: 'var(--space-2) 0 0' }}>
              {completed
                ? afterNote(after)
                : `80% finishes this item (${video.points} pts). Skipped parts and playback in a hidden tab are not counted.`}
            </p>
          </div>
          {completed && <Link className="button button-primary" to={after.to}>{stepLabel(after)}</Link>}
        </div>
      </Card>
    </div>
  )
}

function afterNote(step: Step): string {
  if (step.kind === 'item') return 'The next item is unlocked.'
  if (step.kind === 'quiz') return 'This module’s items are done. Clear its quiz to unlock the next module.'
  return 'Clear every module to unlock the final test.'
}

export default VideoPage
