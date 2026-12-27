import { RATINGS, colourRating } from './task-rating.js'
import { OverviewFilter, isWorked, partDate } from './overview-filter.js'
import { downloadCsv, progressCsv } from './overview-export.js'
import { OverviewReset } from './overview-reset.js'
import { parseTask, taskPathOf, taskPaths } from './task-parser.js'
import { TOPICS } from './task-topics.js'

/** Characters of a German date without the year. */

const SHORT_DATE_LEN = 6
const OTHER_TOPIC = { cls: 'sonstiges', icon: 'description' }

const make = (tag, className, text) => {
  const el = document.createElement(tag)
  el.className = className
  if (text)
    el.textContent = text
  return el
}

/** `2027-01-12` as `12.01.2027`. */

const germanDate = iso => iso.split('-').reverse().join('.')

/** `2027-01-12` as `12.01.`, the tooltip has the year. */

const shortDate = iso => germanDate(iso).slice(0, SHORT_DATE_LEN)

/** Today's date in the local time zone as YYYY-MM-DD. */

const today = () => new Date().toLocaleDateString('sv')

/**
 * Shows the tasks of a bucket as cards in a window of its own. Every
 * card has a date and a checkbox for each part of the task.
 */

export class BucketOverview {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._slug = null
    this._active = {}
    this._tasks = []
    this._cards = new Map()
    this._workspace = document.querySelector('.workspace')
    this._grid = document.getElementById('overview-grid')
    this._title = document.getElementById('overview-title')
    this._count = document.getElementById('overview-count')
    this._button = document.getElementById('btn-overview')
    this._filter = new OverviewFilter(() => {
      this._active = {}
      this._sync()
    })
    this._reset = new OverviewReset()
    this._showAll = make('button', 'btn btn-secondary btn-small', 'Alle Aufgaben zeigen')
    this._focusBar = make('div', 'overview-filter')
    this._focusBar.append(this._showAll)
    this._none = make('p', 'preview-empty', 'Keine Aufgabenteile für diese Auswahl.')
  }

  get isOpen() {
    return this._slug !== null
  }

  bind() {
    this._filter.bind()
    this._filter.bar.append(this._legend())
    this._filter.bar.after(this._focusBar)
    this._showAll.addEventListener('click', () => this.app.viewPanes.hideBeside())
    document.getElementById('btn-overview-export')
      .addEventListener('click', () => this._export())
    this._button.addEventListener('click', () => {
      if (this.isOpen)
        this.leave()
      else
        this.open(this.app.bucket)
    })
    document.getElementById('btn-overview-close')
      .addEventListener('click', () => this.leave())
  }

  /** Show the tasks of a bucket. */

  async open(slug) {
    this.app.gallery.close()
    if (!this.isOpen)
      this.app.viewPanes.enterOverview()
    this._slug = slug
    this._active = {}
    this._title.textContent = 'Overview – ' + this.app.bucketDisplayName(slug)
    this._count.textContent = ''
    this._grid.replaceChildren()
    this._renderMode()
    await this._load()
  }

  /** Hide the overview because something else is shown. */

  close() {
    if (!this.isOpen)
      return
    this._slug = null
    this.app.viewPanes.leaveOverview()
    this._renderMode()
  }

  _renderMode() {
    this._workspace.classList.toggle('overview-open', this.isOpen)
    this._button.classList.toggle('active', this.isOpen)
    this._button.setAttribute('aria-pressed', String(this.isOpen))
    this.app.viewPanes.apply(this.app.canSeeSource())
  }

  /** Go back to the windows that were visible before. */

  leave() {
    this.close()
    this.app.preview.focusActive()
  }

  /** The task in the preview changed: show only its card, or all without one. */

  focusTask() {
    if (this.isOpen && this._focusPath() !== this._focused)
      this._sync()
  }

  /** Path of the task (also of a solution) in the preview beside, or null. */

  _focusPath() {
    const file = this.app.viewPanes.isShown(this.app.viewPanes.active)
      ? this.app.preview.activeFile : null
    const path = file && file.slug === this._slug ? taskPathOf(file.path) : null
    return this._cards.has(path) ? path : null
  }

  /** Files or entries of a bucket may have changed. */

  refresh(slug) {
    if (slug !== this._slug)
      return
    if (JSON.stringify(taskPaths(this.app.fileTree.orderedFiles(slug))) === this._signature)
      this._sync()
    else
      this._load()
  }

  async _load() {
    const slug = this._slug
    const paths = taskPaths(this.app.fileTree.orderedFiles(slug))
    const signature = JSON.stringify(paths)
    this._signature = signature
    const tasks = await this._loadTasks(slug, paths)
    if (slug !== this._slug || signature !== this._signature)
      return
    this._tasks = tasks
    this._cards = new Map(tasks.map(task => [task.path, this._card(task)]))
    this._grid.replaceChildren(...this._cards.values())
    if (!tasks.length)
      this._grid.append(make('p', 'preview-empty', 'In diesem Bucket gibt es noch keine Aufgaben.'))
    this._grid.append(this._none)
    this._sync()
  }

  /** Without connection the cards only open the tasks. */

  async _loadTasks(slug, paths) {
    try {
      const outlines = await this.app.progress.outlines(slug)
      return paths.map(path => parseTask(path, outlines[path] || ''))
    }
    catch {
      return paths.map(path => ({ ...parseTask(path, ''), sections: [] }))
    }
  }

  _card(task) {
    const topic = TOPICS[task.topic] || OTHER_TOPIC
    const card = make('article', 'task-card topic-' + topic.cls)
    card.append(this._head(task, topic))
    if (task.sections.length) {
      const parts = make('div', 'task-parts')
      task.sections.forEach(section => parts.append(this._section(task, section)))
      card.append(parts, this._dateRow(task), this._resetButton(task))
    }
    return card
  }

  _head(task, topic) {
    const head = make('button', 'task-open')
    head.title = 'Aufgabe öffnen'
    const text = make('span', 'task-text')
    text.append(make('span', 'task-name', task.name))
    if (task.title)
      text.append(make('span', 'task-title', task.title))
    const icon = make('span', 'material-symbols-outlined task-icon', topic.icon)
    icon.title = task.topic
    head.append(icon, text)
    head.addEventListener('click', () => this.app.editor.openFile(task.path))
    return head
  }

  _resetButton(task) {
    const button = make('button', 'icon-btn task-reset')
    button.title = 'Zurücksetzen'
    button.setAttribute('aria-label', task.name + ' zurücksetzen')
    button.append(make('span', 'material-symbols-outlined', 'restart_alt'))
    button.addEventListener('click', () => {
      this._reset.open(task.name, what => this._forget(task, what === 'all'))
    })
    return button
  }

  /** Delete the own dates of a task or all that is known about it. */

  _forget(task, isAll) {
    this._active = {}
    return this.app.progress.update(this._slug, task.path, entry => {
      Object.assign(entry, { date: '', dates: {} }, isAll ? { done: [], ratings: {} } : {})
    })
  }

  _section(task, section) {
    const row = make('div', 'task-section')
    if (section.name)
      row.append(make('span', 'task-section-name', section.name))
    section.parts.forEach(part => {
      const button = make('button', 'task-part')
      button.dataset.part = part.key
      button.addEventListener('click', () => this._rateNext(task, part.key))
      button.append(
        make('span', 'task-part-name', part.label), BucketOverview._light(),
        make('span', 'task-part-date'),
      )
      row.append(button)
    })
    return row
  }

  /** A small traffic light with one lamp per rating. */

  static _light(lit) {
    const light = make('span', 'task-light')
    light.append(...RATINGS.map(({ value }) => {
      const lamp = make('span', 'task-lamp')
      lamp.dataset.rate = value
      lamp.classList.toggle('lit', value === lit)
      colourRating(lamp, value)
      return lamp
    }))
    return light
  }

  /** What the lamps mean. A click shows only the parts with that rating. */

  _legend() {
    const legend = make('div', 'rating-legend')
    RATINGS.forEach(({ label, value }) => {
      const button = make('button', 'rating-filter')
      button.dataset.rating = value
      button.title = 'Nur Teile mit „' + label + '“ zeigen'
      button.setAttribute('aria-pressed', 'false')
      button.append(BucketOverview._light(value), label)
      button.addEventListener('click', () => this._filter.toggleRating(value))
      legend.append(button)
    })
    return legend
  }

  _dateRow(task) {
    const row = make('div', 'task-date')
    const input = make('input', 'form-input')
    input.type = 'date'
    input.min = '2000-01-01'
    input.max = '2099-12-31'
    input.title = 'Bearbeitet am'
    input.setAttribute('aria-label', 'Bearbeitet am')

    /* While a date is being typed the year may still be 0002: don't save that. */

    input.addEventListener('change', () => {
      if (input.checkValidity())
        this._setDate(task, input.value)
    })
    const hint = make('span', 'task-date-hint')
    const button = make('button', 'btn btn-secondary btn-small', 'Heute')
    button.addEventListener('click', () => this._setDate(task, today()))
    row.append(hint, input, button)
    return row
  }

  /** Download the parts that pass the filter as a list. */

  _export() {
    const text = progressCsv(
      this.app.bucketDisplayName(this._slug), this._tasks,
      task => this.app.progress.entry(this._slug, task.path), this._filter,
    )
    const kind = this._filter.mode === 'open' ? 'offen-' : 'bearbeitet-'
    downloadCsv(kind + this._slug + '.csv', text)
  }

  static _keys(task) {
    return task.sections.flatMap(section => section.parts.map(part => part.key))
  }

  /**
   * What the user just does with a task:
   * - `clearing`: the date was emptied, a click on a finished part reopens it
   * - `open`: parts just checked, the next chosen date is for them
   * - `dated`: whether they already got it, then the next check starts anew
   * - `last`: part clicked last, it stays visible whatever the filter says
   * - `next`: date chosen before checking anything, for the next parts
   * - `removed`: dates of unchecked parts, in case that was a mistake
   *
   * Working on another task or on another day ends it.
   */

  _session(path) {
    const day = today()
    if (this._active.path !== path || this._active.day !== day)
      this._active = {
        clearing: false, dated: false, day, last: '', next: '', open: new Set(), path, removed: new Map(),
      }
    return this._active
  }

  /** Every finished part keeps its own date when the date of the task changes. */

  static _keepDates(entry) {
    entry.done.forEach(key => {
      entry.dates[key] = partDate(entry, key)
    })
  }

  /** The date is for the parts just checked, else for those checked next. */

  _setDate(task, date) {
    const session = this._session(task.path)
    return this.app.progress.update(this._slug, task.path, entry => {
      BucketOverview._keepDates(entry)
      session.clearing = !date && entry.done.length > 0
      if (date && session.open.size) {
        session.open.forEach(key => {
          entry.dates[key] = date
        })
        session.dated = true
      }
      else
        session.next = date
      entry.date = date
      entry.total = BucketOverview._keys(task).length
    })
  }

  /**
   * Switch a part to its next rating: open, 1, 2, 3 and open again. Another
   * rating keeps the date until a new one is chosen. With the date emptied a
   * finished part is open again at once, and its old date is forgotten.
   */

  _rateNext(task, key) {
    const session = this._session(task.path)
    return this.app.progress.update(this._slug, task.path, entry => {
      BucketOverview._keepDates(entry)
      const isDone = entry.done.includes(key)
      session.last = session.clearing && isDone ? '' : key
      const rating = isDone ? (entry.ratings[key] || 0) + 1 : 1
      if (isDone && session.clearing) {
        BucketOverview._takeBack(session, entry, key)
        session.removed.delete(key)
        entry.date = ''
      }
      else if (rating > RATINGS.length)
        BucketOverview._takeBack(session, entry, key)
      else {
        session.clearing = false
        if (isDone)
          BucketOverview._rerate(session, key)
        if (!isDone || !entry.dates[key])
          entry.dates[key] = BucketOverview._newDate(session, key)
        entry.ratings[key] = rating
        entry.date = entry.dates[key]
      }
      const keys = BucketOverview._keys(task)
      entry.done = keys.filter(item => item in entry.ratings || (item !== key && entry.done.includes(item)))
      entry.total = keys.length
    })
  }

  /** A part done earlier can get a new date, but never together with others. */

  static _rerate(session, key) {
    if (session.open.size && !session.dated)
      return
    if (!session.open.has(key))
      session.open = new Set([key])
    session.dated = true
  }

  /** The date is remembered, in case that was a mistake. */

  static _takeBack(session, entry, key) {
    session.removed.set(key, entry.dates[key])
    session.open.delete(key)
    delete entry.dates[key]
    delete entry.ratings[key]
    entry.date = session.next || Object.values(entry.dates).sort().pop() || ''
  }

  /** The date before taking it back, else the one chosen before, else today. */

  static _newDate(session, key) {
    if (session.removed.has(key)) {
      BucketOverview._rerate(session, key)
      return session.removed.get(key)
    }
    if (session.next)
      return session.next
    if (session.dated) {
      session.open.clear()
      session.dated = false
    }
    session.open.add(key)
    return session.day
  }

  _isClearing(path) {
    return this._active.path === path && this._active.clearing
  }

  /** Parts of a task that get the next chosen date. */

  _openParts(path) {
    return this._active.path === path ? this._active.open : new Set()
  }

  /** Put the saved entries into the cards without rebuilding them. */

  _sync() {
    const focused = this._focusPath()
    this._focused = focused
    const all = this._filter.mode === 'all'
    const count = { parts: 0, tasks: 0, undated: 0, worked: 0 }
    this._tasks.forEach(task => {
      const card = this._cards.get(task.path)
      const entry = this.app.progress.entry(this._slug, task.path)
      const state = this.app.progress.state(this._slug, task.path)
      const shown = this._syncParts(task.path, entry, count)
      card.hidden = focused ? task.path !== focused : !shown && !all
      const head = card.querySelector('.task-open')
      const dot = this.app.progress.dot(this._slug, task.path)
      head.querySelectorAll('.task-dot').forEach(el => el.remove())
      if (dot)
        head.append(dot)
      const reset = card.querySelector('.task-reset')
      if (reset)
        reset.hidden = !state && !entry.date
      const isClearing = this._isClearing(task.path) && entry.done.length > 0
      const input = card.querySelector('.task-date input')
      if (input) {
        if (input !== document.activeElement || input.checkValidity())
          input.value = isClearing ? '' : entry.date || Object.values(entry.dates).sort().pop() || ''
        const open = this._openParts(task.path)
        const hint = input.previousElementSibling
        hint.textContent = isClearing ? 'Teil anklicken zum Löschen' : open.size ? 'Datum für ' + entry.done.filter(key => open.has(key)).join(', ') : ''
        hint.hidden = !open.size && !isClearing
        input.nextElementSibling.classList.toggle('hidden', entry.date === today())
      }
      if (state)
        count.worked += 1
      if (shown)
        count.tasks += 1
    })
    this._filter.bar.hidden = Boolean(focused) || !this._tasks.some(task => task.sections.length)
    this._focusBar.hidden = !focused
    this._none.hidden = all || Boolean(focused) || count.tasks > 0
    this._count.textContent = all || focused
      ? count.worked + ' von ' + this._tasks.length + ' bearbeitet' : this._filterText(count)
  }

  /** Update the parts of a card and return how many pass the filter. */

  _syncParts(path, entry, count) {
    const card = this._cards.get(path)
    const open = this._openParts(path)
    let shown = 0
    card.querySelectorAll('[data-part]').forEach(label => {
      const key = label.dataset.part
      const worked = isWorked(entry, key)
      const date = worked ? partDate(entry, key) : ''
      label.classList.toggle('done', worked)
      const rating = worked ? entry.ratings[key] : 0
      label.querySelectorAll('.task-lamp').forEach(lamp => {
        lamp.classList.toggle('lit', Number(lamp.dataset.rate) === rating)
      })

      /* Parts just clicked stay, to choose their date or the next rating. */

      const isLast = this._active.path === path && this._active.last === key
      label.hidden = path !== this._focused && !isLast && !open.has(key) && !this._filter.matches(entry, key)
      label.classList.toggle('open', open.has(key))
      label.title = [
        rating ? RATINGS[rating - 1].label : worked ? 'noch nicht eingeschätzt' : 'noch offen',
        date ? 'bearbeitet am ' + germanDate(date) : '',
      ].filter(Boolean).join(' · ')
      label.setAttribute('aria-label', key + ': ' + label.title)
      label.querySelector('.task-part-date').textContent =
        date ? shortDate(date) : ''
      if (!label.hidden)
        shown += 1
      if (worked && !date)
        count.undated += 1
    })
    card.querySelectorAll('.task-section').forEach(section => {
      section.hidden = !section.querySelector('.task-part:not([hidden])')
    })
    count.parts += shown
    return shown
  }

  _filterText({ parts, tasks, undated }) {
    const text = tasks + (tasks === 1 ? ' Aufgabe, ' : ' Aufgaben, ')
      + parts + (parts === 1 ? ' Teil' : ' Teile')
    return this._filter.hasPeriod && undated
      ? text + ' (' + undated + ' ohne Datum nicht dabei)' : text
  }

}
