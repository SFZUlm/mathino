import { TASK, baseOf, kindOf } from './task-kind.js'
import { t } from './i18n.js'

/** Key of the only part of a task without parts, as it is saved. */

const WHOLE_TASK = 'ganze Aufgabe'

export const taskPaths = paths => [...paths].filter(path => kindOf(path) === TASK)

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
    : [{ name: '', parts: [{ key: WHOLE_TASK, label: t('whole task') }] }],
  title,
  topic,
})
