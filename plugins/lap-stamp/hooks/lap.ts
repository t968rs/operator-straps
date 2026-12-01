import type { EngineInterface, On, PromptOrigin } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { ClockState, LapRow, StopReason } from '../types'
import { branchesText, branchKey, firstOnBranch, parseBranches, type BranchFirst } from './branch'
import { delivered, EMPTY_CLOCK, isLapPress, seedLastPrompt, started, stopped, submitted } from './clock'
import { branchesPathOf, lapsPathOf, readConfig, type LapConfig } from './config'
import { HARNESS_CONFIG_REL, rootCandidates } from './root'
import { buildRow, localStamp, newestPromptAt, parseAllRows, parseRows, rowLine } from './row'
import { lapTimesText, parseLapArgs, USAGE } from './table'

/**
 * Engine glue for lap-stamp: the main loop's turn events drive the clock (./clock), each stopped turn becomes
 * one row appended to `<state_dir>/lap-stamp/laps.jsonl` and pushed onto the 'lap-stamp' rows atom, and
 * `session.start` / `session.attach` read the session's rows back (D9). Each stop also asks git for the branch
 * and counts the row's time on it from `<state_dir>/lap-stamp/branches.json` (./branch). Active only in a
 * project holding `.claude/harness.json`. Subagent turns (`agentId`) are ignored. Fail open (D10): every host
 * call and file operation is guarded, a failure records nothing and blocks nothing, and nothing is written into
 * a reply, a prompt or a transcript row. Functions taking `$` are function declarations: the engine follows `$`
 * past an import only into one.
 */

type Dollar = EngineInterface
/** The project served: its root, its configuration and git's top level of the cwd (undefined outside git). */
type Watch = { root: string; cfg: LapConfig; top: string | undefined }
/**
 * Per-registration memory: the serial queue, the last known project, git's answered top levels ('' failed) and
 * whether `/lap-times` is registered.
 */
type Ctx = {
  tail: Promise<unknown>
  watch: Watch | undefined
  isKnown: boolean
  toplevels: Map<string, string>
  isCommandRegistered: boolean
}
/** What a main-loop `turn.complete` hands the row. */
type Stop = { turnId: string; answer: string; reason: StopReason }
/** What one resolution found; `isSure` is false when a host call failed on the way. */
type Probe = { watch: Watch | undefined; isSure: boolean }
/** One submission the clock took, with the wake reason it replaced, so a dropped prompt can be taken back. */
export type Submission = { originKind: string; at: number; priorWake: string | null }

const rowsAtom = atom({ plugin: 'lap-stamp', key: 'rows' } as const, [])
const clockAtom = atom({ plugin: 'lap-stamp', key: 'clock' } as const, EMPTY_CLOCK)
const sessionAtom = atom({ plugin: 'lap-stamp', key: 'session' } as const, null)

/** Bytes per ranged read of a laps file too large for one read (the host caps one answer at 4 MiB). */
export const RANGE_BYTES = 3 * 1024 * 1024
const GIT_TIMEOUT_MS = 10_000
const BOM = [0xef, 0xbb, 0xbf]

const noop = (): undefined => undefined

/** Serializes the glue's work: a press lands before the start that follows it, and no two writes interleave. */
function serial<T>(ctx: Ctx, work: () => Promise<T>): Promise<T | undefined> {
  const run = ctx.tail.then(work, work)
  ctx.tail = run.catch(noop)
  return run.catch(noop)
}

// ---------------------------------------------------------------------------
// Pure

/** The file's text with one more line, its last line ended first when it was not. */
export function withLine(text: string, line: string): string {
  const sep = text === '' || /[\r\n]$/.test(text) ? '' : '\n'
  return `${text}${sep}${line}\n`
}

/** The file's rows, then each held row the file lacks (a write that was refused), by turn id. */
export function mergeRows(fromFile: readonly LapRow[], held: readonly LapRow[]): LapRow[] {
  const turns = new Set(fromFile.map(r => r.turn))
  return [...fromFile, ...held.filter(r => !turns.has(r.turn))]
}

/** A submission's origin kind; undefined when the event carries none. */
export function originKindOf(origin: PromptOrigin | undefined): string | undefined {
  const o: unknown = origin
  const kind: unknown = typeof o === 'object' && o !== null ? (o as { kind?: unknown }).kind : undefined
  return typeof kind === 'string' ? kind : undefined
}

/** True when a `prompt.submit` result is a drop. */
export function isDropped(result: unknown): boolean {
  return typeof result === 'object' && result !== null && typeof (result as { drop?: unknown }).drop === 'string'
}

/** Takes a dropped submission back: its press leaves the queue, or its wake reason yields to the prior one. */
export function withdrawn(state: ClockState, s: Submission): ClockState {
  if (isLapPress(s.originKind)) {
    return { ...state, pending: state.pending.filter(p => !(p.at === s.at && p.origin === s.originKind)) }
  }
  return state.pendingWake === s.originKind ? { ...state, pendingWake: s.priorWake } : state
}

/**
 * The clock for a stop in `session`. The same session keeps it; the first known session seeds it from the file;
 * a switched session (a /clear or a resume, which raise no `session.start`) rebuilds the newest and consumed
 * press from that session's rows, null when none, and clears the wake reason, keeping the running turn and the
 * pending presses.
 */
export function clockFor(
  clock: ClockState,
  session: string | undefined,
  known: string | null,
  text: string | undefined,
): ClockState {
  if (session === undefined || session === known) return clock
  const newestAt = text === undefined ? null : newestPromptAt(parseRows(text, session))
  if (known === null) return seedLastPrompt(clock, newestAt)
  return { ...clock, lastPromptAt: newestAt, consumedAt: newestAt, pendingWake: null }
}

/** The bytes a standard base64 text holds. */
export function bytesOf(base64: string): Uint8Array {
  const bin = atob(base64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** UTF-8 text of byte pieces joined in order; a leading BOM is kept as U+FEFF. */
export function textOf(parts: readonly Uint8Array[]): string {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    all.set(p, at)
    at += p.length
  }
  const hasBom = BOM.every((b, i) => all[i] === b)
  const body = new TextDecoder('utf-8').decode(hasBom ? all.subarray(3) : all)
  return hasBom ? `\uFEFF${body}` : body
}

// ---------------------------------------------------------------------------
// Host access

async function nowOf($: Dollar): Promise<number | undefined> {
  try {
    const at = await $.clock.now()
    return typeof at === 'number' && Number.isFinite(at) ? at : undefined
  } catch {
    return undefined
  }
}

async function sessionIdOf($: Dollar): Promise<string | undefined> {
  try {
    const id = await $.session.id()
    return typeof id === 'string' && id !== '' ? id : undefined
  } catch {
    return undefined
  }
}

/**
 * `git rev-parse --show-toplevel` from `start`: the top, '' when git answers with none (no start, a non-zero
 * exit), undefined when the run itself fails (the host rejects it). Only an answer is remembered, so a failed
 * run is tried again on the next resolution.
 */
async function toplevelOf($: Dollar, ctx: Ctx, start: string | undefined): Promise<string | undefined> {
  if (start === undefined || start.trim() === '') return ''
  const known = ctx.toplevels.get(start)
  if (known !== undefined) return known
  const argv = ['git', '-C', start, 'rev-parse', '--show-toplevel']
  const ran = await $.process.run(argv, { timeoutMs: GIT_TIMEOUT_MS }).catch(noop)
  if (ran === undefined) return undefined
  const top = ran.exitCode !== 0 ? '' : ran.stdout.trim()
  ctx.toplevels.set(start, top)
  return top
}

/**
 * The first candidate root (./root) whose `.claude/harness.json` reads, with its configuration. Sure of an
 * absence only when every host call answered (the git probe included) and no candidate's file exists.
 */
async function resolveWatch($: Dollar, ctx: Ctx): Promise<Probe> {
  let isSure = true
  const doubt = (): undefined => {
    isSure = false
    return undefined
  }
  const env = await $.env.get('CLAUDE_PROJECT_DIR').catch(doubt)
  const cwd = await $.session.cwd().catch(doubt)
  const found = await toplevelOf($, ctx, cwd).catch(noop)
  const top = found === undefined ? doubt() : found === '' ? undefined : found
  for (const root of rootCandidates(env, cwd, top)) {
    const path = `${root}/${HARNESS_CONFIG_REL}`
    const text = await $.fs.read(path).catch(noop)
    if (typeof text === 'string') return { watch: { root, cfg: readConfig(text), top }, isSure: true }
    if (await $.fs.exists(path).catch(() => true)) isSure = false
  }
  return { watch: undefined, isSure }
}

/**
 * The project the glue serves: resolved afresh when asked, else once and then remembered. A resolution that
 * failed on a host call keeps the last known project; only a sure absence of the file deactivates.
 */
async function watchOf($: Dollar, ctx: Ctx, isFresh: boolean): Promise<Watch | undefined> {
  if (isFresh || !ctx.isKnown) {
    const probe = await resolveWatch($, ctx).catch((): Probe => ({ watch: undefined, isSure: false }))
    if (probe.watch !== undefined || probe.isSure) ctx.watch = probe.watch
    ctx.isKnown = true
  }
  return ctx.watch
}

/** The file read in ranges of at most RANGE_BYTES; undefined when any range fails or comes back short. */
async function readRanges($: Dollar, path: string, size: number): Promise<string | undefined> {
  const parts: Uint8Array[] = []
  for (let offset = 0; offset < size; offset += RANGE_BYTES) {
    const length = Math.min(RANGE_BYTES, size - offset)
    const got = await $.fs.read(path, { as: 'bytes', offset, length }).catch(noop)
    const bytes = got === undefined ? undefined : bytesOf(got.base64)
    if (bytes === undefined || bytes.length !== length) return undefined
    parts.push(bytes)
  }
  return textOf(parts)
}

/**
 * A state file's text (the laps file, the branches file): '' when it does not exist; read in ranges when one read
 * is refused (a file over the host's 4 MiB answer); undefined when it exists (or may) but cannot be read.
 */
async function stateText($: Dollar, path: string): Promise<string | undefined> {
  const raw = await $.fs.read(path).catch(noop)
  if (typeof raw === 'string') return raw
  const st = await $.fs.stat(path).catch(noop)
  if (st === undefined) return (await $.fs.exists(path).catch(() => true)) ? undefined : ''
  if (st.kind !== 'file' || st.size <= 0) return undefined
  return readRanges($, path, st.size)
}

/** Stdout of one git command in `dir`, trimmed; undefined on a refused run or a non-zero exit. */
async function gitLine($: Dollar, dir: string, args: readonly string[]): Promise<string | undefined> {
  const ran = await $.process.run(['git', '-C', dir, ...args], { timeoutMs: GIT_TIMEOUT_MS }).catch(noop)
  return ran === undefined || ran.exitCode !== 0 ? undefined : ran.stdout.trim()
}

/**
 * The project's checked-out branch: `git branch --show-current` in the root that holds harness.json and the
 * branches file, not in the cwd's top level, so a cwd inside a nested repository (a submodule) still reads the
 * project's branch. It prints the bare name even when a tag shares it (where `rev-parse --abbrev-ref HEAD` prints
 * `heads/<name>`), names a branch with no commits yet and prints nothing on a detached HEAD. Null when the cwd is
 * outside git, on a detached HEAD or when git names none (./branch).
 */
async function branchOf($: Dollar, w: Watch): Promise<string | null> {
  if (w.top === undefined) return null
  return branchKey(await gitLine($, w.root, ['branch', '--show-current']))
}

const NO_BRANCH: BranchFirst = { first: null, file: null }

/**
 * The first prompt the stop's branch counts from, and the branches file to write when this stop's press is the
 * first. Nothing is known when the branch is not, or when the file exists but does not read or parse.
 */
async function branchFirstOf($: Dollar, w: Watch, promptAt: number | null): Promise<BranchFirst> {
  const branch = await branchOf($, w)
  if (branch === null) return NO_BRANCH
  const text = await stateText($, branchesPathOf(w.root, w.cfg))
  const file = text === undefined ? null : parseBranches(text)
  return file === null ? NO_BRANCH : firstOnBranch(file, branch, promptAt, localStamp)
}

// ---------------------------------------------------------------------------
// Clock moves

/** Applies one clock reducer at the time `at` resolves to; nothing when inactive or the clock was refused. */
async function moveClock(
  $: Dollar,
  ctx: Ctx,
  at: Promise<number | undefined>,
  change: (c: ClockState, at: number) => ClockState,
): Promise<void> {
  const w = await watchOf($, ctx, false)
  const t = await at
  if (w === undefined || t === undefined) return
  await update($, clockAtom, c => change(c, t))
}

/** Applies a submission to the clock; the submission as taken, else undefined (inactive, no clock). */
async function takeSubmission(
  $: Dollar,
  ctx: Ctx,
  originKind: string,
  at: Promise<number | undefined>,
): Promise<Submission | undefined> {
  const w = await watchOf($, ctx, false)
  const t = await at
  if (w === undefined || t === undefined) return undefined
  let priorWake: string | null = null
  await update($, clockAtom, c => {
    priorWake = c.pendingWake
    return submitted(c, { originKind, at: t })
  })
  return { originKind, at: t, priorWake }
}

async function withdraw($: Dollar, s: Submission): Promise<void> {
  await update($, clockAtom, c => withdrawn(c, s))
}

// ---------------------------------------------------------------------------
// Rows

/** Puts the row on the rows atom; a session other than `known` first loads its rows from `text`. */
async function keepRow($: Dollar, row: LapRow, text: string | undefined, known: string | null): Promise<void> {
  if (known === row.session) {
    await update($, rowsAtom, rows => [...rows, row])
    return
  }
  const loaded = text === undefined ? [] : parseRows(text, row.session)
  await update($, rowsAtom, () => [...loaded, row])
  await update($, sessionAtom, () => row.session)
}

/**
 * A main-loop stop: the running turn's timing becomes one row, kept in memory, and the file text read at the
 * start is written back with the row's line added (never written when the file exists but does not read). The
 * host has no append call, so a row another session wrote in between is lost (README Known limitations). The
 * row counts its time on the branch from the branch's first prompt; a first prompt is written to the branches
 * file before the row, and a refused write of it still lets the row land. A stray stop records nothing.
 */
async function completed($: Dollar, ctx: Ctx, e: Stop, at: Promise<number | undefined>): Promise<void> {
  const w = await watchOf($, ctx, true)
  const t = await at
  if (w === undefined || t === undefined) return
  const path = lapsPathOf(w.root, w.cfg)
  const session = await sessionIdOf($)
  const text = session === undefined ? undefined : await stateText($, path)
  const known = await read($, sessionAtom)
  const out = stopped(clockFor(await read($, clockAtom), session, known, text), e.turnId, t)
  if (out.timing === null) return
  await update($, clockAtom, () => out.state)
  if (session === undefined) return
  const branch = await branchFirstOf($, w, out.timing.promptAt).catch((): BranchFirst => NO_BRANCH)
  const row = buildRow({
    session, turn: e.turnId, timing: out.timing, reason: e.reason, answer: e.answer,
    branchFirstPromptAt: branch.first,
  })
  await keepRow($, row, text, known).catch(noop)
  if (branch.file !== null) await $.fs.write(branchesPathOf(w.root, w.cfg), branchesText(branch.file)).catch(noop)
  if (text !== undefined) await $.fs.write(path, withLine(text, rowLine(row)))
}

/**
 * Reads the session's rows into the atom, keeping held rows the file lacks, and seeds the clock (D9). A switch
 * from another known session rebuilds the clock by the same rule a stop applies (clockFor), so the previous
 * session's last prompt never carries over.
 */
async function load($: Dollar, ctx: Ctx, isFresh: boolean): Promise<void> {
  const w = await watchOf($, ctx, isFresh)
  if (w === undefined) ctx.isCommandRegistered = false
  else await registerLapTimes($, ctx)
  const session = w === undefined ? undefined : await sessionIdOf($)
  if (w === undefined || session === undefined) return
  const text = await stateText($, lapsPathOf(w.root, w.cfg))
  const fromFile = text === undefined ? [] : parseRows(text, session)
  const known = await read($, sessionAtom)
  const held = known === session ? await read($, rowsAtom) : []
  const rows = mergeRows(fromFile, held)
  await update($, rowsAtom, () => rows)
  await update($, sessionAtom, () => session)
  const newestAt = newestPromptAt(rows)
  const isSwitch = known !== null && known !== session
  await update($, clockAtom, c => (isSwitch ? clockFor(c, session, known, text) : seedLastPrompt(c, newestAt)))
}

// ---------------------------------------------------------------------------
// The /lap-times command

const LAP_TIMES = 'lap-times'
const LAP_TIMES_DESCRIPTION = 'Show lap times as a table: this session, or all sessions with `all`'
const LAP_TIMES_UNAVAILABLE = 'lap-stamp: the laps file could not be read.'

/**
 * Registers `/lap-times` once per registration of the hooks, at a load in a project the glue serves; a refusal
 * leaves it unregistered. A load that resolves to no project clears the flag (load), so the command passes on
 * there and registers again at the next load in a project.
 */
async function registerLapTimes($: Dollar, ctx: Ctx): Promise<void> {
  if (ctx.isCommandRegistered) return
  await $.command
    .register({ name: LAP_TIMES, description: LAP_TIMES_DESCRIPTION, argumentHint: '[all] [N]' })
    .then(() => {
      ctx.isCommandRegistered = true
    })
    .catch(noop)
}

/** The laps file's text in the project the glue serves; undefined when inactive or the file does not read. */
async function servedLapsText($: Dollar, ctx: Ctx): Promise<string | undefined> {
  const w = await watchOf($, ctx, false)
  return w === undefined ? undefined : stateText($, lapsPathOf(w.root, w.cfg))
}

/**
 * The live session's rows: from memory when it is the session the rows atom holds (or the id does not read),
 * else from the laps file (a /clear or a resume raises no `session.start`); undefined when the file does not read.
 */
async function sessionRows($: Dollar, ctx: Ctx): Promise<LapRow[] | undefined> {
  const known = await read($, sessionAtom)
  const live = await sessionIdOf($)
  if (live === undefined || live === known) {
    return known === null ? [] : (await read($, rowsAtom)).filter(r => r.session === known)
  }
  const text = await servedLapsText($, ctx)
  return text === undefined ? undefined : parseRows(text, live)
}

/**
 * The rows `/lap-times` shows: the live session's (sessionRows), or every session's from the laps file plus the
 * held rows the file lacks (a refused write), so both views count the current session alike.
 */
async function lapTimesRows($: Dollar, ctx: Ctx, isAllSessions: boolean): Promise<LapRow[] | undefined> {
  if (!isAllSessions) return sessionRows($, ctx)
  const text = await servedLapsText($, ctx)
  return text === undefined ? undefined : mergeRows(parseAllRows(text), await read($, rowsAtom))
}

/** The `/lap-times` answer for `args` at a terminal `columns` wide: the table, the usage line or a failure. */
async function lapTimesAnswer($: Dollar, ctx: Ctx, args: string, columns: number): Promise<string> {
  const parsed = parseLapArgs(args)
  if (parsed === null) return USAGE
  const rows = await serial(ctx, () => lapTimesRows($, ctx, parsed.isAllSessions))
  return rows === undefined ? LAP_TIMES_UNAVAILABLE : lapTimesText(rows, { ...parsed, columns })
}

/** Answers `/lap-times` while registered, for the person alone; passes it on otherwise. */
function registerCommand(on: On, ctx: Ctx): void {
  on('command.run', { command: LAP_TIMES }, async ($, e, next) => {
    if (!ctx.isCommandRegistered) return next(e)
    const text = await lapTimesAnswer($, ctx, e.args, e.presentation.columns)
    return { text, isTextDisplayOnly: true as const }
  }).catch((_$, e, next) =>
    ctx.isCommandRegistered ? { text: LAP_TIMES_UNAVAILABLE, isTextDisplayOnly: true as const } : next(e),
  )
}

// ---------------------------------------------------------------------------
// Hooks

/** A row through the delivery door: a lap press reaching the main loop attaches to its running turn (D2). */
async function afterDelivery(
  $: Dollar,
  ctx: Ctx,
  e: { origin: unknown; agentId?: string },
  at: Promise<number | undefined>,
): Promise<void> {
  const kind = originKindOf(e.origin as PromptOrigin | undefined)
  if (e.agentId !== undefined || kind === undefined || !isLapPress(kind)) return
  await serial(ctx, () => moveClock($, ctx, at, delivered))
}

/** The lap-press hooks: a submission (the press, D1) and its delivery into a running turn (D2). */
function registerPresses(on: On, ctx: Ctx): void {
  // The press is queued before `next`: the turn it starts begins inside `next`, and its start must find it.
  // A prompt dropped beneath is taken back once `next` says so.
  on('prompt.submit', async ($, e, next) => {
    const kind = originKindOf(e.origin)
    const at = nowOf($)
    const taken = kind === undefined
      ? Promise.resolve(undefined)
      : serial(ctx, () => takeSubmission($, ctx, kind, at))
    const r = await next(e)
    const sub = await taken
    if (sub !== undefined && isDropped(r)) await serial(ctx, () => withdraw($, sub))
    return r
  })

  // Door `delivery` only: a `queue` row is the message-queue record raised when a prompt is queued at Enter,
  // not a delivery into the running turn, and D2 attaches a mid-turn press only on a reported delivery.
  on('session.append', { door: 'delivery' }, async ($, e, next) => {
    const at = nowOf($)
    const r = await next(e)
    await afterDelivery($, ctx, e, at).catch(noop)
    return r
  })
}

/** The turn and session hooks: the main loop's start and stop (D2, D3), and the rows read back (D9). */
function registerTurns(on: On, ctx: Ctx): void {
  on('turn.start', async ($, e, next) => {
    const at = e.agentId === undefined ? nowOf($) : undefined
    const r = await next(e)
    if (at !== undefined) await serial(ctx, () => moveClock($, ctx, at, (c, t) => started(c, e.turnId, t)))
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const at = e.agentId === undefined ? nowOf($) : undefined
    const r = await next(e)
    const stop: Stop = { turnId: e.turnId, answer: e.answer, reason: e.reason }
    if (at !== undefined) await serial(ctx, () => completed($, ctx, stop, at))
    return r
  })

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await serial(ctx, () => load($, ctx, true))
    return r
  })

  on('session.attach', async ($, e, next) => {
    const r = await next(e)
    await serial(ctx, () => load($, ctx, false))
    return r
  })
}

/** Registers the lap hooks; each observes, returns what the host returned and never throws its own failure. */
export function registerLap(on: On): void {
  const ctx: Ctx = {
    tail: Promise.resolve(), watch: undefined, isKnown: false, toplevels: new Map(), isCommandRegistered: false,
  }
  registerPresses(on, ctx)
  registerTurns(on, ctx)
  registerCommand(on, ctx)
}
