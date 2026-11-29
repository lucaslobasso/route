// Move / copy / restore with the conflict prompt: try with "fail"; on a 409 that lists the
// clashing names ask once (Skip / Keep both / Replace / Cancel) and run again with the choice.

import type { Conflict } from '../api/types'
import { ApiError } from '../api/types'

export type ConflictChoice = 'skip' | 'rename' | 'overwrite' | 'cancel'

export const CHOICE_LABEL: Record<ConflictChoice, string> = {
  skip: 'Skip',
  rename: 'Keep both',
  overwrite: 'Replace',
  cancel: 'Cancel',
}

/** The clashing paths of a 409, or null when `e` is something else. */
export function conflictsOf(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null
  const b = e.body as { conflicts?: unknown } | undefined
  if (b && Array.isArray(b.conflicts)) return b.conflicts.map(String)
  return []
}

export function choiceToConflict(c: ConflictChoice): Conflict {
  return c === 'cancel' ? 'fail' : c
}

/** Names for the prompt text: the last path segment, at most `max` of them, then "and N more". */
export function conflictSummary(paths: string[], max = 3): string {
  const names = paths.map((p) => p.split('/').filter(Boolean).pop() || p)
  if (names.length <= max) return names.join(', ')
  return names.slice(0, max).join(', ') + ' and ' + (names.length - max) + ' more'
}

/**
 * Runs `run('fail')`; when it answers 409 asks `ask` and runs again with the choice. Resolves with
 * the result, or null when the user cancelled. Other errors pass through.
 */
export async function withConflicts<T>(
  run: (c: Conflict) => Promise<T>,
  ask: (conflicts: string[]) => Promise<ConflictChoice>,
): Promise<T | null> {
  try {
    return await run('fail')
  } catch (e) {
    const list = conflictsOf(e)
    if (!list) throw e
    const choice = await ask(list)
    if (choice === 'cancel') return null
    return run(choiceToConflict(choice))
  }
}
