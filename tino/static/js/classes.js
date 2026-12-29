import { isBright } from './colours.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const KEY = 'mathino:class'
const FILES = 'mathino:class-files'

const readFiles = () => {
  try {
    return JSON.parse(localStorage.getItem(FILES)) || {}
  }
  catch {
    return {}
  }
}

/**
 * The classes of a teacher, or those a student is in if there are several, in a
 * rail beside the list of buckets. With one of
 * them chosen MATHINO gets its colour, only its buckets and packages are shown,
 * and new ones are meant for it. A class is a group; this changes nothing about
 * who may see what.
 */

export class Classes {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._root = document.getElementById('class-rail')
    this._title = document.getElementById('class-title')
    this._list = []
    this._name = localStorage.getItem(KEY) || ''
  }

  get _current() {
    return this._list.find(({ name }) => name === this._name) || null
  }

  /** The chosen class as a list of groups, empty for all classes. */

  get names() {
    return this._current ? [this._name] : []
  }

  /** All classes: `{ name, short, colour, buckets }`; for students their own, none if there is only one. */

  get all() {
    return this._list
  }

  /** Names of the classes that may open a bucket. */

  ofBucket(slug) {
    return this._list.filter(({ buckets }) => buckets.includes(slug)).map(({ name }) => name)
  }

  /** Whether a bucket belongs to what is chosen. */

  has(slug) {
    return !this._current || this._current.buckets.includes(slug)
  }

  /** Whether a package is for the chosen class. One for none of the classes of a student is in each. */

  isFor({ classes, groups }) {
    if (classes)
      return !this._current || !classes.length || classes.includes(this._name)
    return !this._current || (groups || []).some(group => this._current.groups.includes(group))
  }

  async load() {
    this._list = await this.app.api.classes().catch(() => this._list)
    this._render()
  }

  _render() {
    this._root.hidden = !this._list.length
    this._root.replaceChildren(
      this._button({ name: '', short: t('All') }), ...this._list.map(item => this._button(item)),
    )
    this._title.hidden = !this._current
    this._title.textContent = this._current ? this._name : ''
    this._colour()
    this.app.fileTree.refreshDots()
    this.app.packages.list.render()
  }

  /** The colour of the class replaces the usual blue everywhere. */

  _colour() {
    const { dataset, style } = document.documentElement
    if (this._current) {
      dataset.class = this._name
      style.setProperty('--class', this._current.colour)
    }
    else {
      delete dataset.class
      style.removeProperty('--class')
    }
  }

  _button({ colour, name, short }) {
    const isActive = name === (this._current ? this._name : '')
    const button = make('button', 'class-button', short)
    button.classList.toggle('active', isActive)
    button.setAttribute('aria-pressed', String(isActive))
    if (colour) {
      button.style.setProperty('--own', colour)
      button.style.setProperty('--on-own', isBright(colour) ? '#14161a' : '#fff')
    }
    button.title = name || t('Show the buckets and packages of all classes')
    button.setAttribute('aria-label', name || t('All classes'))
    button.addEventListener('click', () => this._choose(name))
    return button
  }

  _use(name) {
    this._name = name
    localStorage.setItem(KEY, name)
    this._render()
  }

  /** Something of another bucket is opened, so that one has to be visible. */

  reveal(slug) {
    if (!this.has(slug))
      this._use('')
  }

  /**
   * Go to a class. Its files come back into the windows; without any the
   * overview shows its tasks.
   */

  async _choose(name) {
    if (name === (this._current ? this._name : ''))
      return
    const { fileTree, overview, preview } = this.app
    this.app.editor.flushPendingSave()
    const saved = { ...readFiles(), [this._current ? this._name : '']: preview.files }
    localStorage.setItem(FILES, JSON.stringify(saved))
    this._use(name)
    const { slugs } = fileTree
    if (!name || !slugs.length) {
      if (overview.isOpen && slugs.length)
        await overview.showBuckets([this.app.bucket])
      return
    }
    await fileTree.ensure(slugs)
    preview.useFiles((saved[name] || preview.files)
      .map(file => file && this.has(file.slug) && fileTree.filesOf(file.slug).has(file.path) ? file : null))
    const file = preview.activeFile
    if (file && !overview.isOpen)
      await fileTree.openIn(file.slug, file.path)
    else
      await overview.showBuckets(slugs)
  }

}
