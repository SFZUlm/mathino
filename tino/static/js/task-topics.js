import { TASK_SUFFIX, topicOf } from './task-parser.js'

const SOLUTION = /-L\.typ$/u

/** Colour class and icon of each topic, the same in tree and overview. */

export const TOPICS = {
  'Analysis': { cls: 'analysis', icon: 'show_chart' },
  'Analytische Geometrie': { cls: 'geometrie', icon: 'deployed_code' },
  'Stochastik': { cls: 'stochastik', icon: 'casino' },
}

/**
 * Knows the topic of every task. It is read once per task, a
 * solution has the topic of its task.
 */

export class TaskTopics {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app

    /** Topic by `bucket/path`; undefined while it is not known. */

    this._topics = new Map()
  }

  /** Read the missing topics of a bucket, then colour the tree. */

  async load(slug, paths) {
    const missing = [...paths]
      .filter(path => path.endsWith(TASK_SUFFIX) && !this._topics.has(slug + '/' + path))
    if (!missing.length)
      return
    missing.forEach(path => this._topics.set(slug + '/' + path, ''))
    try {
      const outlines = await this.app.progress.outlines(slug)
      missing.forEach(path => this._topics.set(slug + '/' + path, topicOf(outlines[path] || '')))
    }
    catch {
      missing.forEach(path => this._topics.delete(slug + '/' + path))
    }
    this.app.fileTree.refreshDots()
  }

  /** Colour a file of the tree. Tasks get its icon, solutions are indented. */

  mark(item, slug, path) {
    const task = path.replace(SOLUTION, TASK_SUFFIX)
    item.classList.toggle('solution-file', SOLUTION.test(path))
    const topic = TOPICS[this._topics.get(slug + '/' + task)]
    if (!topic)
      return
    item.classList.add('topic-' + topic.cls)
    const icon = item.querySelector('.file-icon')
    if (icon && path === task)
      icon.textContent = topic.icon
  }

}
