import { averageRating, colourRating, ratingText } from './task-rating.js'
import { bucketPath } from './git-api.js'

const emptyEntry = () => ({ date: '', dates: {}, done: [], ratings: {}, total: 0 })

/** `2027-01-12` as `12.01.2027`. */

const germanDate = iso => iso.split('-').reverse().join('.')

/**
 * Remembers which tasks the user worked on: the finished parts per file
 * with date and rating. The server keeps a list of its own for every user.
 */

export class TaskProgress {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._data = new Map()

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
      average ? 'Eigene Einschätzung: ' + ratingText(average) : 'Noch nicht eingeschätzt',
      state === 'partial' ? 'bisher ' + entry.done.join(', ') : 'alle Teile bearbeitet',
      last ? 'zuletzt am ' + germanDate(last) : '',
    ].filter(Boolean).join(' · ')
    return box
  }

  /** Load a bucket's entries. Without access or connection the old ones stay. */

  load(slug) {
    return this._enqueue(async () => {
      try {
        this._data.set(slug, await TaskProgress._read(slug))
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
      await Promise.all(slugs.map(async slug => {
        this._data.set(slug, await TaskProgress._read(slug))
      }))
    })
  }

  /** What the overview needs of each task: title, topic and parts, by path. */

  outlines(slug) {
    return TaskProgress._send(slug, 'GET', '/tasks')
  }

  _write(slugs, job) {
    return this._enqueue(async () => {
      try {
        await job()
      }
      catch (err) {
        this.app.toast.error('Bearbeitungsstand nicht gespeichert: ' + err.message)
      }
      this.app.fileTree.refreshDots()
      slugs.forEach(slug => this.app.overview.refresh(slug))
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

  static async _send(slug, method, path, body) {
    const res = await fetch(bucketPath(slug) + '/progress' + path, {
      body: body && JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      method,
    })
    if (!res.ok)
      throw new Error('HTTP ' + res.status)
    return res.json()
  }

}
