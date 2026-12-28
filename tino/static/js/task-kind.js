/**
 * The end of a file name tells what a Typst file is: a task (`…-A.typ`), the
 * solution of a task (`…-L.typ`) or any other content. PDF files are content, too,
 * unless they are material that is only linked.
 */

export const TASK = 'task'
export const SOLUTION = 'solution'
export const CONTENT = 'content'

const TYPST = '.typ'
const PDF = '.pdf'
const MATERIAL = 'material/'
const SUFFIXES = { [CONTENT]: TYPST, [SOLUTION]: '-L.typ', [TASK]: '-A.typ' }

/** Whether a file is a PDF file in the list. */

export const isPdfContent = path => path.endsWith(PDF) && !path.startsWith(MATERIAL)

/** Kind of a file, or null if it is neither a Typst file nor a PDF file in the list. */

export const kindOf = path => {
  if (isPdfContent(path))
    return CONTENT
  if (!path.endsWith(TYPST))
    return null
  return [TASK, SOLUTION].find(kind => path.endsWith(SUFFIXES[kind])) || CONTENT
}

const hasExtension = path => /\.[a-z][a-z0-9]*$/iu.test(path.split('/').pop())

/** A name without extension is meant to be a Typst file. */

export const withExtension = path => hasExtension(path) ? path : path + TYPST

/** A new name as somebody typed it: Typst and PDF files keep their extension. */

export const renamed = (path, name) => {
  if (path.endsWith(PDF))
    return name.toLowerCase().endsWith(PDF) ? name.slice(0, -PDF.length) + PDF : name + PDF
  return kindOf(path) ? withExtension(name) : name
}

/** Name to show: only other files than Typst files need their extension. */

export const shownName = path => path.endsWith(TYPST) ? path.slice(0, -TYPST.length) : path

/** Whether a file is a Typst file or gets one as soon as its kind is chosen. */

export const canHaveKind = path => path.endsWith(TYPST) || !hasExtension(path)

/** Path without the ending that belongs to its kind. */

export const baseOf = path => {
  if (isPdfContent(path))
    return path.slice(0, -PDF.length)
  const full = withExtension(path)
  const kind = kindOf(full)
  return kind ? full.slice(0, -SUFFIXES[kind].length) : path
}

/** Path that a file has to get to be of another kind. */

export const pathForKind = (path, kind) => baseOf(path) + SUFFIXES[kind]

/** Path of the task that a solution belongs to; everything else stays as it is. */

export const taskPathOf = path => kindOf(path) === SOLUTION ? pathForKind(path, TASK) : path
