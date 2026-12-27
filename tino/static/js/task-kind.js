/**
 * The end of a file name tells what a Typst file is: a task (`…-A.typ`), the
 * solution of a task (`…-L.typ`) or any other content.
 */

export const TASK = 'task'
export const SOLUTION = 'solution'
export const CONTENT = 'content'

const TYPST = '.typ'
const SUFFIXES = { [CONTENT]: TYPST, [SOLUTION]: '-L.typ', [TASK]: '-A.typ' }

/** Kind of a file, or null if it is no Typst file. */

export const kindOf = path => {
  if (!path.endsWith(TYPST))
    return null
  return [TASK, SOLUTION].find(kind => path.endsWith(SUFFIXES[kind])) || CONTENT
}

/** Path without the ending that belongs to its kind. */

export const baseOf = path => {
  const kind = kindOf(path)
  return kind ? path.slice(0, -SUFFIXES[kind].length) : path
}

/** Path that a file has to get to be of another kind. */

export const pathForKind = (path, kind) => baseOf(path) + SUFFIXES[kind]

/** Path of the task that a solution belongs to; everything else stays as it is. */

export const taskPathOf = path => kindOf(path) === SOLUTION ? pathForKind(path, TASK) : path
