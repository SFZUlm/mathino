import { TOGGLE_ICON } from './constants.js'
import { TaskTopics } from './task-topics.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const KEY = 'mathino:open-packages'

/** The packages that are not finished yet, below the list of the buckets. */

export class PackageList {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Packages} packages - Knows the packages and how far the user is.
   */

  constructor(app, packages) {
    this.app = app
    this._packages = packages
    this._root = document.getElementById('package-list')
    try {
      this._state = JSON.parse(localStorage.getItem(KEY)) || {}
    }
    catch {
      this._state = {}
    }
  }

  render() {
    const all = this._packages.current()
    const { constructor: kind } = this._packages
    const open = kind.sorted(all.filter(item => !this._packages.isOver(item)))
    this._root.hidden = !all.length
    const head = make('button', 'package-list-head')
    head.title = t('Show all packages')
    head.append(make('span', 'material-symbols-outlined', 'inventory_2'), t('Work packages'))
    head.addEventListener('click', () => this._packages.open())
    const list = make('ul', '')
    list.append(...open.map((item, index) => this._item(item, kind, index)))
    if (!open.length)
      list.append(make('li', 'bucket-empty', t('No open packages')))
    const { scrollTop } = this._root.querySelector('ul') || { scrollTop: 0 }
    this._root.replaceChildren(head, list)
    list.scrollTop = scrollTop
    this.highlight()
  }

  /** The most urgent package is open until the user closes it. */

  _item(item, kind, index) {
    const isOpen = this._state[item.id] ?? index === 0
    const li = make('li', 'package-item')
    li.classList.toggle('collapsed', !isOpen)
    const head = make('button', 'package-item-head')
    head.setAttribute('aria-expanded', String(isOpen))
    head.title = kind.dueText(item)
    head.innerHTML = TOGGLE_ICON
    const isForUser = this._packages.isForUser(item)
    const count = make('span', 'package-count', (isForUser ? item.finished + '/' : '') + item.tasks.length)
    count.classList.toggle('late', isForUser && kind.isLate(item))
    head.append(make('span', 'bucket-name', item.title), count)
    head.addEventListener('click', () => {
      this._state = { ...this._state, [item.id]: !isOpen }
      localStorage.setItem(KEY, JSON.stringify(this._state))
      this.render()
    })
    li.append(head)
    if (isOpen) {
      const due = make('p', 'package-item-due', kind.dueText(item))
      due.classList.toggle('late', kind.isLate(item))
      li.append(due, ...item.tasks.map(task => this._task(task, isForUser)))
    }
    return li
  }

  _task(task, isForUser) {
    const isDone = isForUser && task.isDone
    const topic = this.app.topics.describe(task.topic)
    const row = make('button', 'package-link')
    TaskTopics.colour(row, topic)
    row.dataset.id = task.id
    row.classList.toggle('done', isDone)
    row.title = [task.title, isDone ? t('done') : t('{done} of {all} parts', { all: task.total, done: task.count })]
      .filter(Boolean).join(' · ')
    row.append(
      make('span', 'material-symbols-outlined', isDone ? 'check_circle' : topic.icon),
      make('span', 'package-task-text', task.name),
    )
    row.addEventListener('click', () => this.app.fileTree.openIn(task.slug, task.path))
    return row
  }

  /** Mark the task that is open now. */

  highlight() {
    const id = this.app.bucket + '/' + this.app.currentFile
    this._root.querySelectorAll('.package-link')
      .forEach(row => row.classList.toggle('active', row.dataset.id === id))
  }

}
