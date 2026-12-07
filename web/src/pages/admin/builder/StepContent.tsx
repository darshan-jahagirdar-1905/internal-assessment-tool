import { useState, type FormEvent, type ReactNode } from 'react'
import { checkVideo, fileViewUrl, uploadFile, type ItemKind } from '../../../api/adminApi.ts'
import { ApiError } from '../../../api/client.ts'
import { Icon } from '../../../components/Icon.tsx'
import { Card, EmptyState } from '../../../components/ui.tsx'
import { formatDuration, readDuration } from '../../../lib/youtube.ts'
import { ItemIcon } from '../../learner/courseUi.tsx'
import { videoReasons } from '../editorHelpers.ts'
import type { Focus, Notice } from './builderTypes.ts'
import {
  doneWhen, itemPoints, itemSource, ITEM_KINDS, KIND_LABEL, LIMITS, move, newItem, newModule,
  type Draft, type DraftItem, type DraftModule,
} from './draft.ts'
import { SortableList } from './SortableList.tsx'

// Step 2, Modules & content (architecture.md 9.13): the outline on the left
// (modules with item counts, the final test, + Add module); the selected
// module's title, goal and items on the right. Items are dragged to reorder,
// moved to another module or removed from their "⋯" menu.

type Props = {
  courseId: string
  draft: Draft
  focus: Focus
  go(step: number, f?: Partial<Focus>): void
  onChange(d: Draft): void
  setNotice(n: Notice): void
}

export function StepContent({ courseId, draft, focus, go, onChange, setNotice }: Props) {
  const selected = typeof focus.module === 'number' && focus.module < draft.modules.length ? focus.module : 0
  const module = draft.modules[selected] as DraftModule | undefined

  const setModules = (modules: DraftModule[]) => onChange({ ...draft, modules })
  const editModule = (i: number, change: Partial<DraftModule>) => setModules(draft.modules.map((m, j) => (j === i ? { ...m, ...change } : m)))

  function addModule() {
    const modules = [...draft.modules, newModule(`Module ${draft.modules.length + 1}`)]
    onChange({ ...draft, modules })
    go(2, { module: modules.length - 1 })
  }
  function moveModule(to: number) {
    setModules(move(draft.modules, selected, to))
    go(2, { module: to })
  }
  function removeModule() {
    if (!module) return
    const has = module.items.length + module.questions.length
    if (has && !window.confirm(`Remove module ${selected + 1} with its ${module.items.length} items and ${module.questions.length} quiz questions?`)) return
    setModules(draft.modules.filter((_, j) => j !== selected))
    go(2, { module: Math.max(0, selected - 1) })
  }
  function moveItem(itemIndex: number, toModule: number) {
    if (!module) return
    const item = module.items[itemIndex]
    setModules(draft.modules.map((m, j) => {
      if (j === selected) return { ...m, items: m.items.filter((_, k) => k !== itemIndex) }
      if (j === toModule) return { ...m, items: [...m.items, item] }
      return m
    }))
    setNotice({ tone: 'info', text: `Moved "${item.title}" to module ${toModule + 1}.` })
  }

  return (
    <div className="builder-split">
      <Card title="Course outline">
        <ol className="outline">
          {draft.modules.map((m, i) => (
            <li key={m.key}>
              <button type="button" className={`outline-row${i === selected ? ' is-current' : ''}`} onClick={() => go(2, { module: i })}>
                <span className="outline-title">Module {i + 1}: {m.title.trim() || <em>Untitled</em>}</span>
                <span className="muted">{m.items.length} item{m.items.length === 1 ? '' : 's'}</span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="outline-row" onClick={() => go(3, { module: 'final' })}>
              <span className="outline-title">Final test</span>
              <span className="muted">{draft.final.length} question{draft.final.length === 1 ? '' : 's'}</span>
            </button>
          </li>
        </ol>
        <button type="button" className="button button-secondary" onClick={addModule} disabled={draft.modules.length >= LIMITS.modules}>+ Add module</button>
      </Card>

      {!module ? (
        <Card><EmptyState title="No modules yet" text="Add a module to start building the course path." /></Card>
      ) : (
        <Card>
          <div className="item-head">
            <span className="level-kicker">Module {selected + 1}</span>
            <span className="row-buttons">
              <button type="button" className="button button-secondary button-small" disabled={selected === 0} onClick={() => moveModule(selected - 1)} aria-label="Move module up">↑</button>
              <button type="button" className="button button-secondary button-small" disabled={selected === draft.modules.length - 1} onClick={() => moveModule(selected + 1)} aria-label="Move module down">↓</button>
              <button type="button" className="button button-danger button-small" onClick={removeModule}>Remove module</button>
            </span>
          </div>
          <div className="field">
            <label htmlFor={`module-title-${module.key}`}>Module title</label>
            <input id={`module-title-${module.key}`} className="input" maxLength={200} value={module.title}
              onChange={(e) => editModule(selected, { title: e.target.value })} placeholder="e.g. Writing clear emails" />
          </div>
          <div className="field">
            <label htmlFor={`module-goal-${module.key}`}>Goal (optional): what this module teaches</label>
            <input id={`module-goal-${module.key}`} className="input" maxLength={300} value={module.goal}
              onChange={(e) => editModule(selected, { goal: e.target.value })} />
          </div>

          <h3 className="editor-subhead">Items ({module.items.length})</h3>
          {module.items.length === 0 && <p className="muted">No items yet. Add videos, PDFs, readings or links below; learners go through them in this order, then the module quiz.</p>}
          <SortableList items={module.items} onReorder={(items) => editModule(selected, { items })}>
            {(item, i, handle) => (
              <ItemRow
                courseId={courseId}
                item={item}
                index={i}
                handle={handle(item.title || `item ${i + 1}`)}
                highlighted={focus.item === i}
                modules={draft.modules}
                current={selected}
                onChange={(next) => editModule(selected, { items: module.items.map((x, k) => (k === i ? next : x)) })}
                onRemove={() => editModule(selected, { items: module.items.filter((_, k) => k !== i) })}
                onMoveTo={(to) => moveItem(i, to)}
                setNotice={setNotice}
              />
            )}
          </SortableList>
          {module.items.length < LIMITS.items && (
            <AddItem courseId={courseId} onAdd={(item) => editModule(selected, { items: [...module.items, item] })} setNotice={setNotice} />
          )}
          <p className="muted" style={{ marginTop: 'var(--space-4)' }}>
            Quiz: {module.questions.length} question{module.questions.length === 1 ? '' : 's'} (3–10).{' '}
            <button type="button" className="link-button" onClick={() => go(3, { module: selected })}>Edit the module quiz →</button>
          </p>
        </Card>
      )}
    </div>
  )
}

function ItemRow({ courseId, item, index, handle, highlighted, modules, current, onChange, onRemove, onMoveTo, setNotice }: {
  courseId: string
  item: DraftItem
  index: number
  handle: ReactNode
  highlighted: boolean
  modules: DraftModule[]
  current: number
  onChange(i: DraftItem): void
  onRemove(): void
  onMoveTo(module: number): void
  setNotice(n: Notice): void
}) {
  const [editing, setEditing] = useState(highlighted)
  const [menu, setMenu] = useState(false)
  const set = (change: Partial<DraftItem>) => onChange({ ...item, ...change })
  const id = `item-${item.key}`

  return (
    <div className={`item-row${highlighted ? ' is-highlighted' : ''}`}>
      <div className="item-row-head">
        {handle}
        <span className="item-icon"><ItemIcon kind={item.kind} /></span>
        <div className="grow">
          <div><strong>{index + 1}. {item.title || <em>Untitled</em>}</strong></div>
          <div className="muted item-row-meta">
            {KIND_LABEL[item.kind]} · {itemSource(item)} · Done when: {doneWhen(item.kind)} · {itemPoints(item.kind)} pts
          </div>
        </div>
        <button type="button" className="button button-secondary button-small" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
          {editing ? 'Close' : 'Edit'}
        </button>
        <div className="menu">
          <button type="button" className="button button-secondary button-small" aria-haspopup="true" aria-expanded={menu}
            aria-label={`More for ${item.title || `item ${index + 1}`}`} onClick={() => setMenu((m) => !m)}>⋯</button>
          {menu && (
            <div className="menu-panel" role="menu">
              {modules.length > 1 && (
                <label className="field" style={{ margin: 0 }}>
                  <span className="field-label">Move to module…</span>
                  <select className="input" defaultValue="" onChange={(e) => { if (e.target.value !== '') { setMenu(false); onMoveTo(Number(e.target.value)) } }}>
                    <option value="" disabled>Choose a module</option>
                    {modules.map((m, j) => j === current ? null : <option key={m.key} value={j}>Module {j + 1}: {m.title || 'Untitled'}</option>)}
                  </select>
                </label>
              )}
              <button type="button" className="button button-danger button-small" role="menuitem"
                onClick={() => { setMenu(false); if (window.confirm(`Remove "${item.title || `item ${index + 1}`}"?`)) onRemove() }}>Remove</button>
            </div>
          )}
        </div>
      </div>
      {editing && (
        <div className="item-row-body">
          <div className="field">
            <label htmlFor={`${id}-title`}>Title</label>
            <input id={`${id}-title`} className="input" maxLength={200} value={item.title} onChange={(e) => set({ title: e.target.value })} />
          </div>
          {item.kind === 'video' && (
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`${id}-len`}>Length (minutes:seconds)</label>
                <input id={`${id}-len`} className="input" placeholder="3:25" value={item.duration} onChange={(e) => set({ duration: e.target.value })} />
              </div>
              <p className="muted" style={{ alignSelf: 'end' }}>
                <a href={`https://www.youtube.com/watch?v=${item.youtube_video_id}`} target="_blank" rel="noreferrer">Open on YouTube</a>
              </p>
            </div>
          )}
          {(item.kind === 'slides' || item.kind === 'document') && (
            <div className="row">
              {item.file_path && <a href={fileViewUrl(courseId, item.kind === 'slides' ? 'slides' : 'documents', item.file_path)} target="_blank" rel="noreferrer">Open the PDF</a>}
              <PdfUpload courseId={courseId} kind={item.kind} label="Replace PDF" onUploaded={(file_path) => set({ file_path })} setNotice={setNotice} />
            </div>
          )}
          {item.kind === 'reading' && (
            <div className="field">
              <label htmlFor={`${id}-body`}>Text (plain text; a blank line starts a new paragraph; web addresses become links)</label>
              <textarea id={`${id}-body`} className="input" rows={10} maxLength={20000} value={item.body} onChange={(e) => set({ body: e.target.value })} />
            </div>
          )}
          {item.kind === 'link' && (
            <div className="field">
              <label htmlFor={`${id}-url`}>Web address</label>
              <input id={`${id}-url`} className="input" type="url" maxLength={2000} value={item.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const PDF_LIMIT_MB = { slides: 15, document: 5 } as const

function PdfUpload({ courseId, kind, label, onUploaded, setNotice }: {
  courseId: string; kind: 'slides' | 'document'; label: string; onUploaded(path: string, file: File): void; setNotice(n: Notice): void
}) {
  const [busy, setBusy] = useState(false)
  async function onFile(file: File | undefined) {
    if (!file) return
    if (file.type !== 'application/pdf') {
      setNotice({ tone: 'danger', text: 'Choose a PDF file.' })
      return
    }
    if (file.size > PDF_LIMIT_MB[kind] * 1024 * 1024) {
      setNotice({ tone: 'danger', text: `${KIND_LABEL[kind]} PDFs can be ${PDF_LIMIT_MB[kind]} MB at most.` })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      onUploaded(await uploadFile(courseId, kind === 'slides' ? 'slides' : 'documents', file, 'application/pdf'), file)
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof ApiError && err.status === 422 ? `That PDF is too large (${PDF_LIMIT_MB[kind]} MB at most).` : 'Could not upload the PDF. Try again.' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <label className="button button-secondary">
      {busy ? 'Uploading…' : label}
      <input type="file" accept="application/pdf" hidden disabled={busy} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
    </label>
  )
}

const KIND_HELP: Record<ItemKind, string> = {
  video: 'A YouTube video that can be embedded. Done when 80% is watched.',
  slides: 'A slide deck as a PDF (15 MB at most).',
  document: 'A document as a PDF (5 MB at most).',
  reading: 'Plain text to read in the page.',
  link: 'A web page that opens in a new tab.',
}

function AddItem({ courseId, onAdd, setNotice }: { courseId: string; onAdd(i: DraftItem): void; setNotice(n: Notice): void }) {
  const [kind, setKind] = useState<ItemKind | null>(null)
  const [title, setTitle] = useState('')
  const [value, setValue] = useState('') // video link, reading text or web address
  const [busy, setBusy] = useState(false)
  const reset = () => { setKind(null); setTitle(''); setValue('') }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!kind) return
    if (kind === 'video') {
      setBusy(true)
      setNotice(null)
      try {
        const check = await checkVideo(value)
        if (!check.ok) {
          setNotice({ tone: 'danger', text: videoReasons[check.reason] })
          return
        }
        const seconds = await readDuration(check.youtubeId)
        onAdd(newItem('video', { title: title.trim() || check.title || 'Video', youtube_video_id: check.youtubeId, duration: seconds ? formatDuration(seconds) : '' }))
        setNotice(seconds ? null : { tone: 'info', text: "The video's length couldn't be read from YouTube here. Open the item with Edit and type it in (minutes:seconds)." })
        reset()
      } catch {
        setNotice({ tone: 'danger', text: 'Could not check the video.' })
      } finally {
        setBusy(false)
      }
      return
    }
    if (kind === 'reading') onAdd(newItem('reading', { title: title.trim(), body: value }))
    if (kind === 'link') onAdd(newItem('link', { title: title.trim(), url: value.trim() }))
    reset()
  }

  if (!kind) {
    return (
      <div className="add-item">
        <span className="muted">Add an item:</span>
        {ITEM_KINDS.map((k) => (
          <button key={k} type="button" className="button button-secondary button-small" onClick={() => setKind(k)}>
            <ItemIcon kind={k} /> {KIND_LABEL[k]}
          </button>
        ))}
      </div>
    )
  }

  const pdf = kind === 'slides' || kind === 'document'
  return (
    <form className="import-box" onSubmit={onSubmit}>
      <p style={{ marginTop: 0 }}><strong>New {KIND_LABEL[kind].toLowerCase()}</strong> <span className="muted">· {KIND_HELP[kind]}</span></p>
      {kind === 'video' && (
        <div className="field">
          <label htmlFor="new-video">YouTube link</label>
          <input id="new-video" className="input" required value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
        </div>
      )}
      <div className="field">
        <label htmlFor="new-title">Title{kind === 'video' ? ' (optional: the video’s own title is used)' : ''}</label>
        <input id="new-title" className="input" maxLength={200} required={kind !== 'video'} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      {kind === 'reading' && (
        <div className="field">
          <label htmlFor="new-body">Text</label>
          <textarea id="new-body" className="input" rows={8} maxLength={20000} required value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
      )}
      {kind === 'link' && (
        <div className="field">
          <label htmlFor="new-url">Web address</label>
          <input id="new-url" className="input" type="url" required pattern="https?://.+" maxLength={2000} value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://" />
        </div>
      )}
      <div className="row">
        {pdf ? (
          title.trim()
            ? <PdfUpload courseId={courseId} kind={kind} label="Choose PDF and add" setNotice={setNotice}
                onUploaded={(file_path) => { onAdd(newItem(kind, { title: title.trim(), file_path })); reset() }} />
            : <span className="muted">Type a title, then choose the PDF.</span>
        ) : (
          <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Checking…' : <><Icon name="check" size={16} /> Add</>}</button>
        )}
        <button type="button" className="button button-secondary" onClick={reset}>Cancel</button>
      </div>
    </form>
  )
}
