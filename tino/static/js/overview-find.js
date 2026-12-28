import { TaskTopics } from './task-topics.js'
import { taskId } from './task-parser.js'
import { isBright } from './colours.js'
import { make } from './dom.js'
import { t } from './i18n.js'

/** Stands for tasks without one of the types of the administrators. */

const NO_TOPIC = ''

/** Wait so long after the last key before the server is asked. */

const DELAY_MS = 250

/** Small and capital letters and accents make no difference. */

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Finds tasks in the overview: by words in the name, the title, the type, the
 * text or the solution, and by buttons for the types of tasks, which have the colours of the settings.
 */

export class OverviewFind {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Function} onChange - Called after every change of the filter.
   */

  constructor(app, onChange) {
    this.app = app
    this._onChange = onChange
    this._chosen = new Set()
    this.topics = make('div', 'topic-filter')
    this.search = make('input', 'form-input overview-search')
    Object.assign(this.search, { placeholder: t('Search tasks'), title: t('Searches the tasks and their solutions'), maxLength: 100, type: 'search' })
    this.search.setAttribute('aria-label', t('Search tasks'))
    this.search.addEventListener('input', () => {
      this._words = plain(this.search.value).split(/\s+/u).filter(Boolean)
      this._ask()
      onChange()
    })
    this._words = []

    /** Ids of the tasks that the server found by their text. */

    this._found = new Set()
  }

  get isActive() {
    return this._words.length > 0 || this._chosen.size > 0
  }

  /** Show a button for each type that these tasks have, unless none has one. */

  render(tasks) {
    this._slugs = [...new Set(tasks.map(({ slug }) => slug))]
    this._ask()
    const used = new Set(tasks.map(task => this._shortOf(task)))
    const all = this.app.settings ? this.app.settings.topics : []
    const found = [...all, { colour: '', name: t('without type'), short: NO_TOPIC }]
      .filter(({ short }) => used.has(short))
    const list = found.some(({ short }) => short !== NO_TOPIC) ? found : []
    this._chosen = new Set(list.map(({ short }) => short).filter(short => this._chosen.has(short)))
    this.topics.hidden = !list.length
    this.topics.replaceChildren(...list.map(topic => this._button(topic)))
  }

  _button({ colour, name, short }) {
    const button = make('button', 'topic-button')
    TaskTopics.colour(button, { colour })
    button.classList.toggle('bright', Boolean(colour) && isBright(colour))
    button.append(make('span', 'material-symbols-outlined', this.app.topics.describe(short).icon), short || name)
    button.title = t('Only tasks of the type “{type}”', { type: name })
    button.setAttribute('aria-label', button.title)
    const sync = () => {
      button.classList.toggle('active', this._chosen.has(short))
      button.setAttribute('aria-pressed', String(this._chosen.has(short)))
    }
    button.addEventListener('click', () => {
      if (!this._chosen.delete(short))
        this._chosen.add(short)
      sync()
      this._onChange()
    })
    sync()
    return button
  }

  _shortOf({ topic }) {
    return this.app.topics.describe(topic).short
  }

  /**
   * Let the server look into the texts. Until it answers, what was found before
   * stays, so the cards do not flicker.
   */

  _ask() {
    clearTimeout(this._timer)
    const words = this._words.join(' ')
    if (!words) {
      this._found = new Set()
      return
    }
    this._timer = setTimeout(async () => {
      const slugs = this._slugs
      const found = await Promise.all(slugs.map(async slug => {
        const paths = await this.app.progress.find(slug, words).catch(() => [])
        return paths.map(path => taskId(slug, path))
      }))
      if (slugs !== this._slugs || words !== this._words.join(' '))
        return
      this._found = new Set(found.flat())
      this._onChange()
    }, DELAY_MS)
  }

  /** Whether a task has one of the chosen types and all the words. */

  matches(task) {
    if (this._chosen.size && !this._chosen.has(this._shortOf(task)))
      return false
    if (this._found.has(task.id))
      return true
    const { name, short } = this.app.topics.describe(task.topic)
    const text = plain([task.name, task.title, name, short].join(' '))
    return this._words.every(word => text.includes(word))
  }

}
