import { buildTask, taskId } from './task-parser.js'
import { formatDate, t } from './i18n.js'
import { PackageDialog } from './package-dialog.js'
import { PackageList } from './package-list.js'
import { TaskTopics } from './task-topics.js'
import { make } from './dom.js'

const CHECK_MS = 300000
const DAY_MS = 86400000
const SEEN = 'mathino:packages:'
const PERCENT = 100

const today = () => new Date().toLocaleDateString('sv')

const action = (className, icon, text, onClick) => {
  const button = make('button', 'btn btn-small ' + className)
  button.append(make('span', 'material-symbols-outlined', icon), text)
  button.addEventListener('click', onClick)
  return button
}

/**
 * Packages: tasks to work on until a day. Administrators make them in the
 * overview, their groups see them in this window with links to the tasks. What
 * is done follows from the own progress, so it is up to date by itself.
 */

export class Packages {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._data = { can_edit: false, packages: [] }
    this._outlines = new Map()
    this._counts = {}
    this._dialog = new PackageDialog(app, this)
    this.list = new PackageList(app, this)
    this._overlay = make('div', 'dialog-overlay')
    this._body = make('div', 'settings-body')
  }

  get canEdit() {
    return this._data.can_edit
  }

  bind() {
    const close = make('button', 'icon-btn')
    close.title = t('Close')
    close.append(make('span', 'material-symbols-outlined', 'close'))
    close.addEventListener('click', () => this.close())
    const title = make('div', 'dialog-header')
    title.append(make('span', '', t('Work packages')), close)
    const dialog = make('div', 'dialog packages-dialog')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', t('Work packages'))
    dialog.append(title, this._body)
    this._overlay.append(dialog)
    this._overlay.addEventListener('click', evt => {
      if (evt.target === this._overlay)
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
    document.getElementById('btn-packages').addEventListener('click', () => this.open())
  }

  /** Look for packages: now, later, and when the page is seen again. */

  watch() {
    const check = () => document.hidden ? null : this._load()
    setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return check()
  }

  async _load() {
    this._use(await this.app.api.packages().catch(() => this._data))
  }

  _use(data) {
    this._data = data
    const news = data.packages.filter(({ id, is_mine: isMine }) => isMine && !this._seen().has(id)).length
    const button = document.getElementById('btn-packages')
    button.classList.toggle('hidden', !data.can_edit && !data.packages.length)
    button.classList.toggle('has-news', !data.can_edit && news > 0)
    button.title = news && !data.can_edit ? t('There is a new package for you') : t('Tasks to work on until a day')
    this.app.overview.showPicking(data.can_edit)
    this._prepare().then(() => this.list.render())
  }

  _seen() {
    try {
      return new Set(JSON.parse(localStorage.getItem(SEEN + this.app.username)) || [])
    }
    catch {
      return new Set()
    }
  }

  // ── How far the user is ──

  /**
   * The packages with the own progress of each task.
   * @returns {Promise<object[]>} Each with `tasks`, `finished` and `isDone`.
   */

  async details() {
    this._outlines.clear()
    await this._load()
    await this._prepare()
    return this.current()
  }

  /** Load what is missing about the buckets of the packages. */

  async _prepare() {
    const slugs = [...new Set(this._data.packages.flatMap(({ tasks }) => tasks.map(({ bucket }) => bucket)))]
    await this.app.fileTree.ensure(slugs)
    await Promise.all(slugs.filter(slug => !this._outlines.has(slug)).map(async slug => {
      const outline = await this.app.progress.outlines(slug).catch(() => null)
      if (outline)
        this._outlines.set(slug, outline)
    }))
  }

  /** The same as `details`, from what is known already. */

  current() {
    return this._data.packages.map(item => {
      const tasks = item.tasks.map(({ bucket, path }) => this._task(bucket, path, (this._outlines.get(bucket) || {})[path]))
      const finished = tasks.filter(({ isDone }) => isDone).length
      return { ...item, finished, isDone: tasks.length > 0 && finished === tasks.length, tasks }
    })
  }

  _task(slug, path, outline) {
    const task = buildTask(path, outline)
    const keys = task.sections.flatMap(({ parts }) => parts.map(({ key }) => key))
    const { done } = this.app.progress.entry(slug, path)
    const count = keys.filter(key => done.includes(key)).length
    return { ...task, count, id: taskId(slug, path), isDone: count === keys.length, slug, total: keys.length }
  }

  /** Open ones first, by their last day; those without one come last. */

  static sorted(packages) {
    const last = ({ due }) => due || '9999'
    return [...packages].sort((one, other) => last(one).localeCompare(last(other)))
  }

  /** What to say about the last day. */

  static dueText({ due, isDone }) {
    if (!due)
      return t('without a last day')
    const days = Math.round((Date.parse(due) - Date.parse(today())) / DAY_MS)
    const until = t('until {date}', { date: formatDate(due) })
    if (isDone)
      return until
    if (days < 0)
      return until + ' · ' + t('time is up')
    return until + ' · ' + (days === 0 ? t('today is the last day') : days === 1 ? t('1 day left') : t('{count} days left', { count: days }))
  }

  /** Whether the own progress matters, not only that of a group. */

  isForUser(item) {
    return item.is_mine || !this.canEdit
  }

  /** Whether it needs no attention any more: finished, or for others and over. */

  isOver(item) {
    return !this.isForUser(item) ? Boolean(item.due) && item.due < today() : item.isDone
  }

  static isLate({ due, isDone }) {
    return Boolean(due) && !isDone && due < today()
  }

  static countText({ finished, tasks: { length } }) {
    return t(length === 1 ? '{done} of 1 task' : '{done} of {all} tasks', { all: length, done: finished })
  }

  static bar({ finished, isDone, tasks }) {
    const bar = make('div', 'package-bar')
    const fill = make('div', isDone ? 'done' : '')
    fill.style.width = PERCENT * finished / (tasks.length || 1) + '%'
    bar.append(fill)
    return bar
  }

  // ── The window ──

  async open() {
    this._body.replaceChildren(make('p', 'settings-hint', '…'))
    this._overlay.classList.add('visible')
    const [packages, counts] = await Promise.all([
      this.details(), this.canEdit ? this.app.api.finishedPackages().catch(() => ({})) : {},
    ])
    this._counts = counts
    localStorage.setItem(SEEN + this.app.username, JSON.stringify(packages.map(({ id }) => id)))
    this._use(this._data)
    this._render(packages)
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  _render(all) {
    const packages = all.filter(item => this.app.classes.isFor(item))
    const isOver = item => this.isOver(item)
    const open = Packages.sorted(packages.filter(item => !isOver(item)))
    const over = Packages.sorted(packages.filter(isOver)).reverse()
    const parts = []
    if (!this.canEdit && packages.length)
      parts.push(make('p', 'settings-hint', t('Your teacher only sees how many of the group have finished a package, not who. Your ratings stay with you.')))
    if (this.canEdit) {
      parts.push(
        make('p', 'settings-hint', t('Choose tasks in the overview and put them together for one or more groups. You see how many have finished a package, but not who.')),
        action('btn-secondary', 'add', t('Make a package'), () => {
          this.close()
          this.app.overview.pick.start()
        }),
      )
    }
    parts.push(...open.map(item => this._card(item)))
    if (!open.length)
      parts.push(make('p', 'wish-none', over.length ? t('Everything done. Well done!') : t('There are no packages yet.')))
    if (over.length) {
      const more = make('details', 'package-over')
      more.append(
        make('summary', '', (this.canEdit ? t('Finished or time is up') : t('Finished')) + ' (' + over.length + ')'),
        ...over.map(item => this._card(item)),
      )
      parts.push(more)
    }
    this._body.replaceChildren(...parts)
  }

  _card(item) {
    const card = make('section', 'feedback-card package-card')
    card.classList.toggle('done', item.isDone)
    const head = make('div', 'package-head')
    const due = make('span', 'settings-hint', Packages.dueText(item))
    due.classList.toggle('late', Packages.isLate(item))
    head.append(make('h3', 'feedback-title', item.title), due)
    card.append(head)
    if (item.text)
      card.append(make('p', 'package-text', item.text))
    const state = make('div', 'package-state')
    state.append(Packages.bar(item), make('span', 'settings-hint', Packages.countText(item)))
    const list = make('div', 'package-tasks')
    list.append(...item.tasks.map(task => this._row(task, this.isForUser(item))))
    if (this.isForUser(item))
      card.append(state)
    card.append(list)
    if (this.canEdit)
      card.append(...this._about(item))
    card.append(this._buttons(item))
    return card
  }

  /** A link to a task; finished ones are grey. */

  _row(task, isForUser) {
    const topic = this.app.topics.describe(task.topic, task.path)
    const row = make('button', 'package-task')
    TaskTopics.colour(row, topic)
    const isDone = isForUser && task.isDone
    row.classList.toggle('done', isDone)
    row.title = t('Open task')
    const text = make('span', 'package-task-text')
    text.append(make('strong', '', task.name), task.title ? ' ' + task.title : '')
    row.append(
      make('span', 'material-symbols-outlined task-icon', isDone ? 'check_circle' : topic.icon), text,
      make('span', 'settings-hint', !isForUser ? this.app.bucketDisplayName(task.slug) : isDone ? t('done')
        : task.count ? t('{done} of {all} parts', { all: task.total, done: task.count }) : t('still open')),
    )
    row.addEventListener('click', () => {
      this.close()
      this.app.fileTree.openIn(task.slug, task.path)
    })
    return row
  }

  /** Only for administrators: who gets it, and whether they can open all of it. */

  _about({ closed, groups, id }) {
    const lines = [make('p', 'settings-hint', t('For: {groups}', { groups: groups.join(', ') })), ...this._finishedBy(id)]
    if (closed.length) {
      const list = closed.map(({ bucket, group }) => group + ' → ' + this.app.bucketDisplayName(bucket)).join(', ')
      lines.push(make('p', 'settings-result error', t('These groups may not open a bucket, so they do not see its tasks: {list}. You can change that with the eye at the bucket.', { list })))
    }
    return lines
  }

  /** Anonymous: only a number, and none for small groups. */

  _finishedBy(id) {
    const { finished, members } = this._counts[id] || {}
    if (members === undefined)
      return []
    const line = make('p', 'package-finished')
    line.append(make('span', 'material-symbols-outlined', 'group'), finished === null
      ? t('How many finished it is shown from 5 people on, so that it stays anonymous. So far {count} have logged in.', { count: members })
      : t('{count} of {all} finished this package', { all: members, count: finished }))
    if (finished !== null)
      line.append(Packages.bar({ finished, isDone: finished === members, tasks: { length: members } }))
    line.title = t('Those who have logged in to MATHINO at least once count.')
    return [line]
  }

  _buttons(item) {
    const row = make('div', 'feedback-actions')
    if (item.tasks.length)
      row.append(action('btn-secondary', 'grid_view', t('Show in the overview'), () => {
        this.close()
        this.app.overview.showPackage(item)
      }))
    if (this.canEdit)
      row.append(
        action('btn-secondary', 'edit', t('Edit'), () => {
          this.close()
          this.edit({
            due: item.due, groups: item.groups, id: item.id, text: item.text, title: item.title,
            tasks: item.tasks.map(({ id, name, path, slug, title, topic }) => ({ id, name, path, slug, title, topic })),
          })
        }),
        action('btn-secondary', 'delete', t('Delete'), () => this._delete(item)),
      )
    return row
  }

  // ── Changing ──

  /** Open the form with a package: `{ due, groups, id, tasks, text, title }`. */

  edit(draft) {
    this._dialog.open(draft)
  }

  async save({ due, groups, id, tasks, text, title }) {
    const body = { due, groups, tasks: tasks.map(({ path, slug }) => ({ bucket: slug, path })), text, title }
    this._use(await this.app.api.savePackage(id, body))
    this.app.toast.success(id ? t('The package was changed.') : t('The groups see the package now.'))
    await this.open()
  }

  async _delete({ id, title }) {
    // eslint-disable-next-line no-alert
    if (!confirm(t('Delete the package “{title}”? The tasks and what everybody has done stay.', { title })))
      return
    try {
      this._use(await this.app.api.deletePackage(id))
    }
    catch (err) {
      this.app.toast.error(err.message)
    }
    await this.open()
  }

}
