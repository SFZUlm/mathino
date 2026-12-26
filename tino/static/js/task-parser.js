/**
 * Finds the tasks of a bucket and their parts in the Typst source.
 */

export const TASK_SUFFIX = '-A.typ'
const SOLUTION_SUFFIX = '-L.typ'

const PART = /^\s*#teil\("([^"]+)"\)/u
const SECTION = /^(?:#block\([^)]*\)\[)?\*Aufgabe ([^*]+)\*/u
const TITLE = /^\/\/ [^:]+: (.+?)(?: \([^()]*\))?$/u
const TOPIC = /#sym\.dot\.c (Analysis|Analytische Geometrie|Stochastik)/u

/** Path of the task that a solution belongs to; a task stays as it is. */

export const taskPathOf = path => path.endsWith(SOLUTION_SUFFIX)
  ? path.slice(0, -SOLUTION_SUFFIX.length) + TASK_SUFFIX : path

/** Key of the only checkbox of a task without parts. */

const WHOLE_TASK = 'ganze Aufgabe'

/** Task files of a bucket: `…-A.typ`, or all but the solutions if there are none. */

export const taskPaths = paths => {
  const typ = [...paths].filter(path => path.endsWith('.typ'))
  const tasks = typ.filter(path => path.endsWith(TASK_SUFFIX))
  return tasks.length ? tasks : typ.filter(path => !path.endsWith(SOLUTION_SUFFIX))
}

const parseSections = lines => {
  const sections = [{ name: '', parts: [] }]
  lines.forEach(line => {
    const section = SECTION.exec(line)
    const part = PART.exec(line)
    if (section)
      sections.push({ name: section[1].trim(), parts: [] })
    if (!part)
      return
    const current = sections[sections.length - 1]
    current.parts.push({
      key: (current.name ? current.name + ' ' : '') + part[1], label: part[1],
    })
  })
  const used = sections.filter(section => section.parts.length)
  return used.length
    ? used : [{ name: '', parts: [{ key: WHOLE_TASK, label: WHOLE_TASK }] }]
}

/** Topic named in the header of a task, or an empty string. */

export const topicOf = source => {
  const topic = TOPIC.exec(source)
  return topic ? topic[1] : ''
}

/** Name, title, topic and parts of a task. */

export const parseTask = (path, source) => {
  const lines = source.split('\n')
  const title = TITLE.exec(lines[0].trim())
  return {
    name: path.endsWith(TASK_SUFFIX)
      ? path.slice(0, -TASK_SUFFIX.length) : path.replace(/\.typ$/u, ''),
    path,
    sections: parseSections(lines),
    title: title ? title[1] : '',
    topic: topicOf(source),
  }
}
