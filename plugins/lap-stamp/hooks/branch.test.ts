import { describe, expect, test } from 'claude-code/testing'

import { BRANCHES_VERSION, branchKey, branchesText, firstOnBranch, parseBranches } from './branch'

const T0 = Date.UTC(2026, 10, 25, 12, 0, 0, 0)
const STAMP = '2026-11-25T12:00:00.000+00:00'
const stamp = (ms: number): string => new Date(ms).toISOString().replace('Z', '+00:00')

describe('branchKey (what git branch --show-current printed)', () => {
  test('a branch name is kept, its line ending cut', async () => {
    expect(branchKey('feature/x\n')).toBe('feature/x')
    expect(branchKey('main')).toBe('main')
  })

  test('a detached HEAD (blank from --show-current, HEAD from rev-parse), a blank answer or no answer keys nothing', async () => {
    expect(branchKey('HEAD')).toBeNull()
    expect(branchKey('HEAD\n')).toBeNull()
    expect(branchKey('  ')).toBeNull()
    expect(branchKey(undefined)).toBeNull()
    expect(branchKey(null)).toBeNull()
  })
})

describe('parseBranches', () => {
  test('an absent (empty) file is an empty record', async () => {
    expect(parseBranches('')).toEqual({ v: BRANCHES_VERSION, branches: {} })
  })

  test('a stored file reads back, a BOM tolerated', async () => {
    const text = JSON.stringify({ v: 1, branches: { main: STAMP } })
    expect(parseBranches(text)).toEqual({ v: 1, branches: { main: STAMP } })
    expect(parseBranches(`﻿${text}`)).toEqual({ v: 1, branches: { main: STAMP } })
  })

  test('malformed JSON, a non-object or a non-object branches map is null: never rewritten', async () => {
    expect(parseBranches('{ not json')).toBeNull()
    expect(parseBranches('[1]')).toBeNull()
    expect(parseBranches('null')).toBeNull()
    expect(parseBranches(JSON.stringify({ v: 1, branches: ['main'] }))).toBeNull()
    expect(parseBranches(JSON.stringify({ v: 1, branches: 'main' }))).toBeNull()
  })

  test('a file in another version is null: never rewritten', async () => {
    expect(parseBranches(JSON.stringify({ v: 2, branches: {} }))).toBeNull()
    expect(parseBranches(JSON.stringify({ v: 2, branches: { main: { at: STAMP } } }))).toBeNull()
  })

  test('a file with no branches map yet gets an empty one, other keys kept', async () => {
    expect(parseBranches(JSON.stringify({ note: 'x' }))).toEqual({ note: 'x', branches: {} })
  })
})

describe('firstOnBranch', () => {
  test('a branch with no record: a prompt turn records its press, written once', async () => {
    const file = parseBranches('') ?? {}
    const got = firstOnBranch(file, 'feat', T0, stamp)
    expect(got.first).toBe(T0)
    expect(got.file).toEqual({ v: 1, branches: { feat: STAMP } })
  })

  test('a recorded branch keeps its first prompt: a later press never overwrites it', async () => {
    const file = { v: 1, branches: { feat: STAMP } }
    const got = firstOnBranch(file, 'feat', T0 + 60_000, stamp)
    expect(got.first).toBe(T0)
    expect(got.file).toBeNull()
  })

  test('a wake turn on a branch with no record records nothing and knows no first prompt', async () => {
    const got = firstOnBranch({ v: 1, branches: {} }, 'feat', null, stamp)
    expect(got).toEqual({ first: null, file: null })
  })

  test('a wake turn on a recorded branch reads its first prompt', async () => {
    const got = firstOnBranch({ v: 1, branches: { feat: STAMP } }, 'feat', null, stamp)
    expect(got).toEqual({ first: T0, file: null })
  })

  test('other branches and other keys are kept when one is added', async () => {
    const file = { v: 1, extra: true, branches: { main: STAMP } }
    const got = firstOnBranch(file, 'feat', T0 + 1000, stamp)
    expect(got.file).toEqual({ v: 1, extra: true, branches: { main: STAMP, feat: stamp(T0 + 1000) } })
    expect(file.branches).toEqual({ main: STAMP })
  })

  test('an entry that is not a stamp counts as no record and is replaced by a press', async () => {
    const file = { v: 1, branches: { feat: 42 } }
    expect(firstOnBranch(file, 'feat', null, stamp)).toEqual({ first: null, file: null })
    expect(firstOnBranch(file, 'feat', T0, stamp).file).toEqual({ v: 1, branches: { feat: STAMP } })
  })

  test('a branch named like an object property is an ordinary key', async () => {
    const got = firstOnBranch({ v: 1, branches: {} }, 'constructor', null, stamp)
    expect(got).toEqual({ first: null, file: null })
  })

  test('a branch named __proto__ is stored as an own key and reads back after a round trip', async () => {
    const got = firstOnBranch({ v: 1, branches: {} }, '__proto__', T0, stamp)
    expect(got.first).toBe(T0)
    const back = parseBranches(branchesText(got.file ?? {})) ?? {}
    expect(firstOnBranch(back, '__proto__', null, stamp)).toEqual({ first: T0, file: null })
  })
})

describe('branchesText', () => {
  test('pretty JSON ending in a line ending, round-tripping through parseBranches', async () => {
    const file = { v: 1, branches: { main: STAMP } }
    const text = branchesText(file)
    expect(text.endsWith('}\n')).toBe(true)
    expect(parseBranches(text)).toEqual(file)
  })
})
