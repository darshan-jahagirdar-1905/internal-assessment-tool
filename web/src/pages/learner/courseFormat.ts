// Text helpers shared by the learner course screens.

export function dueText(dueAt: string | null): string | null {
  return dueAt ? `Due ${new Date(dueAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : null
}
