import { CONTENT, SOLUTION, TASK, isPdfContent, kindOf, taskPathOf } from './task-kind.js'

/** Icons of the topics that MATHINO starts with, by short name. */

const ICONS = { ana: 'show_chart', geom: 'deployed_code', sto: 'casino' }
const TASK_ICON = 'assignment'
const contentIcon = path => isPdfContent(path) ? 'picture_as_pdf' : 'menu_book'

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

  /** Topics that tasks of a bucket can have, in the order of the settings. */

  forBucket(slug) {
    const classes = this.app.classes.ofBucket(slug)
    return this._list.filter(topic => !classes.length || !topic.classes.length
      || topic.classes.some(name => classes.includes(name)))
  }

  /** Name, icon and colour of a topic, for tasks without one the defaults. Content has its own icon. */

  describe(short, path = '') {
    const topic = this._list.find(item => item.short === short)
    return topic
      ? { ...topic, icon: kindOf(path) === CONTENT ? contentIcon(path) : ICONS[short.toLowerCase()] || TASK_ICON }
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
      .filter(path => [CONTENT, TASK].includes(kindOf(path)) && !this._topics.has(slug + '/' + path))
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

  /**
   * The lines of a file that tell its title, topic and parts, as one text: only
   * if they change something has to be read again.
   */

  headOf(content) {
    const starts = (this.app.settings ? this.app.settings.parts : []).map(text => text.split('{x}')[0].trim())
    return content.split('\n')
      .filter((line, index) => !index || /·|\/\/\s*(?:Aufgabentyp|Typ|Type)\s*:|#sym\.dot\.c|\*Aufgabe /iu.test(line) || starts.some(start => line.trimStart().startsWith(start)))
      .join('\n')
  }

  /** Such lines were changed in a bucket: ask for its topics again. */

  async reread(slug) {
    const outlines = await this.app.progress.outlines(slug).catch(() => null)
    if (!outlines)
      return
    Object.entries(outlines).forEach(([path, { topic }]) => this._topics.set(slug + '/' + path, topic))
    this.app.fileTree.refreshDots()
  }

  /** Short name of the topic of a file. */

  of(slug, path) {
    return this._topics.get(slug + '/' + path) || ''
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
      icon.textContent = kind === TASK ? topic.icon : contentIcon(path)
  }

}
