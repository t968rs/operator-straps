import type { Engine, MockClock } from 'claude-code/testing'
import type { On, ProcessRunResult } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'

import type { ClockState, LapRow } from '../types'
import type { Submission } from './lap'
import { clockFor, isDropped, mergeRows, originKindOf, RANGE_BYTES, textOf, withdrawn, withLine } from './lap'
import { buildRow, parseRows, rowLine } from './row'

/**
 * Engine-level behavior of the lap glue: which host events move the clock, what the laps file and the rows atom
 * hold after a turn, and every way a host call can fail. The glue runs as the plugin's own hooks (register.ts),
 * above the files, env, git, clock, session id, state and core the test answers from memory. The host lets a
 * hook call only the `$` nouns its plugin's scanned hooks module calls, so these tests need register.ts to
 * register `registerLap`.
 */

const ROOT = '/repo'
const HARNESS = `${ROOT}/.claude/harness.json`
const LAPS = `${ROOT}/.claude/state/harness/lap-stamp/laps.jsonl`
const BRANCHES = `${ROOT}/.claude/state/harness/lap-stamp/branches.json`
const SESSION = 'S1'
const T0 = 1_800_000_000_000

type Files = Map<string, string>
type Seen = {
  files: Files
  /** Paths whose read is refused although they exist. */
  unreadable: Set<string>
  /** Paths a whole read refuses (an answer over the host's cap); ranged byte reads still answer. */
  capped: Set<string>
  /** Paths whose write is refused. */
  unwritable: Set<string>
  writes: string[]
  reads: string[]
  /** Every ranged read, as `offset+length`. */
  ranges: string[]
  /** The last value written to each 'lap-stamp' state key. */
  state: Map<string, unknown>
  session: string
  /** Core drops the next prompt while true. */
  isDropping: boolean
  /** How many times git ran. */
  gitRuns: number
  /** Every git argv, in order. */
  gitArgv: string[][]
  /** git's view: null outside a repository (every call exits 128). */
  repo: Repo | null
  /** What `session.cwd` answers. */
  cwd: string
  clock: MockClock
  /** The slash commands registered, in order. */
  commands: string[]
  /** The host refuses `command.register` while true. */
  isRegisterRefused: boolean
}

/** A host path as the test keys it: Windows hosts hand the hooks `C:\repo\...` for `/repo/...`. */
const slash = (p: string): string => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

/**
 * A repository at ROOT: `branch` is the checked-out branch (`HEAD` when detached, so `branch --show-current`
 * prints nothing); an unborn branch fails `rev-parse --abbrev-ref HEAD`; `isTagged` adds a tag of the branch's
 * name, so `rev-parse --abbrev-ref HEAD` and `symbolic-ref --short HEAD` print `heads/<branch>`; `isBroken` fails
 * every branch call. `nested` is a repository inside ROOT (a submodule) with its own top level and branch.
 */
type Repo = {
  branch: string
  isUnborn?: boolean
  isBroken?: boolean
  isTagged?: boolean
  nested?: { top: string; branch: string }
}

const ran = (stdout: string, exitCode = 0): ProcessRunResult => ({
  exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
})

/** The repository `dir` (git's `-C`) sits in: the nested one under its top, else the one at ROOT. */
const repoAt = (repo: Repo, dir: string): { top: string; branch: string } => {
  const n = repo.nested
  return n !== undefined && (dir === n.top || dir.startsWith(`${n.top}/`)) ? n : { top: ROOT, branch: repo.branch }
}

/** git's answer to one argv in `repo`; outside a repository every call exits 128. */
const gitAnswer = (argv: readonly string[], repo: Repo | null): ProcessRunResult => {
  if (repo === null) return ran('', 128)
  const at = repoAt(repo, slash(argv[2] ?? ''))
  const args = argv.slice(3).join(' ')
  if (args === 'rev-parse --show-toplevel') return ran(`${at.top}\n`)
  if (repo.isBroken === true) return ran('', 128)
  const isDetached = at.branch === 'HEAD'
  const shown = repo.isTagged === true && !isDetached ? `heads/${at.branch}` : at.branch
  if (args === 'branch --show-current') return ran(isDetached ? '\n' : `${at.branch}\n`)
  if (args === 'rev-parse --abbrev-ref HEAD') return repo.isUnborn === true ? ran('', 128) : ran(`${shown}\n`)
  if (args === 'symbolic-ref --short HEAD') return isDetached ? ran('', 128) : ran(`${shown}\n`)
  return ran('', 128)
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

/** Standard base64 of some bytes. */
const base64Of = (bytes: Uint8Array): string => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

/** Host calls refused for a whole test. */
type Refused = { sessionId?: boolean; clock?: boolean; state?: boolean }

/** Stands in for the mocked clock where `$.clock.now` is refused: nothing moves, nothing waits. */
const STILL_CLOCK: MockClock = {
  now: () => T0,
  advance: async () => undefined,
  set: async () => undefined,
  settle: async () => undefined,
  sleep: async () => undefined,
}

/** A mocked clock at T0, or a refused one. */
const clockOf = (on: On, isRefused: boolean): MockClock => {
  if (!isRefused) return mock.clock(on, { now: T0 })
  on('clock.now', () => ({ deny: 'no clock' }))
  return STILL_CLOCK
}

/** Core's answers to the events the glue hooks; the kit answers `session.append` itself. */
const answerCore = (on: On, seen: Seen): void => {
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.attach', (_$, e) => ({ clientId: e.clientId }))
  on('prompt.submit', (_$, e) => (seen.isDropping ? { drop: 'held' } : { text: e.text, context: e.context }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
}

/** Reads from memory: whole text, or a byte range; refused for unreadable paths and whole reads of capped ones. */
const answerReads = (on: On, seen: Seen): void => {
  on('fs.read', (_$, e) => {
    const path = slash(e.path)
    seen.reads.push(path)
    if (seen.unreadable.has(path)) return { deny: `EBUSY ${e.path}` }
    const text = seen.files.get(path)
    if (text === undefined) return { deny: `ENOENT ${e.path}` }
    if (e.offset === undefined && e.length === undefined) {
      return seen.capped.has(path) ? { deny: `EFBIG ${e.path}` } : { value: text }
    }
    const offset = e.offset ?? 0
    seen.ranges.push(`${offset}+${e.length ?? 0}`)
    const slice = utf8(text).subarray(offset, offset + (e.length ?? 0))
    return { value: { base64: base64Of(slice) } }
  })
  on('fs.stat', (_$, e) => {
    const text = seen.files.get(slash(e.path))
    if (text === undefined) return { deny: `ENOENT ${e.path}` }
    return { value: { kind: 'file', size: utf8(text).length, mtimeMs: 1, isLink: false } }
  })
  on('fs.exists', (_$, e) => ({ value: seen.files.has(slash(e.path)) }))
}

/** Files, env, git, clock, session id, state and core beneath the glue. */
const world = (on: On, config: string | null = '{}', refused: Refused = {}): Seen => {
  const seen: Seen = {
    files: new Map(), unreadable: new Set(), capped: new Set(), unwritable: new Set(), writes: [], reads: [],
    ranges: [], state: new Map(), session: SESSION, isDropping: false, gitRuns: 0, gitArgv: [], repo: null,
    cwd: ROOT, clock: clockOf(on, refused.clock === true), commands: [], isRegisterRefused: false,
  }
  on('command.register', (_$, e) => {
    if (seen.isRegisterRefused) return { deny: 'no' }
    seen.commands.push(e.name)
    return { value: { command: e.name } }
  })
  answerCore(on, seen)
  answerReads(on, seen)
  if (config !== null) seen.files.set(HARNESS, config)
  mock.env(on, { CLAUDE_PROJECT_DIR: ROOT })
  on('session.cwd', () => ({ value: seen.cwd }))
  on('session.id', () => (refused.sessionId ? { deny: 'no session' } : { value: seen.session }))
  on('process.run', (_$, e) => {
    seen.gitRuns += 1
    seen.gitArgv.push([...e.argv])
    return { value: gitAnswer(e.argv, seen.repo) }
  })
  on('fs.write', (_$, e) => {
    const path = slash(e.path)
    if (seen.unwritable.has(path)) return { deny: `EACCES ${e.path}` }
    seen.writes.push(path)
    seen.files.set(path, e.text)
    return { value: undefined }
  })
  on('state.set', (_$, e, next) => {
    if (e.plugin !== 'lap-stamp') return next(e)
    if (refused.state) return { deny: 'state store full' }
    seen.state.set(e.key, e.value)
    return next(e)
  })
  return seen
}

const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
const attach = ($: Engine) => $.session.attach({ surface: 'mobile', clientId: 'mobile:default' })
type Kind = 'composer' | 'bridge' | 'task-notification' | 'scheduled-trigger'
const press = ($: Engine, kind: Kind = 'composer', turnId?: string) =>
  $.prompt.submit({ text: 'go', wait: false, origin: { kind }, ...(turnId === undefined ? {} : { turnId }) })
const begin = ($: Engine, turnId: string, agentId?: string) =>
  $.turn.start({ text: '', turnId, ...(agentId === undefined ? {} : { agentId }) } as never)
const end = ($: Engine, turnId: string, answer = 'the reply', agentId?: string) =>
  $.turn.complete({
    answer, durationMs: 1, isAborted: false, turnId, reason: 'answer',
    ...(agentId === undefined ? {} : { agentId }),
  } as never)
/** A row of the press's text through `door`, from a lap-press origin unless `kind`; main loop unless `agentId`. */
const appended = ($: Engine, door: 'delivery' | 'queue' | 'prompt', kind = 'composer', agentId?: string) =>
  $.session.append({
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: 'go' }] },
    door,
    origin: { kind },
    uuid: `u-${door}-${kind}${agentId === undefined ? '' : `-${agentId}`}`,
    ...(agentId === undefined ? {} : { agentId }),
  } as Parameters<Engine['session']['append']>[0])

const fileRows = (seen: Seen): LapRow[] => parseRows(seen.files.get(LAPS) ?? '', SESSION)
const atomRows = (seen: Seen): LapRow[] => (seen.state.get('rows') as LapRow[] | undefined) ?? []
const lines = (seen: Seen): string[] => (seen.files.get(LAPS) ?? '').split('\n').filter(l => l !== '')

/** One stopped turn's row as the file would hold it, for seeding a restart. */
const storedRow = (over: Partial<LapRow> = {}): LapRow => ({
  ...buildRow({
    session: SESSION, turn: 'old', reason: 'answer', answer: 'earlier', offsetMin: 0,
    timing: {
      kind: 'prompt', wake: null, promptAt: T0 - 60_000, startAt: T0 - 59_000, stopAt: T0 - 30_000,
      lastPromptAt: T0 - 60_000, lapMs: 30_000, sincePromptMs: null,
    },
  }),
  ...over,
})

/** What the host handed back for a turn's prompt and its stop. */
type Results = { pressed: unknown; ended: unknown }

/** A prompt pressed at T0, its turn started 1 s later and stopped `lapS` seconds after the press. */
const promptedTurn = async ($: Engine, seen: Seen, turnId = 't1', lapS = 5): Promise<Results> => {
  const pressed = await press($)
  await seen.clock.advance(1000)
  await begin($, turnId)
  await seen.clock.advance(lapS * 1000 - 1000)
  const ended = await end($, turnId)
  await seen.clock.settle()
  return { pressed, ended }
}

const textIn = (r: unknown): unknown => (typeof r === 'object' && r !== null ? (r as { text?: unknown }).text : r)

/** The glue changed nothing the host returned: the prompt entered as typed and the answer came back as given. */
const expectUntouched = (r: Results, answer = 'the reply'): void => {
  expect(isDropped(r.pressed)).toBe(false)
  expect(textIn(r.pressed)).toBe('go')
  expect(textIn(r.ended)).toBe(answer)
}

const clockIn = (seen: Seen): ClockState | undefined => seen.state.get('clock') as ClockState | undefined

describe('prompted turns', () => {
  test('a prompted turn appends one row with kind prompt', async ($, on) => {
    const seen = world(on)
    await start($)
    expectUntouched(await promptedTurn($, seen))
    const rows = fileRows(seen)
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row?.kind).toBe('prompt')
    expect(row?.turn).toBe('t1')
    expect(row?.session).toBe(SESSION)
    expect(row?.lap_ms).toBe(5000)
    expect(row?.reason).toBe('answer')
    expect(Date.parse(row?.prompt_at ?? '')).toBe(T0)
    expect(Date.parse(row?.start_at ?? '')).toBe(T0 + 1000)
    expect(row?.answer_len).toBe('the reply'.length)
    expect(seen.files.get(LAPS)?.endsWith('\n')).toBe(true)
    expect(atomRows(seen)).toEqual(rows)
  })

  test('a bridge prompt is a lap press too', async ($, on) => {
    const seen = world(on)
    await start($)
    await press($, 'bridge')
    await seen.clock.advance(2000)
    await begin($, 't1')
    await end($, 't1')
    await seen.clock.settle()
    expect(fileRows(seen)[0]?.kind).toBe('prompt')
  })

  test('a second turn appends a second line and keeps the first', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1')
    await promptedTurn($, seen, 't2', 3)
    expect(lines(seen)).toHaveLength(2)
    expect(fileRows(seen).map(r => [r.turn, r.lap_ms])).toEqual([['t1', 5000], ['t2', 3000]])
    expect(atomRows(seen).map(r => r.turn)).toEqual(['t1', 't2'])
  })

  test('the turn works without a session.start: the first event activates the glue', async ($, on) => {
    const seen = world(on)
    await promptedTurn($, seen)
    expect(fileRows(seen)).toHaveLength(1)
  })

  test('a malformed line already in the file is kept, never rewritten', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, 'not json')
    await start($)
    await promptedTurn($, seen)
    expect(lines(seen)[0]).toBe('not json')
    expect(fileRows(seen)).toHaveLength(1)
  })

  test('a project outside git asks git once, not at every stop', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1')
    await promptedTurn($, seen, 't2')
    expect(fileRows(seen)).toHaveLength(2)
    expect(seen.gitRuns).toBe(1)
    expect(seen.files.has(BRANCHES)).toBe(false)
    expect(fileRows(seen).map(r => r.on_branch_ms)).toEqual([null, null])
  })

  test('the laps folder follows state_dir', async ($, on) => {
    const seen = world(on, JSON.stringify({ state_dir: 'var/state' }))
    await start($)
    await promptedTurn($, seen)
    expect(seen.writes).toEqual([`${ROOT}/var/state/lap-stamp/laps.jsonl`])
  })
})

describe('delivery into a running turn (D2)', () => {
  test('a press delivered into the running turn restarts its lap', async ($, on) => {
    const seen = world(on)
    await start($)
    await begin($, 't1')
    await seen.clock.advance(10_000)
    await press($, 'composer', 't1')
    await appended($, 'delivery')
    await seen.clock.advance(4000)
    await end($, 't1')
    await seen.clock.settle()
    const [row] = fileRows(seen)
    expect(row?.kind).toBe('prompt')
    expect(row?.lap_ms).toBe(4000)
  })

  test('a queue row is not a delivery: the press stays pending and anchors the next turn', async ($, on) => {
    const seen = world(on)
    await start($)
    await begin($, 't1')
    await seen.clock.advance(10_000)
    await press($, 'composer', 't1')
    await appended($, 'queue')
    await seen.clock.advance(4000)
    await end($, 't1')
    await begin($, 't2')
    await seen.clock.advance(1000)
    await end($, 't2')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.kind, r.lap_ms])).toEqual([
      ['t1', 'wake', 14_000],
      ['t2', 'prompt', 5000],
    ])
  })

  test('a press with no delivery report anchors the next turn, not the running one', async ($, on) => {
    const seen = world(on)
    await start($)
    await begin($, 't1')
    await seen.clock.advance(10_000)
    await press($, 'composer', 't1')
    await appended($, 'prompt')
    await appended($, 'delivery', 'task-notification')
    await seen.clock.advance(4000)
    await end($, 't1')
    await begin($, 't2')
    await seen.clock.advance(1000)
    await end($, 't2')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.kind, r.lap_ms])).toEqual([
      ['t1', 'wake', 14_000],
      ['t2', 'prompt', 5000],
    ])
  })

  test('a subagent delivery row leaves the running main turn alone', async ($, on) => {
    const seen = world(on)
    await start($)
    await begin($, 't1')
    await seen.clock.advance(10_000)
    await press($, 'composer', 't1')
    await appended($, 'delivery', 'composer', 'agent-1')
    await seen.clock.advance(4000)
    await end($, 't1')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.kind, r.lap_ms])).toEqual([['t1', 'wake', 14_000]])
  })
})

describe('wake turns (D4)', () => {
  test('a task-notification turn appends a wake row with since_prompt', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    await seen.clock.advance(60_000)
    await press($, 'task-notification')
    await begin($, 't2')
    await seen.clock.advance(8000)
    await end($, 't2')
    await seen.clock.settle()
    const wake = fileRows(seen)[1]
    expect(wake?.kind).toBe('wake')
    expect(wake?.wake).toBe('task-notification')
    expect(wake?.prompt_at).toBeNull()
    expect(wake?.lap_ms).toBe(8000)
    expect(wake?.since_prompt_ms).toBe(5000 + 60_000 + 8000)
    expect(Date.parse(wake?.last_prompt_at ?? '')).toBe(T0)
  })

  test('a wake turn with no prompt in the session has a null since_prompt', async ($, on) => {
    const seen = world(on)
    await start($)
    await begin($, 't1')
    await seen.clock.advance(3000)
    await end($, 't1', '')
    await seen.clock.settle()
    const [row] = fileRows(seen)
    expect(row?.kind).toBe('wake')
    expect(row?.wake).toBeNull()
    expect(row?.since_prompt_ms).toBeNull()
    expect(row?.answer_hash).toBeNull()
    expect(row?.answer_len).toBe(0)
  })
})

describe('time on the branch', () => {
  /** The first prompt the branches file records for `branch`, epoch ms; undefined when none. */
  const firstOn = (seen: Seen, branch: string): number | undefined => {
    const text = seen.files.get(BRANCHES)
    if (text === undefined) return undefined
    const at = (JSON.parse(text) as { branches?: Record<string, unknown> }).branches?.[branch]
    return typeof at === 'string' ? Date.parse(at) : undefined
  }
  const branchWrites = (seen: Seen): string[] => seen.writes.filter(p => p === BRANCHES)
  const wakeTurn = async ($: Engine, seen: Seen, turnId: string, lapS = 2): Promise<void> => {
    await begin($, turnId)
    await seen.clock.advance(lapS * 1000)
    await end($, turnId)
    await seen.clock.settle()
  }

  test('the first prompt on a branch is recorded once; every stop counts from it', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    await start($)
    await promptedTurn($, seen, 't1')
    await seen.clock.advance(60_000)
    await promptedTurn($, seen, 't2')
    expect(firstOn(seen, 'feat')).toBe(T0)
    expect(branchWrites(seen)).toHaveLength(1)
    const [r1, r2] = fileRows(seen)
    expect(r1?.on_branch_ms).toBe(5000)
    expect(Date.parse(r1?.branch_first_prompt_at ?? '')).toBe(T0)
    expect(r2?.on_branch_ms).toBe(70_000)
    expect(atomRows(seen).map(r => r.on_branch_ms)).toEqual([5000, 70_000])
  })

  test('the branch is asked in the project root at each stop, one git call each', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    await start($)
    await promptedTurn($, seen, 't1')
    await promptedTurn($, seen, 't2')
    const asked = seen.gitArgv.filter(a => a.join(' ') === `git -C ${ROOT} branch --show-current`)
    expect(asked).toHaveLength(2)
    expect(seen.gitRuns).toBe(3)
  })

  test('a tag that shares the branch name keeps the branch key and its clock', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    await start($)
    await promptedTurn($, seen, 't1')
    seen.repo = { branch: 'feat', isTagged: true }
    await seen.clock.advance(60_000)
    await promptedTurn($, seen, 't2')
    expect(firstOn(seen, 'feat')).toBe(T0)
    expect(firstOn(seen, 'heads/feat')).toBeUndefined()
    expect(fileRows(seen)[1]?.on_branch_ms).toBe(70_000)
  })

  test('a cwd in a nested repository reads the branch of the project root', async ($, on) => {
    const seen = world(on)
    const lib = `${ROOT}/vendor/lib`
    seen.cwd = lib
    seen.repo = { branch: 'feat', nested: { top: lib, branch: 'main' } }
    await start($)
    await promptedTurn($, seen)
    expect(firstOn(seen, 'feat')).toBe(T0)
    expect(firstOn(seen, 'main')).toBeUndefined()
    expect(fileRows(seen)[0]?.on_branch_ms).toBe(5000)
  })

  test('a record from an earlier session counts: the branch time spans sessions', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    const earlier = new Date(T0 - 3_600_000).toISOString()
    seen.files.set(BRANCHES, JSON.stringify({ v: 1, branches: { feat: earlier } }))
    await start($)
    await promptedTurn($, seen, 't1')
    expect(fileRows(seen)[0]?.on_branch_ms).toBe(3_600_000 + 5000)
    expect(branchWrites(seen)).toEqual([])
  })

  test('a wake turn reads a recorded branch and records nothing on a new one', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    await start($)
    await promptedTurn($, seen, 't1')
    seen.repo = { branch: 'other' }
    await wakeTurn($, seen, 't2')
    seen.repo = { branch: 'feat' }
    await wakeTurn($, seen, 't3')
    const [, w2, w3] = fileRows(seen)
    expect(w2?.kind).toBe('wake')
    expect(w2?.on_branch_ms).toBeNull()
    expect(firstOn(seen, 'other')).toBeUndefined()
    expect(w3?.on_branch_ms).toBe(5000 + 2000 + 2000)
  })

  test('after a switch the next prompt starts the new branch; the old record stays', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'main' }
    await start($)
    await promptedTurn($, seen, 't1')
    seen.repo = { branch: 'feat' }
    await seen.clock.advance(10_000)
    await promptedTurn($, seen, 't2')
    expect(firstOn(seen, 'main')).toBe(T0)
    expect(firstOn(seen, 'feat')).toBe(T0 + 15_000)
    expect(fileRows(seen)[1]?.on_branch_ms).toBe(5000)
  })

  test('a detached HEAD records nothing and the row has no branch time', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'HEAD' }
    await start($)
    await promptedTurn($, seen)
    expect(seen.files.has(BRANCHES)).toBe(false)
    const [row] = fileRows(seen)
    expect(row?.on_branch_ms).toBeNull()
    expect(row?.branch_first_prompt_at).toBeNull()
  })

  test('an unborn branch is named too', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'fresh', isUnborn: true }
    await start($)
    await promptedTurn($, seen)
    expect(firstOn(seen, 'fresh')).toBe(T0)
  })

  test('a branch git cannot name records nothing and the row still lands', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat', isBroken: true }
    await start($)
    await promptedTurn($, seen)
    expect(seen.files.has(BRANCHES)).toBe(false)
    expect(fileRows(seen)[0]?.on_branch_ms).toBeNull()
  })

  test('a branches file that exists but cannot be read is never overwritten', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    seen.files.set(BRANCHES, '{"v":1,"branches":{}}')
    seen.unreadable.add(BRANCHES)
    await start($)
    await promptedTurn($, seen)
    expect(branchWrites(seen)).toEqual([])
    expect(fileRows(seen)[0]?.on_branch_ms).toBeNull()
  })

  test('a malformed branches file is never rewritten', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    seen.files.set(BRANCHES, '{ not json')
    await start($)
    await promptedTurn($, seen)
    expect(seen.files.get(BRANCHES)).toBe('{ not json')
    expect(fileRows(seen)[0]?.on_branch_ms).toBeNull()
  })

  test('a refused branches write still writes the row, timed from this press', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    seen.unwritable.add(BRANCHES)
    await start($)
    expectUntouched(await promptedTurn($, seen))
    expect(fileRows(seen)[0]?.on_branch_ms).toBe(5000)
  })

  test('a refused laps write still records the branch first prompt', async ($, on) => {
    const seen = world(on)
    seen.repo = { branch: 'feat' }
    seen.unwritable.add(LAPS)
    await start($)
    expectUntouched(await promptedTurn($, seen))
    expect(firstOn(seen, 'feat')).toBe(T0)
    expect(atomRows(seen)[0]?.on_branch_ms).toBe(5000)
  })

  test('the branches file follows state_dir', async ($, on) => {
    const seen = world(on, JSON.stringify({ state_dir: 'var/state' }))
    seen.repo = { branch: 'feat' }
    await start($)
    await promptedTurn($, seen)
    expect(seen.writes).toContain(`${ROOT}/var/state/lap-stamp/branches.json`)
  })
})

describe('the main loop only', () => {
  test('a subagent turn appends nothing and leaves the main clock alone', async ($, on) => {
    const seen = world(on)
    await start($)
    await press($)
    await begin($, 'a1', 'agent-1')
    await seen.clock.advance(2000)
    await end($, 'a1', 'sub reply', 'agent-1')
    await seen.clock.settle()
    expect(seen.writes).toEqual([])
    expect(atomRows(seen)).toEqual([])
    await begin($, 't1')
    await seen.clock.advance(1000)
    await end($, 't1')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.kind, r.lap_ms])).toEqual([['t1', 'prompt', 3000]])
  })

  test('a stop for a turn that never started writes nothing', async ($, on) => {
    const seen = world(on)
    await start($)
    await end($, 'stray')
    await seen.clock.settle()
    expect(seen.writes).toEqual([])
  })
})

describe('fail open (D10)', () => {
  test('a refused write keeps the atom row and throws nothing', async ($, on) => {
    const seen = world(on)
    seen.unwritable.add(LAPS)
    await start($)
    expectUntouched(await promptedTurn($, seen))
    expect(seen.files.has(LAPS)).toBe(false)
    expect(atomRows(seen).map(r => r.turn)).toEqual(['t1'])
  })

  test('a laps file that exists but cannot be read is never overwritten', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow())}\n`)
    seen.unreadable.add(LAPS)
    await start($)
    await promptedTurn($, seen)
    expect(seen.writes).toEqual([])
    expect(lines(seen)).toHaveLength(1)
    expect(atomRows(seen).map(r => r.turn)).toEqual(['t1'])
  })

  test('a refused session id writes no row and throws nothing', async ($, on) => {
    const seen = world(on, '{}', { sessionId: true })
    await start($)
    expectUntouched(await promptedTurn($, seen))
    expect(seen.writes).toEqual([])
    expect(atomRows(seen)).toEqual([])
  })

  test('a refused clock moves nothing and throws nothing', async ($, on) => {
    const seen = world(on, '{}', { clock: true })
    await start($)
    const pressed = await press($)
    await begin($, 't1')
    const ended = await end($, 't1')
    await seen.clock.settle()
    expectUntouched({ pressed, ended })
    expect(seen.writes).toEqual([])
  })

  test('a refused state store changes nothing the host returned and throws nothing', async ($, on) => {
    const seen = world(on, '{}', { state: true })
    await start($)
    expectUntouched(await promptedTurn($, seen))
    // The clock lives in state: with every set refused no turn ever runs, so no row reaches the file.
    expect(seen.writes).toEqual([])
  })

  test('a harness.json read refused mid-session keeps the project: no turn is lost', async ($, on) => {
    const seen = world(on)
    await start($)
    seen.unreadable.add(HARNESS)
    await promptedTurn($, seen, 't1')
    await promptedTurn($, seen, 't2')
    expect(fileRows(seen).map(r => r.turn)).toEqual(['t1', 't2'])
  })

  test('a harness.json removed mid-session deactivates the glue', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1')
    seen.files.delete(HARNESS)
    await promptedTurn($, seen, 't2')
    expect(fileRows(seen).map(r => r.turn)).toEqual(['t1'])
  })
})

describe('a laps file over the host read cap', () => {
  /** A malformed line whose two-byte character straddles the first range boundary, then a stored row. */
  const bigText = (): string => `${'x'.repeat(RANGE_BYTES - 1)}\u00e9\n${rowLine(storedRow())}\n`

  test('a whole read refused above the cap still appends, reading in ranges', async ($, on) => {
    const seen = world(on)
    const before = bigText()
    seen.files.set(LAPS, before)
    seen.capped.add(LAPS)
    await start($)
    await promptedTurn($, seen)
    expect(seen.ranges.length).toBeGreaterThan(1)
    const after = seen.files.get(LAPS) ?? ''
    expect(after.startsWith(before)).toBe(true)
    expect(fileRows(seen).map(r => r.turn)).toEqual(['old', 't1'])
  })

  test('the rows load at start through ranges', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, bigText())
    seen.capped.add(LAPS)
    await start($)
    await seen.clock.settle()
    expect(atomRows(seen).map(r => r.turn)).toEqual(['old'])
    expect(clockIn(seen)?.lastPromptAt).toBe(T0 - 60_000)
  })
})

describe('a dropped prompt (D2)', () => {
  test('a dropped press is taken back: the next turn is a wake', async ($, on) => {
    const seen = world(on)
    await start($)
    seen.isDropping = true
    const pressed = await press($)
    seen.isDropping = false
    expect(isDropped(pressed)).toBe(true)
    await begin($, 't1')
    await seen.clock.advance(2000)
    await end($, 't1')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.kind])).toEqual([['t1', 'wake']])
    expect(clockIn(seen)?.pending).toEqual([])
  })

  test('a dropped non-press submission restores the wake reason before it', async ($, on) => {
    const seen = world(on)
    await start($)
    await press($, 'task-notification')
    seen.isDropping = true
    await press($, 'scheduled-trigger')
    seen.isDropping = false
    await begin($, 't1')
    await seen.clock.advance(2000)
    await end($, 't1')
    await seen.clock.settle()
    expect(fileRows(seen).map(r => [r.turn, r.wake])).toEqual([['t1', 'task-notification']])
  })
})

describe('restart (D9)', () => {
  test('a restart reads the rows back into the atom and seeds since prompt', async ($, on) => {
    const seen = world(on)
    const other = storedRow({ session: 'S0', turn: 'other' })
    seen.files.set(LAPS, `${rowLine(other)}\n${rowLine(storedRow())}\n`)
    await start($)
    await seen.clock.settle()
    expect(atomRows(seen).map(r => r.turn)).toEqual(['old'])
    expect((seen.state.get('session') as string | null | undefined)).toBe(SESSION)
    const clock = seen.state.get('clock') as ClockState | undefined
    expect(clock?.lastPromptAt).toBe(T0 - 60_000)
    await begin($, 't1')
    await seen.clock.advance(2000)
    await end($, 't1')
    await seen.clock.settle()
    const wake = fileRows(seen)[1]
    expect(wake?.kind).toBe('wake')
    expect(wake?.since_prompt_ms).toBe(62_000)
    expect(lines(seen)[0]).toBe(rowLine(other))
  })

  test('session.attach reads the file too', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow())}\n`)
    await attach($)
    await seen.clock.settle()
    expect(atomRows(seen).map(r => r.turn)).toEqual(['old'])
  })

  test('an unreadable file at start leaves the atom empty and throws nothing', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow())}\n`)
    seen.unreadable.add(LAPS)
    await start($)
    await seen.clock.settle()
    expect(atomRows(seen)).toEqual([])
  })

  test('a new session id loads the rows of that session before appending', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow({ session: 'S2', turn: 's2-old' }))}\n`)
    await start($)
    await promptedTurn($, seen, 't1')
    seen.session = 'S2'
    await promptedTurn($, seen, 't2')
    expect(atomRows(seen).map(r => r.turn)).toEqual(['s2-old', 't2'])
    expect(seen.state.get('session')).toBe('S2')
    expect(clockIn(seen)?.lastPromptAt).toBe(T0 + 5000)
  })

  test('a switched session rebuilds the clock from its own rows: no stale since prompt', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow({ session: 'S2', turn: 's2-old' }))}\n`)
    await start($)
    await promptedTurn($, seen, 't1')
    await press($, 'task-notification')
    seen.session = 'S2'
    await begin($, 't2')
    await seen.clock.advance(2000)
    await end($, 't2')
    await seen.clock.settle()
    const wake = parseRows(seen.files.get(LAPS) ?? '', 'S2')[1]
    expect(wake?.kind).toBe('wake')
    expect(Date.parse(wake?.last_prompt_at ?? '')).toBe(T0 - 60_000)
    expect(wake?.since_prompt_ms).toBe(T0 + 7000 - (T0 - 60_000))
    const clock = clockIn(seen)
    expect(clock?.lastPromptAt).toBe(T0 - 60_000)
    expect(clock?.consumedAt).toBe(T0 - 60_000)
    expect(clock?.pendingWake).toBeNull()
  })

  test('a switched session with no rows of its own has no prompt behind its wake turn', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1')
    seen.session = 'S3'
    await begin($, 't2')
    await seen.clock.advance(2000)
    await end($, 't2')
    await seen.clock.settle()
    const [wake] = parseRows(seen.files.get(LAPS) ?? '', 'S3')
    expect(wake?.last_prompt_at).toBeNull()
    expect(wake?.since_prompt_ms).toBeNull()
    expect(clockIn(seen)?.lastPromptAt).toBeNull()
  })

  test('a session.start with a new session id drops the old session\'s prompt: no since prompt', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1')
    seen.session = 'S3'
    await start($)
    await seen.clock.settle()
    await begin($, 't2')
    await seen.clock.advance(2000)
    await end($, 't2')
    await seen.clock.settle()
    const [wake] = parseRows(seen.files.get(LAPS) ?? '', 'S3')
    expect(wake?.kind).toBe('wake')
    expect(wake?.last_prompt_at).toBeNull()
    expect(wake?.since_prompt_ms).toBeNull()
    expect(clockIn(seen)?.lastPromptAt).toBeNull()
  })

  test('a session.attach with a new session id rebuilds the clock from that session\'s rows', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow({ session: 'S2', turn: 's2-old' }))}\n`)
    await start($)
    await promptedTurn($, seen, 't1')
    seen.session = 'S2'
    await attach($)
    await seen.clock.settle()
    const clock = clockIn(seen)
    expect(clock?.lastPromptAt).toBe(T0 - 60_000)
    expect(clock?.consumedAt).toBe(T0 - 60_000)
    expect(clock?.pendingWake).toBeNull()
  })
})

describe('activation', () => {
  test('no harness.json, no file and no rows', async ($, on) => {
    const seen = world(on, null)
    await start($)
    await promptedTurn($, seen)
    expect(seen.writes).toEqual([])
    expect(seen.files.has(LAPS)).toBe(false)
    expect(atomRows(seen)).toEqual([])
  })
})

describe('withLine', () => {
  test('an empty file gets the line and a line ending', () => {
    expect(withLine('', 'a')).toBe('a\n')
  })

  test('a file ending in a line ending gets the line after it', () => {
    expect(withLine('x\n', 'a')).toBe('x\na\n')
    expect(withLine('x\r\n', 'a')).toBe('x\r\na\n')
  })

  test('a file whose last line is not ended gets it ended first', () => {
    expect(withLine('x', 'a')).toBe('x\na\n')
  })
})

describe('mergeRows', () => {
  test('the file rows come first, then held rows the file lacks, by turn id', () => {
    const a = storedRow({ turn: 'a' })
    const b = storedRow({ turn: 'b' })
    const c = storedRow({ turn: 'c' })
    expect(mergeRows([a, b], [b, c]).map(r => r.turn)).toEqual(['a', 'b', 'c'])
    expect(mergeRows([], [c]).map(r => r.turn)).toEqual(['c'])
    expect(mergeRows([a], []).map(r => r.turn)).toEqual(['a'])
  })
})

describe('originKindOf', () => {
  test('the kind of an origin; undefined for none or a malformed one', () => {
    expect(originKindOf({ kind: 'composer' })).toBe('composer')
    expect(originKindOf({ kind: 'plugin', name: 'p' } as never)).toBe('plugin')
    expect(originKindOf(undefined)).toBeUndefined()
    expect(originKindOf({} as never)).toBeUndefined()
    expect(originKindOf(null as never)).toBeUndefined()
  })
})

describe('withdrawn', () => {
  const clock = (over: Partial<ClockState> = {}): ClockState => ({
    pending: [], running: null, consumedAt: null, lastPromptAt: null, pendingWake: null, ...over,
  })

  test('a dropped press leaves the pending queue; other presses stay', () => {
    const sub: Submission = { originKind: 'composer', at: 5, priorWake: null }
    const state = clock({ pending: [{ at: 3, origin: 'composer' }, { at: 5, origin: 'composer' }] })
    expect(withdrawn(state, sub).pending).toEqual([{ at: 3, origin: 'composer' }])
  })

  test('a dropped wake reason gives way to the prior one, unless another replaced it since', () => {
    const sub: Submission = { originKind: 'peer', at: 5, priorWake: 'task-notification' }
    expect(withdrawn(clock({ pendingWake: 'peer' }), sub).pendingWake).toBe('task-notification')
    expect(withdrawn(clock({ pendingWake: 'channel' }), sub).pendingWake).toBe('channel')
  })
})

describe('clockFor', () => {
  const held = (): ClockState => ({
    pending: [{ at: 9, origin: 'composer' }], running: { turnId: 't', startAt: 8, attachedAt: null, wake: null },
    consumedAt: 7, lastPromptAt: 7, pendingWake: 'peer',
  })
  const s2 = `${rowLine(storedRow({ session: 'S2' }))}\n`

  test('the same session or no session id keeps the clock', () => {
    expect(clockFor(held(), 'S1', 'S1', s2)).toEqual(held())
    expect(clockFor(held(), undefined, 'S1', s2)).toEqual(held())
  })

  test('a switched session takes its newest press, or null, and clears the wake reason', () => {
    expect(clockFor(held(), 'S2', 'S1', s2)).toEqual({
      ...held(), consumedAt: T0 - 60_000, lastPromptAt: T0 - 60_000, pendingWake: null,
    })
    expect(clockFor(held(), 'S3', 'S1', s2)).toEqual({ ...held(), consumedAt: null, lastPromptAt: null, pendingWake: null })
  })

  test('the first known session seeds the clock from the file', () => {
    expect(clockFor(held(), 'S2', null, s2).lastPromptAt).toBe(T0 - 60_000)
  })
})

describe('textOf', () => {
  test('byte pieces join before decoding, so a split character survives; a BOM is kept', () => {
    const bytes = new TextEncoder().encode('\uFEFFcaf\u00e9')
    expect(textOf([bytes.subarray(0, 7), bytes.subarray(7)])).toBe('\uFEFFcaf\u00e9')
    expect(textOf([])).toBe('')
  })
})

describe('isDropped', () => {
  test('a drop result only', () => {
    expect(isDropped({ drop: 'held' })).toBe(true)
    expect(isDropped({ text: 'go' })).toBe(false)
    expect(isDropped(undefined)).toBe(false)
  })
})

/** `/lap-times` typed at a terminal `columns` wide; the command's whole answer. */
const lapTimes = async ($: Engine, args = '', columns = 100) =>
  $.command.run({
    command: 'lap-times', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns },
  })

describe('/lap-times', () => {
  test('registered once per load, at session start in a project with harness.json', async ($, on) => {
    const seen = world(on)
    await start($)
    await start($)
    expect(seen.commands).toEqual(['lap-times'])
  })

  test("this session's turns as a padded table, kept out of the model's requests", async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    const r = await lapTimes($)
    expect(r.isTextDisplayOnly).toBe(true)
    const lines = (r.text ?? '').split('\n')
    expect(lines[0]).toBe('lap-stamp · this session · 1 turn · lap total 5s · longest 5s')
    expect(lines[2]).toMatch(/^\| # \| Stop +\| Kind +\| +Lap \|/)
    expect(lines[4]).toMatch(/^\| 1 \| \d\d:\d\d:\d\d \| prompt \| +5s \|/)
  })

  test('every line fits the terminal width the command ran at', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    const text = (await lapTimes($, '', 32)).text ?? ''
    expect(Math.max(...text.split('\n').map(l => l.length))).toBeLessThanOrEqual(32)
  })

  test('all reads every session from the laps file', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow({ session: 'other-session' }))}\n`)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    expect((await lapTimes($)).text?.split('\n')[0]).toContain('1 turn')
    const all = (await lapTimes($, 'all')).text ?? ''
    expect(all.split('\n')[0]).toContain('all sessions (2) · 2 turns')
    expect(all).toContain('| other-se |')
  })

  test('arguments it does not know print the usage line', async ($, on) => {
    world(on)
    await start($)
    expect((await lapTimes($, 'yesterday')).text).toMatch(/^usage: \/lap-times/)
  })

  test('outside a project with harness.json the command is not registered and passes through', async ($, on) => {
    const seen = world(on, null)
    on('command.run', () => ({ text: 'beneath' }))
    await start($)
    expect(seen.commands).toEqual([])
    expect((await lapTimes($)).text).toBe('beneath')
  })

  test('a refused registration leaves the command unregistered, so it passes through', async ($, on) => {
    const seen = world(on)
    seen.isRegisterRefused = true
    on('command.run', () => ({ text: 'beneath' }))
    await start($)
    expect(seen.commands).toEqual([])
    expect((await lapTimes($)).text).toBe('beneath')
  })

  test('all answers the unavailable line when the laps file cannot be read', async ($, on) => {
    const seen = world(on)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    seen.unreadable.add(LAPS)
    const r = await lapTimes($, 'all')
    expect(r.text).toBe('lap-stamp: the laps file could not be read.')
    expect(r.isTextDisplayOnly).toBe(true)
  })

  test('after a switch that raised no session start, this session reads the live session from the file', async ($, on) => {
    const seen = world(on)
    seen.files.set(LAPS, `${rowLine(storedRow({ session: 'S2' }))}\n`)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    seen.session = 'S2'
    expect((await lapTimes($)).text?.split('\n')[0]).toBe('lap-stamp · this session · 1 turn · lap total 30s · longest 30s')
    seen.session = 'S3'
    expect((await lapTimes($)).text).toBe('lap-stamp · no turns recorded in this session yet')
  })

  test('a load that finds no project passes the command on, and the next project registers it again', async ($, on) => {
    const seen = world(on)
    on('command.run', () => ({ text: 'beneath' }))
    await start($)
    seen.files.delete(HARNESS)
    await start($)
    expect((await lapTimes($, 'all')).text).toBe('beneath')
    seen.files.set(HARNESS, '{}')
    await start($)
    expect(seen.commands).toEqual(['lap-times', 'lap-times'])
    expect((await lapTimes($)).text).toMatch(/^lap-stamp · /)
  })

  test('all keeps a held row whose write was refused, as the session view does', async ($, on) => {
    const seen = world(on)
    seen.unwritable.add(LAPS)
    await start($)
    await promptedTurn($, seen, 't1', 5)
    expect((await lapTimes($)).text?.split('\n')[0]).toContain('1 turn')
    expect((await lapTimes($, 'all')).text?.split('\n')[0]).toContain('1 turn')
  })
})
