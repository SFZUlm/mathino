import { CONTENT, SCRIPT, SOLUTION, TASK, kindOf, taskPathOf } from './task-kind.js'

/** Icons of the topics that MATHINO starts with, by short name. */

const ICONS = { ana: 'show_chart', geom: 'deployed_code', sto: 'casino' }
const TASK_ICON = 'assignment'
const FILE_ICONS = { [CONTENT]: 'article', [SCRIPT]: 'menu_book' }

/**
 * Knows the topics that the administrators set and the topic of every file. A
 * solution has the topic of its task.
 */

export class TaskTopics {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._list = []

    /** Topic by `bucket/path`; undefined while it is not known. */

    this._topics = new Map()
  }

  /** Use other topics; those of the files are read again. */

  async set(list) {
    this._list = list
    this._topics.clear()
    await this.app.fileTree.reloadTopics()
  }

  /** All topics, in the order of the settings. */

  get all() {
    return this._list
  }

  /** Name, icon and colour of a topic, for tasks without one the defaults. */

  describe(short) {
    const topic = this._list.find(item => item.short === short)
    return topic
      ? { ...topic, icon: ICONS[short.toLowerCase()] || TASK_ICON }
      : { colour: '', icon: TASK_ICON, name: '', short: '' }
  }

  /** Give an element the colour of a topic. */

  static colour(el, { colour }) {
    el.classList.toggle('has-topic', Boolean(colour))
    if (colour)
      el.style.setProperty('--topic', colour)
  }

  /** Read the missing topics of a bucket, then colour the tree. */

  async load(slug, paths) {
    const missing = [...paths]
      .filter(path => [CONTENT, SCRIPT, TASK].includes(kindOf(path)) && !this._topics.has(slug + '/' + path))
    if (!missing.length)
      return
    missing.forEach(path => this._topics.set(slug + '/' + path, ''))
    try {
      const outlines = await this.app.progress.outlines(slug)
      missing.forEach(path => this._topics.set(slug + '/' + path, (outlines[path] || {}).topic || ''))
    }
    catch {
      missing.forEach(path => this._topics.delete(slug + '/' + path))
    }
    this.app.fileTree.refreshDots()
  }

  /** Icon and colour of a file in the tree. Solutions are indented. */

  mark(item, slug, path) {
    const kind = kindOf(path)
    if (!kind)
      return
    const topic = this.describe(this._topics.get(slug + '/' + taskPathOf(path)))
    item.classList.toggle('solution-file', kind === SOLUTION)
    TaskTopics.colour(item, topic)
    const icon = item.querySelector('.file-icon')
    if (icon && kind !== SOLUTION)
      icon.textContent = kind === TASK ? topic.icon : FILE_ICONS[kind]
  }

}
