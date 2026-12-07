import {
  closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ReactNode } from 'react'
import { move } from './draft.ts'

// A list reordered by dragging a handle, with the mouse, touch or keyboard
// (focus the handle, Space to pick up, arrows to move, Space to drop;
// architecture.md 9.13).

export function SortableList<T extends { key: string }>({ items, onReorder, disabled, children }: {
  items: T[]
  onReorder(items: T[]): void
  disabled?: boolean
  children(item: T, index: number, handle: (label: string) => ReactNode): ReactNode
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  function onDragEnd(e: DragEndEvent) {
    if (!e.over || e.active.id === e.over.id) return
    const from = items.findIndex((i) => i.key === e.active.id)
    const to = items.findIndex((i) => i.key === e.over?.id)
    if (from >= 0 && to >= 0) onReorder(move(items, from, to))
  }
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((i) => i.key)} strategy={verticalListSortingStrategy} disabled={disabled}>
        <ul className="sortable-list">
          {items.map((item, index) => (
            <SortableRow key={item.key} id={item.key} disabled={disabled}>
              {(handle) => children(item, index, handle)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  )
}

function SortableRow({ id, disabled, children }: {
  id: string
  disabled?: boolean
  children(handle: (label: string) => ReactNode): ReactNode
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
  // A function (not a component), so the handle keeps its focus while moving.
  const handle = (label: string) => disabled ? null : (
    <button type="button" className="drag-handle" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Drag to reorder: ${label}`} title="Drag to reorder">
      <span aria-hidden="true">⠿</span>
    </button>
  )
  return (
    <li ref={setNodeRef} className={`sortable-row${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}>
      {children(handle)}
    </li>
  )
}
