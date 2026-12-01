import type { LapRow } from '../types'
import { fingerprintOf } from './fingerprint'

/**
 * Stamp text and matching for lap-stamp. Pure: no host access, no clock reads, no file I/O. The render glue
 * hands in the session's rows from memory and draws what these functions return. A stamp shows the row's own
 * stored values, never recomputed ones.
 */

/** Largest gap in ms between a TurnDuration line's `durationMs` and a row's `stop_at - start_at` that still matches. */
export const DURATION_TOLERANCE_MS = 2000

const SEP = ' · '
const BAR = ' | '
/** What separates the lines of a stacked stamp. */
const LINE = '\n'
/** What ends every wrapped row but the last. */
const TRAIL = ' |'
const NO_CLOCK = '--:--:--'
const LIST_PREFIX = 'identical replies: '

/** `Ns` under a minute, `Mm Ss` under an hour, `Hh Mm` above; whole seconds floored, a bad value reads as zero. */
export function formatDuration(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (total < 3600) return `${minutes}m ${total % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** Shape of a stored ISO 8601 instant with its local offset; the clock sits in capture group 1. */
const STORED_CLOCK = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

/** The `HH:MM:SS` stored in an ISO 8601 instant, read as written; a placeholder when the text does not match. */
export function clockOf(iso: string): string {
  const m = STORED_CLOCK.exec(iso)
  return m?.[1] ?? NO_CLOCK
}

/** The context parts of a stamp: `since prompt <dur>` on a wake row that has one, `on branch <dur>` when known. */
function contextParts(row: LapRow): string[] {
  const parts: string[] = []
  if (row.kind === 'wake' && row.since_prompt_ms !== null) {
    parts.push(`since prompt ${formatDuration(row.since_prompt_ms)}`)
  }
  const onBranch = row.on_branch_ms ?? null
  if (onBranch !== null) parts.push(`on branch ${formatDuration(onBranch)}`)
  return parts
}

/** The lap part of a stamp: `lap <dur>`, then the context parts, on one line. */
function lapPart(row: LapRow): string {
  return [`lap ${formatDuration(row.lap_ms)}`, ...contextParts(row)].join(SEP)
}

/** One row's stamp on one line, as a `TurnDuration` line draws it: `HH:MM:SS · lap <dur>[ · <context>]`. */
export function stampText(row: LapRow): string {
  return `${clockOf(row.stop_at)}${SEP}${lapPart(row)}`
}

/**
 * One row's stamp under a reply block: `HH:MM:SS · lap <dur>`, then on a second line the context parts
 * (`since prompt <dur>[ · on branch <dur>]`); a row with no context part is the one line.
 */
export function stackedStamp(row: LapRow): string {
  const head = `${clockOf(row.stop_at)}${SEP}lap ${formatDuration(row.lap_ms)}`
  const context = contextParts(row)
  return context.length === 0 ? head : `${head}${LINE}${context.join(SEP)}`
}

/** One candidate of an identical-replies list: `<HH:MM:SS> lap <dur>[ · since prompt <dur>][ · on branch <dur>]`. */
function candidateText(row: LapRow): string {
  return `${clockOf(row.stop_at)} ${lapPart(row)}`
}

/**
 * The rows whose answer fingerprint equals the block's, in file order. A block with no text after
 * normalization matches nothing, and a row with an empty answer (null hash) is never a candidate.
 */
export function rowsForBlock(rows: readonly LapRow[], text: string): LapRow[] {
  const fp = fingerprintOf(text)
  if (fp === null) return []
  return rows.filter(r => r.answer_hash === fp.hash && r.answer_len === fp.len)
}

/**
 * The stamp for the rows matching one block: null for none, the row's own stacked stamp for one, and for
 * several identical replies one list of every candidate in file order.
 */
export function blockStamp(rows: readonly LapRow[]): string | null {
  const [first] = rows
  if (first === undefined) return null
  if (rows.length === 1) return stackedStamp(first)
  return `${LIST_PREFIX}${rows.map(candidateText).join(BAR)}`
}

/** `stop_at - start_at` of a row in ms; NaN when either time does not parse. */
function spanOf(row: LapRow): number {
  return Date.parse(row.stop_at) - Date.parse(row.start_at)
}

/**
 * The row a TurnDuration line belongs to: the one whose span is within the tolerance of `durationMs`, when it is
 * the only such row of the session and its answer is empty; else null. The duration is a match key only.
 */
export function durationRow(rows: readonly LapRow[], durationMs: number): LapRow | null {
  const near = rows.filter(r => Math.abs(spanOf(r) - durationMs) <= DURATION_TOLERANCE_MS)
  const [only] = near
  if (near.length !== 1 || only === undefined) return null
  return only.answer_hash === null ? only : null
}

/** One wrappable piece of a stamp: its text and the joiner placed before it when it shares a row with the last. */
type Piece = { text: string; join: string }

/** Splits a stamp into the list prefix (when present) and its bar-separated candidates. */
function piecesOf(text: string): Piece[] {
  const [head = '', ...rest] = text.split(BAR)
  const pieces: Piece[] = []
  if (head.startsWith(LIST_PREFIX)) {
    pieces.push({ text: LIST_PREFIX.trimEnd(), join: '' })
    pieces.push({ text: head.slice(LIST_PREFIX.length), join: ' ' })
  } else {
    pieces.push({ text: head, join: '' })
  }
  return pieces.concat(rest.map(r => ({ text: r, join: BAR })))
}

/** The bar a row ends in when `next` (a candidate) starts the following row; none at the end or after the prefix. */
const trailBefore = (next: Piece | undefined): string => (next !== undefined && next.join === BAR ? TRAIL : '')

/** Greedy packing of the pieces into rows; every row that a candidate follows ends in a bar, and fits with it. */
function packRows(pieces: readonly Piece[], width: number): string[] {
  const rows: string[] = []
  let line = ''
  pieces.forEach((piece, i) => {
    if (line === '') {
      line = piece.text
      return
    }
    const joined = `${line}${piece.join}${piece.text}`
    if (joined.length + trailBefore(pieces[i + 1]).length <= width) {
      line = joined
      return
    }
    rows.push(`${line}${trailBefore(piece)}`)
    line = piece.text
  })
  rows.push(line)
  return rows
}

/**
 * Right-aligns a stamp to `width`, each line of a stacked stamp on its own row. A line wider than the width
 * splits into further right-aligned rows: the list prefix and the candidates are separate pieces, and every row
 * a candidate follows ends in a bar and fits with it. No candidate is dropped; a piece wider than the width less
 * its bar stays whole and overflows. A width that is not a positive finite number returns the lines as they are.
 */
export function wrapRight(text: string, width: number): string[] {
  const lines = text.split(LINE)
  if (!Number.isFinite(width) || width <= 0) return lines
  const rows = lines.flatMap(line => (line.length <= width ? [line] : packRows(piecesOf(line), width)))
  return rows.map(r => r.padStart(width))
}
