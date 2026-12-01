/**
 * Codec for `<state_dir>/lap-stamp/branches.json`: each branch's first prompt, the press of the first `prompt`
 * turn that stopped on it. A branch's entry is written once and never replaced by a later press. Pure: text and
 * values in, text and values out; the glue (./lap) asks git for the branch and does the file I/O.
 *
 * Shape: `{ "v": 1, "branches": { "<branch>": "<ISO 8601 with local offset>" } }`. Other keys and entries are
 * kept as read when one entry is added.
 */

import { isStamp } from './row'

export const BRANCHES_VERSION = 1

/**
 * What `git rev-parse --abbrev-ref HEAD` prints on a detached HEAD; `git branch --show-current`, which the glue
 * runs, prints nothing there instead. Git refuses `HEAD` as a branch name, so neither answer is ever a branch.
 */
const DETACHED_HEAD = 'HEAD'

/** The branches file as read: a JSON object whose `branches` value maps a branch name to its first prompt. */
export type BranchFile = Readonly<Record<string, unknown>>

/** The first prompt a stop counts from (epoch ms, null when unknown) and the file to write when it recorded one. */
export type BranchFirst = { first: number | null; file: BranchFile | null }

type Json = Readonly<Record<string, unknown>>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The branch a stop is keyed by: git's answer trimmed; null for a detached HEAD, a blank or no answer. */
export function branchKey(name: string | null | undefined): string | null {
  const key = typeof name === 'string' ? name.trim() : ''
  return key === '' || key === DETACHED_HEAD ? null : key
}

/**
 * The branches file text as a record: a fresh one for an absent (empty) file; null when the text is not a JSON
 * object, its `branches` value is not one, or its `v` is another version, so such a file is never rewritten.
 */
export function parseBranches(text: string): BranchFile | null {
  const body = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim()
  if (body === '') return { v: BRANCHES_VERSION, branches: {} }
  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    return null
  }
  if (!isObject(data)) return null
  if (data.v !== undefined && data.v !== BRANCHES_VERSION) return null
  if (data.branches === undefined) return { ...data, branches: {} }
  return isObject(data.branches) ? data : null
}

/** The branch-to-stamp map of a parsed file; empty when it holds none. */
const branchesOf = (file: BranchFile): Json => (isObject(file.branches) ? file.branches : {})

/** The recorded first prompt of `branch` in epoch ms; null when there is none or it is not a stamp. */
function recordedAt(file: BranchFile, branch: string): number | null {
  const map = branchesOf(file)
  if (!Object.prototype.hasOwnProperty.call(map, branch)) return null
  const at = map[branch]
  return isStamp(at) ? Date.parse(at as string) : null
}

/**
 * The first prompt `branch` counts from. A recorded one wins and nothing is written; else a `prompt` turn's press
 * (`promptAt`) becomes the record, returned with the file to write; a wake turn (`promptAt` null) records nothing.
 */
export function firstOnBranch(
  file: BranchFile,
  branch: string,
  promptAt: number | null,
  stamp: (ms: number) => string,
): BranchFirst {
  const recorded = recordedAt(file, branch)
  if (recorded !== null) return { first: recorded, file: null }
  if (promptAt === null) return { first: null, file: null }
  const branches = { ...branchesOf(file), [branch]: stamp(promptAt) }
  return { first: promptAt, file: { v: BRANCHES_VERSION, ...file, branches } }
}

/** The file as written: two-space JSON ending in a line ending. */
export function branchesText(file: BranchFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}
