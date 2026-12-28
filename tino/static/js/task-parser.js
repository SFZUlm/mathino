import { CONTENT, TASK, baseOf, kindOf } from './task-kind.js'
import { t } from './i18n.js'

/** Key of the only part of a task without parts, as it is saved. */

const WHOLE_TASK = 'ganze Aufgabe'

export const taskPaths = paths => [...paths].filter(path => kindOf(path) === TASK)

/** Files that may be in the overview; whether other content is depends on its type. */

export const documentPaths = paths => [...paths].filter(path => [CONTENT, TASK].includes(kindOf(path)))

/**
 * Files that people can rate: all tasks, and other content as soon as it has a
 * type. So a collection of formulas without one is no work to do.
 */

export const workPaths = (paths, outlines) => documentPaths(paths)
  .filter(path => kindOf(path) === TASK || Boolean((outlines[path] || {}).topic))

/** Paths are only unique within a bucket. */

export const taskId = (slug, path) => slug + '/' + path

/** Name, title, topic and parts of a task, from what the server read in it. */

export const buildTask = (path, { sections = [], title = '', topic = '' } = {}) => ({
  name: baseOf(path),
  path,
  sections: sections.length
    ? sections.map(({ name, parts }) => ({
      name,
      parts: parts.map(label => ({ key: (name ? name + ' ' : '') + label, label })),
    }))
    : [{ name: '', parts: [{ key: WHOLE_TASK, label: t(kindOf(path) === CONTENT ? 'whole content' : 'whole task') }] }],
  title,
  topic,
})

/** Name of a part as people read it: with the name of its section, if there is one. */

export const partName = ({ sections }, key) => {
  const section = sections.find(({ name, parts }) => !name && parts.some(part => part.key === key))
  return section ? section.parts.find(part => part.key === key).label : key
}
