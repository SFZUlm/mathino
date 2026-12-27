import { formatDate, t } from './i18n.js'
import { WishDialog } from './wish-dialog.js'
import { baseOf } from './task-kind.js'
import { make } from './dom.js'

const CHECK_MS = 60000
const NONE = { can_receive: false, received: [], sent: [] }

const action = (className, icon, text, onClick) => {
  const button = make('button', 'btn btn-small ' + className)
  button.append(make('span', 'material-symbols-outlined', icon), text)
  button.addEventListener('click', onClick)
  return button
}

/**
 * Wishes: somebody would like to look at a task more closely and tells a
 * teacher, with the name. A tab of the settings lists them, a dot at the button
 * of the settings tells about new ones.
 */

export class Wishes {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._data = NONE
    this._dialog = new WishDialog(app, this)
    this._names = new Map()

    /** Ids of the wishes that were new when the tab was opened. */

    this._fresh = new Set()
  }

  get hasNews() {
    return this._data.received.some(wish => wish.is_new)
  }

  /** Whether the user is somebody who gets wishes. */

  get canReceive() {
    return this._data.can_receive
  }

  /** The user's own wish about a task, if there is one. */

  sentFor(slug, path) {
    return this._data.sent.find(({ bucket, task }) => bucket === slug && task === path)
  }

  /** Look for wishes: now, later, and when the page is seen again. */

  watch() {
    const check = () => document.hidden ? null : this._load()
    setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return check()
  }

  /** Without an answer everything stays as it is. */

  async _load() {
    const data = await this.app.api.wishes().catch(() => this._data)
    if (JSON.stringify(data) !== JSON.stringify(this._data))
      this._use(data)
  }

  _use(data) {
    this._data = data
    const button = document.getElementById('btn-settings')
    button.classList.toggle('has-news', this.hasNews)
    button.title = this.hasNews ? t('Somebody would like to look at a task more closely') : t('Settings')
    this.app.fileTree.refreshDots()
    this.app.preview.markWishes()
    this.app.settingsDialog.showWishes()
  }

  /** A hand behind a task in the file list, or null. */

  badge(slug, path) {
    const received = this._data.received.filter(({ bucket, task }) => bucket === slug && task === path)
    if (!received.length && !this.sentFor(slug, path))
      return null
    const badge = make('span', 'wish-badge')
    badge.append(make('span', 'material-symbols-outlined', 'front_hand'))
    if (received.length) {
      badge.append(String(received.length))
      badge.title = t('Wished by {names}', { names: received.map(({ name }) => name).join(', ') })
    }
    else {
      badge.classList.add('own')
      badge.title = t('You would like to look at this task more closely')
    }
    return badge
  }

  // ── Doing something ──

  /** People who can get a wish about a bucket; they are asked for only once. */

  recipients(slug) {
    if (!this._names.has(slug))
      this._names.set(slug, this.app.api.wishRecipients(slug).catch(err => {
        this._names.delete(slug)
        throw err
      }))
    return this._names.get(slug)
  }

  openDialog(slug, path) {
    this._dialog.open(slug, path)
  }

  async send(wish) {
    this._use(await this.app.api.sendWish(wish))
  }

  async remove(id) {
    this._use(await this.app.api.deleteWish(id))
  }

  // ── Tab of the settings ──

  /** @returns {HTMLElement[]} Contents of the tab. */

  render() {
    const { received, sent } = this._data
    const parts = []
    if (this.canReceive)
      parts.push(
        make('p', 'settings-hint', t('These people would like to look at a task more closely. “Settled” deletes the wish for both of you.')),
        ...received.length ? this._byTask(received) : [make('p', 'wish-none', t('No wishes at the moment.'))],
      )
    if (!this.canReceive || sent.length)
      parts.push(
        make('h3', 'form-label', t('My wishes')),
        make('p', 'settings-hint', t('Would you like to look at a task more closely? Open it and press “Wish” above the page.')),
        ...sent.map(wish => this._card(wish, [this._sentRow(wish)])),
      )
    return parts
  }

  /** Called while the tab is shown: what is new was seen then. */

  async see() {
    if (!this.hasNews)
      return
    this._fresh = new Set(this._data.received.filter(wish => wish.is_new).map(({ id }) => id))
    this._use(await this.app.api.seeWishes().catch(() => this._data))
  }

  _byTask(wishes) {
    const tasks = new Map()
    for (const wish of wishes) {
      const key = wish.bucket + '/' + wish.task
      tasks.set(key, [...tasks.get(key) || [], wish])
    }
    return [...tasks.values()]
      .sort((one, other) => other.length - one.length || baseOf(one[0].task).localeCompare(baseOf(other[0].task)))
      .map(group => this._card(group[0], group.map(wish => this._receivedRow(wish))))
  }

  _card({ bucket, task }, rows) {
    const card = make('section', 'feedback-card wish-card')
    const title = make('button', 'wish-task', baseOf(task))
    title.title = t('Open this task')
    title.addEventListener('click', () => {
      this.app.settingsDialog.close()
      this.app.fileTree.openIn(bucket, task)
    })
    const head = make('div', 'wish-head')
    head.append(title, make('span', 'settings-hint', this.app.bucketDisplayName(bucket)))
    card.append(head, ...rows)
    return card
  }

  _receivedRow({ created, groups, id, is_new: isNew, name, text }) {
    const row = Wishes._row([name, ...groups].join(' · '), created, text)
    row.classList.toggle('new', isNew || this._fresh.has(id))
    row.append(action('btn-secondary', 'check', t('Settled'), () => this._try(id)))
    return row
  }

  _sentRow({ created, id, name, text }) {
    const row = Wishes._row(t('to {name}', { name }), created, text)
    row.append(action('btn-secondary', 'undo', t('Take back'), () => this._try(id)))
    return row
  }

  static _row(who, created, text) {
    const row = make('div', 'wish-row')
    const about = make('div', 'wish-about')
    const line = make('p', '')
    line.append(make('strong', '', who), ' ', make('span', 'settings-hint', formatDate(created)))
    about.append(line)
    if (text)
      about.append(make('p', 'wish-text', text))
    row.append(about)
    return row
  }

  async _try(id) {
    try {
      await this.remove(id)
    }
    catch (err) {
      this.app.toast.error(err.message)
      await this._load()
    }
  }

}
