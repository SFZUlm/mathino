import { TaskTopics } from './task-topics.js'
import { make } from './dom.js'
import { t } from './i18n.js'

/** Stands for tasks without one of the types of the administrators. */

const NO_TOPIC = ''

/** Colours brighter than this get a dark text. */

const BRIGHT = 150
const WEIGHTS = [0.299, 0.587, 0.114]

const isBright = colour => WEIGHTS
  .map((weight, index) => weight * parseInt(colour.slice(1 + 2 * index, 3 + 2 * index), 16))
  .reduce((sum, value) => sum + value, 0) > BRIGHT

/** Small and capital letters and accents make no difference. */

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Finds tasks in the overview: by words in the name, the title or the type, and
 * by buttons for the types of tasks, which have the colours of the settings.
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
    Object.assign(this.search, { placeholder: t('Find tasks …'), type: 'search' })
    this.search.setAttribute('aria-label', t('Find tasks …'))
    this.search.addEventListener('input', () => {
      this._words = plain(this.search.value).split(/\s+/u).filter(Boolean)
      onChange()
    })
    this._words = []
  }

  get isActive() {
    return this._words.length > 0 || this._chosen.size > 0
  }

  /** Show a button for each type; tasks without one only get theirs if there are any. */

  render(tasks) {
    const all = this.app.settings ? this.app.settings.topics : []
    const list = tasks.some(task => this._shortOf(task) === NO_TOPIC)
      ? [...all, { colour: '', name: t('without type'), short: NO_TOPIC }] : all
    this._chosen = new Set(list.map(({ short }) => short).filter(short => this._chosen.has(short)))
    this.topics.hidden = !all.length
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

  /** Whether a task has one of the chosen types and all the words. */

  matches(task) {
    if (this._chosen.size && !this._chosen.has(this._shortOf(task)))
      return false
    const { name, short } = this.app.topics.describe(task.topic)
    const text = plain([task.name, task.title, name, short].join(' '))
    return this._words.every(word => text.includes(word))
  }

}
