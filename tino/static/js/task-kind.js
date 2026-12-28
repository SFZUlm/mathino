/**
 * The end of a file name tells what a Typst file is: a task (`…-A.typ`), the
 * solution of a task (`…-L.typ`), a script (`…-S.typ`) or any other content.
 */

export const TASK = 'task'
export const SOLUTION = 'solution'
export const SCRIPT = 'script'
export const CONTENT = 'content'

const TYPST = '.typ'
const SUFFIXES = { [CONTENT]: TYPST, [SCRIPT]: '-S.typ', [SOLUTION]: '-L.typ', [TASK]: '-A.typ' }

/** Kind of a file, or null if it is no Typst file. */

export const kindOf = path => {
  if (!path.endsWith(TYPST))
    return null
  return [TASK, SOLUTION, SCRIPT].find(kind => path.endsWith(SUFFIXES[kind])) || CONTENT
}

const hasExtension = path => /\.[a-z][a-z0-9]*$/iu.test(path.split('/').pop())

/** A name without extension is meant to be a Typst file. */

export const withExtension = path => hasExtension(path) ? path : path + TYPST

/** Name to show: only other files than Typst files need their extension. */

export const shownName = path => path.endsWith(TYPST) ? path.slice(0, -TYPST.length) : path

/** Whether a file is a Typst file or gets one as soon as its kind is chosen. */

export const canHaveKind = path => kindOf(path) !== null || !hasExtension(path)

/** Path without the ending that belongs to its kind. */

export const baseOf = path => {
  const full = withExtension(path)
  const kind = kindOf(full)
  return kind ? full.slice(0, -SUFFIXES[kind].length) : path
}

/** Path that a file has to get to be of another kind. */

export const pathForKind = (path, kind) => baseOf(path) + SUFFIXES[kind]

/** Path of the task that a solution belongs to; everything else stays as it is. */

export const taskPathOf = path => kindOf(path) === SOLUTION ? pathForKind(path, TASK) : path
