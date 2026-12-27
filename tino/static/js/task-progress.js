import { averageRating, colourRating, ratingText } from './task-rating.js'
import { bucketPath } from './git-api.js'
import { formatDate, t } from './i18n.js'

const emptyEntry = () => ({ date: '', dates: {}, done: [], ratings: {}, tags: [], total: 0 })

/**
 * Remembers which tasks the user worked on: the finished parts per file
 * with date and rating. The server keeps a list of its own for every user.
 */

export class TaskProgress {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._data = new Map()

    /** Tags that administrators set, by bucket and path. */

    this._shared = new Map()

    /* Reads and writes run one after the other, so none works on old data. */

    this._queue = Promise.resolve()
  }

  /** Entry of a file: `{ date, dates, done, ratings, total }`. */

  entry(slug, path) {
    return { ...emptyEntry(), ...(this._data.get(slug) || {})[path] }
  }

  /** `done`, `partial` or null when no part is checked. */

  state(slug, path) {
    const { done, total } = this.entry(slug, path)
    if (!done.length)
      return null
    return done.length >= total ? 'done' : 'partial'
  }

  /** The box behind a file name in the tree with the mean rating, or null. */

  dot(slug, path) {
    const state = this.state(slug, path)
    if (!state)
      return null
    const entry = this.entry(slug, path)
    const average = averageRating(entry)
    const last = Object.values(entry.dates).sort().pop() || entry.date
    const box = document.createElement('span')
    box.className = 'task-dot ' + state + (average ? ' rated' : '')
    box.textContent = average ? ratingText(average) : '✓'
    if (average)
      colourRating(box, average)
    box.title = [
      average ? t('Own rating: {rating}', { rating: ratingText(average) }) : t('Not rated yet'),
      state === 'partial' ? t('so far {parts}', { parts: entry.done.join(', ') }) : t('all parts done'),
      last ? t('last on {date}', { date: formatDate(last) }) : '',
    ].filter(Boolean).join(' · ')
    return box
  }

  /** Load a bucket's entries. Without access or connection the old ones stay. */

  load(slug) {
    return this._enqueue(async () => {
      try {
        await this._reload(slug)
      }
      catch {
        // Everything else works without the entries.
      }
    })
  }

  /** Change one entry with a callback and save it. */

  update(slug, path, change) {
    return this._write([slug], async () => {
      const entry = { ...emptyEntry(), ...(await TaskProgress._read(slug))[path] }
      change(entry)
      this._data.set(slug, await TaskProgress._send(
        slug, 'PUT', '/entry/' + path.split('/').map(encodeURIComponent).join('/'), entry,
      ))
    })
  }

  /** Keep the entries of a renamed or moved file or folder, for all users. */

  move(source, oldPath, target, newPath) {
    const slugs = [...new Set([source, target])]
    return this._write(slugs, async () => {
      await TaskProgress._send(source, 'POST', '/move', {
        new_path: newPath, old_path: oldPath, target,
      })
      await Promise.all(slugs.map(slug => this._reload(slug)))
    })
  }

  async _reload(slug) {
    const [entries, shared] = await Promise.all([
      TaskProgress._read(slug), TaskProgress._request(bucketPath(slug) + '/tags', 'GET'),
    ])
    this._data.set(slug, entries)
    this._shared.set(slug, shared)
  }

  /** Tags of a task: those of the administrators and the own ones. */

  tags(slug, path) {
    const shared = (this._shared.get(slug) || {})[path] || []
    const { tags: own = [] } = this.entry(slug, path)
    return this.app.settings.tags
      .filter(({ id, is_admin_only: isAdminOnly }) => (isAdminOnly ? shared : own).includes(id))
  }

  /** Give a task a tag or take it off. */

  setTag(slug, path, { id, is_admin_only: isAdminOnly }, isOn) {
    const change = tags => [...tags.filter(tag => tag !== id), ...(isOn ? [id] : [])]
    if (!isAdminOnly)
      return this.update(slug, path, entry => {
        entry.tags = change(entry.tags)
      })
    return this._write([slug], async () => {
      const url = bucketPath(slug) + '/tags'
      const before = (await TaskProgress._request(url, 'GET'))[path] || []
      this._shared.set(slug, await TaskProgress._request(
        url + '/' + path.split('/').map(encodeURIComponent).join('/'), 'PUT', { tags: change(before) },
      ))
    })
  }

  /** Take a tag off several tasks. */

  clearTag(slug, { id }, paths) {
    return this._write([slug], async () => {
      await TaskProgress._request(bucketPath(slug) + '/tags/clear', 'POST', { paths, tag: id })
      await this._reload(slug)
    })
  }


  /** What the overview needs of each task: title, topic and parts, by path. */

  outlines(slug) {
    return TaskProgress._send(slug, 'GET', '/tasks')
  }

  /** Paths of the tasks with all these words, also in the text or the solution. */

  find(slug, words) {
    return TaskProgress._send(slug, 'GET', '/find?q=' + encodeURIComponent(words))
  }

  _write(slugs, job) {
    return this._enqueue(async () => {
      try {
        await job()
      }
      catch (err) {
        this.app.toast.error(t('Progress not saved: {error}', { error: err.message }))
      }
      this.app.fileTree.refreshDots()
      slugs.forEach(slug => this.app.overview.refresh(slug))
      this.app.packages.list.render()
    })
  }

  _enqueue(job) {
    const run = this._queue.then(job)
    this._queue = run.catch(() => null)
    return run
  }

  static _read(slug) {
    return TaskProgress._send(slug, 'GET', '')
  }

  static _send(slug, method, path, body) {
    return TaskProgress._request(bucketPath(slug) + '/progress' + path, method, body)
  }

  static async _request(url, method, body) {
    const res = await fetch(url, {
      body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method,
    })
    if (!res.ok)
      throw new Error('HTTP ' + res.status)
    return res.json()
  }

}
