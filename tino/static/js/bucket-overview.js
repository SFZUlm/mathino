import { RATINGS, colourRating, isLit, nextRating, ratingLabel } from './task-rating.js'
import { OverviewFilter, isWorked, partDate } from './overview-filter.js'
import { downloadCsv, progressCsv } from './overview-export.js'
import { OverviewFind } from './overview-find.js'
import { OverviewPick } from './overview-pick.js'
import { OverviewReset } from './overview-reset.js'
import { OverviewTags } from './overview-tags.js'
import { TaskTopics } from './task-topics.js'
import { buildTask, documentPaths, partName, taskId, taskPaths, workPaths } from './task-parser.js'
import { taskPathOf } from './task-kind.js'
import { formatDate, formatDay, t } from './i18n.js'
import { make } from './dom.js'

/** Up to so many chosen buckets are named in the title. */

const MAX_NAMES = 3

/** Today's date in the local time zone as YYYY-MM-DD. */

const today = () => new Date().toLocaleDateString('sv')

/**
 * Shows the tasks of a bucket as cards in a window of its own. Every
 * card has a date and a checkbox for each part of the task. Other
 * buckets can be added, then the search and all filters are about all of those.
 */

export class BucketOverview {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._slug = null

    /** Slugs of the chosen buckets, or null for the current one. */

    this._chosen = null

    /** Shown package: its title and the ids of its tasks, or null. */

    this._package = null
    this._active = {}
    this._tasks = []

    /** Loaded buckets: `{ signature, tasks }` by slug. */

    this._groups = new Map()
    this._headings = new Map()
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
    this._find = new OverviewFind(app, () => {
      this._active = {}
      this._sync()
    })
    this._reset = new OverviewReset()
    this._tags = new OverviewTags(
      app, () => {
        this._active = {}
        this._sync()
      },
      () => this._tasks.filter(({ id }) => !this._cards.get(id).hidden),
    )
    this.pick = new OverviewPick(app, () => this._sync(), () => this._tasks.filter(({ id }) => !this._cards.get(id).hidden))
    this._packageBar = make('div', 'pick-bar')
    this._showAll = make('button', 'btn btn-secondary btn-small', t('Show all tasks'))
    this._focusBar = make('div', 'overview-filter')
    this._focusBar.append(this._showAll, this.pick.buttons[1])
    this._none = make('p', 'preview-empty', t('No tasks for this selection.'))
  }

  get isOpen() {
    return this._slug !== null
  }

  bind() {
    this._filter.bind()
    document.getElementById('btn-overview-bucket')
      .addEventListener('click', () => this._choose(this._chosen ? null : this.app.fileTree.slugs))
    const right = make('div', 'overview-right')
    right.append(this.pick.buttons[0], document.getElementById('btn-overview-export'), this._legend())
    const row = make('div', 'overview-find')
    row.append(this._find.search, this._tags.bar, this._find.topics)
    this._filter.bar.append(right, row)
    this._filter.bar.after(this.pick.bar, this._packageBar, this._focusBar)
    this._packageBar.hidden = true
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

  /**
   * Choose the buckets that are shown; everything in the bar is about those.
   * @param {Iterable<string>|null} slugs - Null for the current bucket only.
   */

  _choose(slugs) {
    this._chosen = slugs && new Set(slugs)
    this._active = {}
    const button = document.getElementById('btn-overview-bucket')
    button.classList.toggle('active', !slugs)
    button.setAttribute('aria-pressed', String(!slugs))
    button.title = slugs ? t('Show only the current bucket') : t('Show all buckets')
    this._renderTitle()

    /* Only the buckets chosen before may be loaded, without the current one. */

    if (!slugs && this._slug && !this._groups.has(this._slug))
      this._load()
    else
      this._sync()
    this.app.fileTree.refreshDots()
  }

  /** Show some buckets, wherever the overview is now. */

  async showBuckets(slugs) {
    if (!slugs.includes(this.app.bucket) && !await this.app.activateBucket(slugs[0]))
      return
    if (!this.isOpen)
      await this.open(this.app.bucket)
    this.app.viewPanes.hideBeside()
    this._package = null
    this._choose(slugs.length > 1 ? slugs : null)
  }

  /** Add a bucket of the list or take it away (click with the Ctrl key, or a long press). */

  async toggleBucket(slug) {
    if (!this.isOpen) {
      if (!this.app.bucket && !await this.app.activateBucket(slug))
        return
      await this.open(this.app.bucket)
    }
    const slugs = new Set(this.scope)
    if (!slugs.delete(slug))
      slugs.add(slug)
    const isCurrent = slugs.size === 1 && slugs.has(this._slug)
    this._choose(slugs.size && !isCurrent ? slugs : null)
  }

  /** Whether only one bucket is shown because nobody chose some or a package. */

  get isSingle() {
    return this.isOpen && this._chosen === null && !this._package
  }

  /** Only administrators make packages. */

  showPicking(canEdit) {
    this.pick.buttons.forEach(button => button.classList.toggle('hidden', !canEdit))
  }

  /** Show only the tasks of a package, to work on them one after the other. */

  async showPackage({ tasks, title }) {
    const slugs = [...new Set(tasks.map(({ slug }) => slug))]
    slugs.forEach(slug => this.app.classes.reveal(slug))
    if (!slugs.includes(this.app.bucket) && !await this.app.activateBucket(slugs[0]))
      return
    if (!this.isOpen)
      await this.open(this.app.bucket)
    this.app.viewPanes.hideBeside()
    this._package = { ids: new Set(tasks.map(({ id }) => id)), title }
    const all = make('button', 'btn btn-secondary btn-small', t('Show all tasks'))
    all.addEventListener('click', () => this._leavePackage())
    this._packageBar.replaceChildren(make('span', 'material-symbols-outlined', 'inventory_2'), make('strong', '', title), all)
    this._choose(slugs.length > 1 ? slugs : null)
  }

  _leavePackage() {
    this._package = null
    this._choose(null)
  }

  /** Slugs of the buckets that are shown, in the order of the list. */

  get scope() {
    if (!this._chosen)
      return [this._slug]
    return this.app.fileTree.slugs.filter(slug => this._chosen.has(slug))
  }

  _renderTitle() {
    const { scope: slugs } = this
    const names = slugs.length === this.app.fileTree.slugs.length && slugs.length > 1 ? t('All buckets')
      : slugs.length > MAX_NAMES ? t('{count} buckets', { count: slugs.length })
        : slugs.map(slug => this.app.bucketDisplayName(slug)).join(', ')
    this._title.textContent = t('Overview') + ' – ' + names
  }

  /** Show the tasks of a bucket. */

  async open(slug) {
    this.app.gallery.close()
    const isNew = !this.isOpen
    if (isNew)
      this.app.viewPanes.enterOverview()
    this._slug = slug
    this._active = {}
    this._renderTitle()

    /* With several buckets most cards stay the same in another bucket: don't flicker. */

    if (isNew || !this._chosen) {
      this._count.textContent = ''
      this._grid.replaceChildren()
      this._tasks = []
    }
    this._tags.render()
    this._renderMode()
    this.app.fileTree.refreshDots()
    await this._load()
  }

  /** Hide the overview because something else is shown. */

  close() {
    if (!this.isOpen)
      return
    this._slug = null
    this.app.viewPanes.leaveOverview()
    this._renderMode()
    this.app.fileTree.refreshDots()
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
    if (this.isOpen && (this.pick.isActive || this._focusPath() !== this._focused))
      this._sync()
  }

  /** Path of the task (also of a solution) in the preview beside, or null. */

  _focusPath() {
    return this.pick.isActive ? null : this._shownId()
  }

  _shownId() {
    const file = this.app.viewPanes.isShown(this.app.viewPanes.active)
      ? this.app.preview.activeFile : null
    const id = file && file.slug === this._slug ? taskId(file.slug, taskPathOf(file.path)) : null
    return this._cards.has(id) ? id : null
  }

  /** Files or entries of a bucket may have changed. */

  refresh(slug) {
    if (!this.isOpen || !this._groups.has(slug))
      return
    if (this._signatureOf(slug) === this._groups.get(slug).signature)
      this._sync()
    else
      this._load([slug])
  }

  /** Titles, topics or parts of tasks were changed. */

  reread(slug) {
    if (this.isOpen && this._groups.has(slug))
      this._load([slug])
  }

  _signatureOf(slug) {
    return JSON.stringify(documentPaths(this.app.fileTree.orderedFiles(slug)))
  }

  /** Whether anything is chosen or searched. */

  get _isFiltered() {
    return Boolean(this._package) || this._filter.mode !== 'all' || this._tags.isActive || this._find.isActive
  }

  /** Load the shown bucket again, and all others if they are wanted. */

  async _load(slugs) {
    this._loadSeq = (this._loadSeq || 0) + 1
    const seq = this._loadSeq
    const slug = this._slug
    const list = slugs || (this._chosen ? await this._scopeSlugs() : [slug])
    const groups = await Promise.all(list.map(item => this._loadGroup(item)))
    if (slug !== this._slug || seq !== this._loadSeq)
      return false
    if (!slugs)
      this._groups.clear()
    list.forEach((item, index) => this._groups.set(item, groups[index]))
    this._render()
    return true
  }

  /** Buckets to show whose files are known, which are loaded first. */

  async _scopeSlugs() {
    const known = new Set((await this.app.fileTree.allBuckets()).map(({ slug }) => slug))
    return this.scope.filter(slug => known.has(slug))
  }

  /** From now on the other buckets are needed, too. */

  async _loadOthers() {
    if (this._isLoadingOthers)
      return
    this._isLoadingOthers = true
    let isDone = true
    try {
      const missing = (await this._scopeSlugs()).filter(slug => !this._groups.has(slug))
      if (missing.length)
        isDone = await this._load(missing)
    }
    finally {
      this._isLoadingOthers = false
    }

    /* Something else was loaded in the meantime: try again. */

    if (!isDone && this.isOpen)
      this._sync()
  }

  async _loadGroup(slug) {
    const signature = this._signatureOf(slug)
    return { signature, tasks: await this._loadTasks(slug, JSON.parse(signature)) }
  }

  /** Build all cards, below the name of their bucket. */

  _render() {
    const slugs = this.app.fileTree.slugs.filter(slug => this._groups.has(slug))
    this._tasks = slugs.flatMap(slug => this._groups.get(slug).tasks)
    this._find.render(this._tasks)
    this._cards = new Map(this._tasks.map(task => [task.id, this._card(task)]))
    this._headings = new Map(slugs.map(slug => [slug, make('h3', 'overview-bucket', this.app.bucketDisplayName(slug))]))
    this._grid.replaceChildren(...slugs.flatMap(slug => [
      this._headings.get(slug), ...this._groups.get(slug).tasks.map(({ id }) => this._cards.get(id)),
    ]))
    this._empty = make('p', 'preview-empty', t('There are no tasks in this bucket yet. The names of tasks end with -A, those of solutions with -L.'))
    this._grid.append(this._empty, this._none)
    this._sync()
  }

  /** Without connection the cards only open the tasks. */

  async _loadTasks(slug, paths) {
    try {
      const outlines = await this.app.progress.outlines(slug)
      return workPaths(paths, outlines).map(path => ({ ...buildTask(path, outlines[path]), id: taskId(slug, path), slug }))
    }
    catch {
      return taskPaths(paths).map(path => ({ ...buildTask(path), id: taskId(slug, path), sections: [], slug }))
    }
  }

  _card(task) {
    const topic = this.app.topics.describe(task.topic, task.path)
    const card = make('article', 'task-card')
    TaskTopics.colour(card, topic)
    const head = make('div', 'task-head')
    head.append(this._check(task), this._head(task, topic))
    card.append(head, make('div', 'task-tags'))
    if (this._tags.canSetAny)
      card.append(this._tagButton(task))
    if (task.sections.length) {
      const parts = make('div', 'task-parts')
      task.sections.forEach(section => parts.append(this._section(task, section)))
      card.append(parts, this._dateRow(task), this._resetButton(task))
    }
    return card
  }

  _head(task, topic) {
    const head = make('button', 'task-open')
    head.title = t('Open task')
    const text = make('span', 'task-text')
    text.append(make('span', 'task-name', task.name))
    if (task.title)
      text.append(make('span', 'task-title', task.title))
    const icon = make('span', 'material-symbols-outlined task-icon', topic.icon)
    icon.title = topic.name
    head.append(icon, text)
    head.addEventListener('click', () => this.app.fileTree.openIn(task.slug, task.path))
    return head
  }

  /** Box to choose the task for a package. */

  _check(task) {
    const check = make('button', 'material-symbols-outlined task-pick')
    check.setAttribute('role', 'checkbox')
    check.setAttribute('aria-label', t('Choose {name}', { name: task.name }))
    check.title = t('Choose this task')
    check.addEventListener('click', () => this.pick.toggle(task))
    return check
  }

  _tagButton(task) {
    const button = make('button', 'icon-btn task-tag-button')
    button.title = t('Tags')
    button.setAttribute('aria-label', task.name + ': ' + t('Tags'))
    button.append(make('span', 'material-symbols-outlined', 'sell'))
    button.addEventListener('click', () => this._tags.openMenu(button, task))
    return button
  }

  _resetButton(task) {
    const button = make('button', 'icon-btn task-reset')
    button.title = t('Reset')
    button.setAttribute('aria-label', t('Reset {name}', { name: task.name }))
    button.append(make('span', 'material-symbols-outlined', 'restart_alt'))
    button.addEventListener('click', () => {
      this._reset.open(task.name, what => this._forget(task, what === 'all'))
    })
    return button
  }

  /** Delete the own dates of a task or all that is known about it. */

  _forget(task, isAll) {
    this._active = {}
    return this.app.progress.update(task.slug, task.path, entry => {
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
      lamp.classList.toggle('lit', isLit(value, lit))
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
      button.title = t('Show only parts with “{rating}”', { rating: label })
      button.setAttribute('aria-pressed', 'false')
      button.append(BucketOverview._light(value), label)
      button.addEventListener('click', () => this._filter.toggleRating(value))
      legend.append(button)
    })
    const help = make('button', 'icon-btn')
    help.title = t('What the colours mean')
    help.setAttribute('aria-label', help.title)
    help.append(make('span', 'material-symbols-outlined', 'help'))
    help.addEventListener('click', () => this.app.help.open())
    legend.append(help)
    return legend
  }

  _dateRow(task) {
    const row = make('div', 'task-date')
    const input = make('input', 'form-input')
    input.type = 'date'
    input.min = '2000-01-01'
    input.max = '2099-12-31'
    input.title = t('Done on')
    input.setAttribute('aria-label', t('Done on'))

    /* While a date is being typed the year may still be 0002: don't save that. */

    input.addEventListener('change', () => {
      if (input.checkValidity())
        this._setDate(task, input.value)
    })
    const hint = make('span', 'task-date-hint')
    const button = make('button', 'btn btn-secondary btn-small', t('Today'))
    button.addEventListener('click', () => this._setDate(task, today()))
    row.append(hint, input, button)
    return row
  }

  /** Download the parts that pass the filter as a list. */

  _export() {
    const text = progressCsv(
      slug => this.app.bucketDisplayName(slug), this._tasks.filter(task => this._isWanted(task)),
      task => this.app.progress.entry(task.slug, task.path), this._filter,
      short => this.app.topics.describe(short).name,
      task => this._tags.tagsOf(task).map(({ name }) => name).join(', '),
    )
    const kind = this._filter.mode === 'open' ? t('open') + '-' : t('done') + '-'
    downloadCsv(kind + (this._chosen ? t('several buckets') : this._slug) + '.csv', text)
  }

  static _keys(task) {
    return task.sections.flatMap(section => section.parts.map(part => part.key))
  }

  /** Whether all parts of a task are done and rated. */

  static _isComplete(task, entry) {
    const keys = BucketOverview._keys(task)
    return keys.length > 0 && keys.every(key => isWorked(entry, key) && entry.ratings[key])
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

  _session(id) {
    const day = today()
    if (this._active.id !== id || this._active.day !== day)
      this._active = {
        clearing: false, dated: false, day, id, last: '', next: '', open: new Set(), removed: new Map(),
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
    const session = this._session(task.id)
    return this.app.progress.update(task.slug, task.path, entry => {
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
   * Switch a part to its next rating: open, 1, 1.5, 2, 2.5, 3 and open again. Another
   * rating keeps the date until a new one is chosen. With the date emptied a
   * finished part is open again at once, and its old date is forgotten.
   */

  _rateNext(task, key) {
    const session = this._session(task.id)
    return this.app.progress.update(task.slug, task.path, entry => {
      BucketOverview._keepDates(entry)
      const isDone = entry.done.includes(key)
      session.last = session.clearing && isDone ? '' : key
      const rating = nextRating(isDone && entry.ratings[key])
      if (isDone && session.clearing) {
        BucketOverview._takeBack(session, entry, key)
        session.removed.delete(key)
        entry.date = ''
      }
      else if (!rating)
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

  _isClearing(id) {
    return this._active.id === id && this._active.clearing
  }

  /** Parts of a task that get the next chosen date. */

  _openParts(id) {
    return this._active.id === id ? this._active.open : new Set()
  }

  /** Whether a task passes the search and the filters for whole tasks. */

  _isWanted(task) {
    return this.scope.includes(task.slug)
      && (!this._package || this._package.ids.has(task.id)) && this._tags.matches(task) && this._find.matches(task)
  }

  /** Put the saved entries into the cards without rebuilding them. */

  _sync() {
    const focused = this._focusPath()
    this._focused = focused
    const viewed = this._shownId()
    const all = this._filter.mode === 'all'
    const isUnfiltered = !this._isFiltered
    const scope = new Set(this.scope)
    if (this._chosen && this.scope.some(slug => !this._groups.has(slug)))
      this._loadOthers()
    const visible = new Set()
    const count = { parts: 0, tasks: 0, undated: 0, worked: 0 }
    this._tasks.forEach(task => {
      const card = this._cards.get(task.id)
      const entry = this.app.progress.entry(task.slug, task.path)
      const state = this.app.progress.state(task.slug, task.path)
      const isWanted = this._isWanted(task)
      const shown = this._syncParts(task.id, entry, isWanted ? count : { ...count })
      card.hidden = focused ? task.id !== focused : !isWanted || (!shown && !all)
      if (!card.hidden)
        visible.add(task.slug)
      const isPicked = this.pick.isActive && this.pick.has(task.id)
      card.classList.toggle('picked', isPicked)
      card.classList.toggle('viewed', this.pick.isActive && task.id === viewed)
      const check = card.querySelector('.task-pick')
      check.textContent = isPicked ? 'check_box' : 'check_box_outline_blank'
      check.setAttribute('aria-checked', String(isPicked))
      card.querySelector('.task-tags').replaceChildren(...this._tags.labels(task))
      card.classList.toggle('complete', BucketOverview._isComplete(task, entry))
      const head = card.querySelector('.task-open')
      const dot = this.app.progress.dot(task.slug, task.path)
      head.querySelectorAll('.task-dot').forEach(el => el.remove())
      if (dot)
        head.append(dot)
      const reset = card.querySelector('.task-reset')
      if (reset)
        reset.hidden = !state && !entry.date
      const isClearing = this._isClearing(task.id) && entry.done.length > 0
      const input = card.querySelector('.task-date input')
      if (input) {
        if (input !== document.activeElement || input.checkValidity())
          input.value = isClearing ? '' : entry.date || Object.values(entry.dates).sort().pop() || ''
        const open = this._openParts(task.id)
        const hint = input.previousElementSibling
        hint.textContent = isClearing ? t('Click a part to delete it') : open.size
          ? t('Date for {parts}', { parts: entry.done.filter(key => open.has(key)).map(key => partName(task, key)).join(', ') }) : ''
        hint.hidden = !open.size && !isClearing
        input.nextElementSibling.classList.toggle('hidden', entry.date === today())
      }
      if (state && scope.has(task.slug))
        count.worked += 1
      if (isWanted && (shown || all))
        count.tasks += 1
    })
    this._filter.bar.hidden = Boolean(focused) || (!this._chosen && this.app.fileTree.slugs.length < 2 && !this._tasks.some(task => task.sections.length))
    this._focusBar.hidden = !focused
    this._packageBar.hidden = !this._package || Boolean(focused)
    this._workspace.classList.toggle('picking', this.pick.isActive)
    this._headings.forEach((heading, slug) => {
      heading.hidden = !this._chosen || Boolean(focused) || !visible.has(slug)
    })
    const own = this._tasks.filter(({ slug }) => scope.has(slug)).length
    if (this._empty)
      this._empty.hidden = Boolean(this._chosen) || own > 0
    this._none.hidden = isUnfiltered || Boolean(focused) || count.tasks > 0 || !this._empty.hidden
    this._count.textContent = isUnfiltered || focused
      ? t('{done} of {all} done', { all: own, done: count.worked }) : this._filterText(count)
  }

  /** Update the parts of a card and return how many pass the filter. */

  _syncParts(id, entry, count) {
    const card = this._cards.get(id)
    const open = this._openParts(id)
    let shown = 0
    card.querySelectorAll('[data-part]').forEach(label => {
      const key = label.dataset.part
      const worked = isWorked(entry, key)
      const date = worked ? partDate(entry, key) : ''
      label.classList.toggle('done', worked)
      const rating = worked ? entry.ratings[key] : 0
      label.querySelectorAll('.task-lamp').forEach(lamp => {
        lamp.classList.toggle('lit', isLit(Number(lamp.dataset.rate), rating))
      })

      /* Parts just clicked stay, to choose their date or the next rating. */

      const isLast = this._active.id === id && this._active.last === key
      label.hidden = id !== this._focused && !isLast && !open.has(key) && !this._filter.matches(entry, key)
      label.classList.toggle('open', open.has(key))
      label.title = [
        rating ? ratingLabel(rating) : worked ? t('not rated yet') : t('still open'),
        date ? t('done on {date}', { date: formatDate(date) }) : '',
      ].filter(Boolean).join(' · ')
      label.setAttribute('aria-label', key + ': ' + label.title)
      label.querySelector('.task-part-date').textContent =
        date ? formatDay(date) : ''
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
    const text = tasks + ' ' + t(tasks === 1 ? 'task' : 'tasks') + ', '
      + parts + ' ' + t(parts === 1 ? 'part' : 'parts')
    return this._filter.hasPeriod && undated
      ? text + ' ' + t('({count} without a date not included)', { count: undated }) : text
  }

}
