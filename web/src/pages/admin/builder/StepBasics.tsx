import { useState } from 'react'
import { fileViewUrl, uploadFile } from '../../../api/adminApi.ts'
import { ApiError } from '../../../api/client.ts'
import { Card } from '../../../components/ui.tsx'
import type { Notice } from './builderTypes.ts'
import { shrinkCover } from './cover.ts'

// Step 1, Basics (architecture.md 9.13): title, the outcome (description),
// due date and cover image. The category is always Communication for now, so
// its field stays hidden.

export type Details = { title: string; description: string; due: string; pass_percentage: number; cover_path: string | null }

export function StepBasics({ courseId, details, onChange, setNotice }: {
  courseId: string
  details: Details
  onChange(d: Details): void
  setNotice(n: Notice): void
}) {
  const [uploading, setUploading] = useState(false)
  const set = (change: Partial<Details>) => onChange({ ...details, ...change })

  async function onCover(file: File | undefined) {
    if (!file) return
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setNotice({ tone: 'danger', text: 'The cover must be a JPEG, PNG or WebP picture.' })
      return
    }
    setUploading(true)
    setNotice(null)
    try {
      const blob = await shrinkCover(file)
      const path = await uploadFile(courseId, 'covers', blob, 'image/jpeg')
      set({ cover_path: path })
      setNotice({ tone: 'info', text: 'Cover uploaded. Save the draft to keep it.' })
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof ApiError && err.status === 422 ? 'That picture is too large (5 MB at most).' : 'Could not upload the cover. Try again.' })
    } finally {
      setUploading(false)
    }
  }

  return (
    <Card title="Basics">
      <div className="field">
        <label htmlFor="title">Course title</label>
        <input id="title" className="input" required maxLength={200} value={details.title} onChange={(e) => set({ title: e.target.value })}
          placeholder="e.g. Email Etiquette" />
      </div>
      <div className="field">
        <label htmlFor="description">What will people be able to do after this course?</label>
        <textarea id="description" className="input" rows={3} maxLength={5000} value={details.description}
          onChange={(e) => set({ description: e.target.value })} placeholder="Shown on the course card in the catalog." />
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="due">Due date (optional)</label>
          <input id="due" className="input" type="datetime-local" value={details.due} onChange={(e) => set({ due: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <span className="field-label">Cover image (optional)</span>
        <div className="cover-edit">
          {details.cover_path
            ? <img className="cover-thumb" src={fileViewUrl(courseId, 'covers', details.cover_path)} alt="Course cover" />
            : <div className="cover-thumb cover-placeholder" aria-hidden="true">Communication</div>}
          <div className="stack" style={{ gap: 'var(--space-2)', justifyItems: 'start' }}>
            <label className="button button-secondary">
              {uploading ? 'Uploading…' : details.cover_path ? 'Replace cover' : 'Upload cover'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading}
                onChange={(e) => { void onCover(e.target.files?.[0]); e.target.value = '' }} />
            </label>
            {details.cover_path && <button type="button" className="button button-secondary" onClick={() => set({ cover_path: null })}>Remove cover</button>}
            <span className="muted">JPEG, PNG or WebP. It is shrunk to 1600 px before upload. Without one, the card uses the category colour.</span>
          </div>
        </div>
      </div>
    </Card>
  )
}
