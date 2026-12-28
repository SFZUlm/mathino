import { RATINGS, colourRating, isLit, ratingLabel, ratingText } from './task-rating.js'
import { buildTask, workPaths } from './task-parser.js'
import { activity, byTopic, collectParts, neglected, summarize, toRepeat, weakest } from './statistics.js'
import { MIN_WEEKS, regularity } from './regularity.js'
import { formatDate, formatDay, formatNumber, t } from './i18n.js'
import { RATING_STEPS, ratingBar, ratingLegend } from './rating-bar.js'
import { Packages } from './packages.js'
import { FeedbackPanel } from './feedback-panel.js'
import { TaskTopics } from './task-topics.js'
import { make } from './dom.js'

const STATISTICS = 'statistics'
const FEEDBACK = 'feedback'
const CHECK_MS = 300000
const PERCENT = 100
const TENTH = 10

/** At most this many dates are written below the bars. */

const MAX_TICKS = 8

/** Longest list of parts to repeat. */

const MAX_REPEAT = 12

/** How the types of regularity are shown. */

const WORKERS = {
  occasional: { icon: '🦥', name: 'Occasional worker' },
  seasonal: { icon: '🌾', name: 'Seasonal worker' },
  steady: { icon: '🐢', name: 'Steady runner' },
  workhorse: { icon: '🐝', name: 'Workhorse' },
}

/** What the values of the list of buckets and classes start with. */

const BUCKET = 'bucket:'
const CLASS = 'class:'

const option = (value, text) => {
  const el = make('option', '', text)
  el.value = value
  return el
}

const optionGroup = (label, options) => {
  const group = make('optgroup')
  group.label = label
  group.append(...options)
  return group
}

const percent = (count, total) => total ? Math.round(PERCENT * count / total) : 0

/**
 * Statistics of the user: how much is done and how well it went, by topic. Only
 * the own entries are used.
 */

export class StatisticsDialog {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._overlay = make('div', 'dialog-overlay')
    this._body = make('div', 'settings-body statistics')
    this._select = make('select', 'form-input')
    this._select.setAttribute('aria-label', t('Buckets'))
    this._select.addEventListener('change', () => this._render())
    this._feedback = new FeedbackPanel(app, () => this._render())
    this._tabs = make('div', 'template-tabs')
    this._tab = STATISTICS
  }

  bind() {
    const close = make('button', 'icon-btn')
    close.title = t('Close')
    close.append(make('span', 'material-symbols-outlined', 'close'))
    close.addEventListener('click', () => this.close())
    const title = make('div', 'dialog-header')
    title.append(make('span', '', t('Statistics')), this._select, close)
    const dialog = make('div', 'dialog statistics-dialog')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', t('Statistics'))
    dialog.append(title, this._tabs, this._body)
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
    document.getElementById('btn-statistics').addEventListener('click', () => this.open())
  }

  /** Look for feedback the user is asked for: now, later, and when the page is seen again. */

  watchFeedback() {
    const check = async () => {
      if (document.hidden)
        return
      await this._feedback.load()
      this._showNews()
    }
    setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return check()
  }

  _showNews() {
    this._feedback.drawNote(document.getElementById('feedback-note'), () => {
      this._tab = FEEDBACK
      this.open()
    })
    const button = document.getElementById('btn-statistics')
    button.classList.toggle('has-news', this._feedback.hasNews)
    button.title = t(this._feedback.hasNews
      ? 'Somebody asks for voluntary and anonymous feedback' : 'What you already know, by topic')
  }

  _drawTabs() {
    this._tabs.hidden = !this._feedback.isUseful
    if (this._tabs.hidden)
      this._tab = STATISTICS
    this._tabs.replaceChildren(...[[STATISTICS, t('My statistics')], [FEEDBACK, t('Feedback')]].map(([name, text]) => {
      const tab = make('button', 'template-tab', text)
      tab.classList.toggle('active', name === this._tab)
      tab.classList.toggle('has-news', name === FEEDBACK && this._feedback.hasNews)
      tab.addEventListener('click', () => {
        this._tab = name
        this._render()
      })
      return tab
    }))
    this._select.hidden = this._tab === FEEDBACK
  }

  async open() {
    this._parts = []
    this._tabs.hidden = true
    this._select.hidden = false
    this._select.replaceChildren()
    this._body.replaceChildren(make('p', 'settings-hint', t('Loading…')))
    this._overlay.classList.add('visible')
    try {
      const buckets = await this.app.fileTree.allBuckets()
      this._parts = (await Promise.all(buckets.map(({ slug }) => this._load(slug)))).flat()
      this._packages = (await this.app.packages.details()).filter(item => item.is_mine)
      await this._feedback.load()
      this._fillSelect(buckets.filter(({ slug }) => this._parts.some(part => part.slug === slug)))
      this._render()
    }
    catch (err) {
      this._body.replaceChildren(make('p', 'settings-hint', err.message))
    }
  }

  /** Classes with tasks and all buckets; the class chosen in the rail comes first. */

  _fillSelect(buckets) {
    const names = this.app.classes.all
      .filter(item => buckets.some(({ slug }) => item.buckets.includes(slug))).map(({ name }) => name)
    const single = buckets.map(({ name, slug }) => option(BUCKET + slug, name || slug))
    this._select.setAttribute('aria-label', names.length ? t('Classes and buckets') : t('Buckets'))
    this._select.replaceChildren(option('', t('All buckets')), ...names.length ? [
      optionGroup(t('Classes'), names.map(name => option(CLASS + name, name))),
      optionGroup(t('Buckets'), single),
    ] : single)
    const [chosen] = this.app.classes.names
    this._select.value = names.includes(chosen) ? CLASS + chosen : ''
  }

  /** The class whose buckets are shown, or null. */

  get _class() {
    const { value } = this._select
    return this.app.classes.all.find(({ name }) => value === CLASS + name) || null
  }

  _isShown(slug) {
    const { value } = this._select
    return this._class ? this._class.buckets.includes(slug) : !value || value === BUCKET + slug
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  async _load(slug) {
    const outlines = await this.app.progress.outlines(slug)
    const tasks = workPaths(this.app.fileTree.orderedFiles(slug), outlines).map(path => buildTask(path, outlines[path]))
    return collectParts(slug, tasks, task => this.app.progress.entry(slug, task.path))
  }

  _render() {
    if (this._tab === FEEDBACK) {
      this._body.replaceChildren(...this._feedback.render())
      this._drawTabs()
      this._showNews()
      if (this._tab === FEEDBACK)
        return
    }
    this._drawTabs()
    const parts = this._parts.filter(({ slug }) => this._isShown(slug))
    if (!parts.length) {
      this._body.replaceChildren(make('p', 'settings-hint', t('There are no tasks yet.')))
      return
    }
    const all = summarize(parts)
    const topics = byTopic(parts, this.app.settings.topics)

    /* Who changes between buckets still works regularly, so all of them count. */

    const regular = regularity(this._parts, new Date().toLocaleDateString('sv'), this.app.settings)
    this._body.replaceChildren(
      StatisticsDialog._tiles(parts, all, regular),
      ...this._advice(all, topics),
      ...this._workPackages(),
      make('h3', 'form-label', t('By topic')),
      ratingLegend([
        { className: 'unrated', label: t('done, not rated') },
        { className: 'open', label: t('still open') },
      ]),
      ...topics.map(topic => this._topic(topic)),
      ...this._activity(parts, topics),
      ...StatisticsDialog._regularity(regular),
      ...this._repeat(parts),
      make('p', 'settings-hint', t('Only you see these statistics. They come from your own ratings.')),
    )
    this._body.scrollTop = 0
  }

  // ── Numbers ──

  static _tiles(parts, all, regular) {
    const tasks = new Map()
    parts.forEach(({ done, path, slug }) => {
      const key = slug + '/' + path
      tasks.set(key, tasks.get(key) !== false && done)
    })
    const finished = [...tasks.values()].filter(Boolean).length
    const row = make('div', 'stat-tiles')
    const add = (value, label, detail) => {
      const tile = make('div', 'stat-tile')
      tile.append(make('div', 'stat-value', value), make('div', '', label), make('div', 'settings-hint', detail))
      row.append(tile)
    }
    add(percent(all.done, all.total) + ' %', t('worked on'), t('{done} of {all} parts', { all: all.total, done: all.done }))
    add(String(finished), t('tasks finished'), t('of {all} tasks', { all: tasks.size }))
    add(all.average ? ratingText(all.average) : '–', t('own rating on average'), t('1 is mastered, 3 is difficult'))
    const worker = WORKERS[regular?.type]
    add(
      worker ? worker.icon : '–', worker ? t(worker.name) : t('Regularity'),
      worker ? t('{count} of {all} weeks active', { all: regular.weeks, count: regular.active }) : t('from {count} weeks on', { count: MIN_WEEKS }),
    )
    return row
  }

  /** One or two sentences on what to do next. */

  _advice(all, topics) {
    const name = ({ short }) => this.app.topics.describe(short).name || t('without type')
    const weak = weakest(topics)
    const missing = neglected(topics)
    const lines = []
    if (!all.rated)
      lines.push(t('Rate some parts with the traffic lights in the overview, then you see here where you need practice.'))
    else if (weak)
      lines.push(t('You need most practice in {topic}: {average} on average.', { average: ratingText(weak.average), topic: name(weak) }))
    if (all.rated && missing)
      lines.push(t('Hardly worked on so far: {topic}, {done} of {all} parts.', { all: missing.total, done: missing.done, topic: name(missing) }))
    if (all.rated && !lines.length)
      lines.push(t('No topic stands out as weak. Keep going!'))
    const box = make('div', 'settings-result')
    box.append(...lines.map(line => make('p', '', line)))
    return [box]
  }

  // ── Packages ──

  /** Which packages are finished and which are still open. */

  _workPackages() {
    const { _class: chosen } = this
    const packages = this._packages
      .filter(({ groups = [] }) => !chosen || groups.some(group => chosen.groups.includes(group)))
    if (!packages.length)
      return []
    const finished = packages.filter(({ isDone }) => isDone).length
    const open = Packages.sorted(packages.filter(({ isDone }) => !isDone))
    return [
      make('h3', 'form-label', t('Work packages')),
      make('p', 'settings-hint', open.length
        ? t('{done} of {all} packages finished. Still open:', { all: packages.length, done: finished })
        : t('All {all} packages finished. Well done!', { all: packages.length })),
      ...open.map(item => {
        const row = make('button', 'stat-package')
        row.title = t('Show the packages')
        row.addEventListener('click', () => {
          this.close()
          this.app.packages.open()
        })
        const due = make('span', 'settings-hint', Packages.dueText(item))
        due.classList.toggle('late', Packages.isLate(item))
        const head = make('span', 'stat-topic-head')
        head.append(make('span', 'stat-topic-name', item.title), due, make('span', 'stat-average', Packages.countText(item)))
        row.append(head, Packages.bar(item))
        return row
      }),
    ]
  }

  // ── Topics ──

  _topic(topic) {
    const { colour, icon, name } = this.app.topics.describe(topic.short)
    const row = make('div', 'stat-topic')
    TaskTopics.colour(row, { colour })
    const head = make('div', 'stat-topic-head')
    head.append(
      make('span', 'material-symbols-outlined task-icon', icon),
      make('span', 'stat-topic-name', name || t('without type')),
      make('span', 'settings-hint', t('{done} of {all} parts', { all: topic.total, done: topic.done })
        + ' · ' + percent(topic.done, topic.total) + ' %'),
      make('span', 'stat-average', topic.average ? 'Ø ' + ratingText(topic.average) : t('not rated yet')),
    )
    const bar = ratingBar([
      ...RATING_STEPS.map(step => ({ count: topic.counts.get(step), rating: step })),
      { className: 'unrated', count: topic.counts.get(0), label: t('done, not rated') },
      { className: 'open', count: topic.open, label: t('still open') },
    ], topic.total)
    row.append(head, bar)
    return row
  }

  // ── Activity ──

  _activity(parts, topics) {
    const today = new Date().toLocaleDateString('sv')
    const { bars, earlier, isWeekly } = activity(parts, today)
    if (!bars.length)
      return []
    const most = Math.max(...bars.map(({ count }) => count))
    const best = bars.findLastIndex(({ count }) => count === most)
    const nameOf = ({ from, to }) => isWeekly ? formatDay(from) + '–' + formatDate(to) : formatDate(from)
    const types = topics.map(({ short }) => ({ ...this.app.topics.describe(short), key: short }))
    const textOf = bar => nameOf(bar) + ': ' + bar.count + ' ' + t(bar.count === 1 ? 'part' : 'parts')
    const detailOf = bar => types.filter(({ key }) => bar.topics.has(key))
      .map(({ key, name }) => (name || t('without type')) + ' ' + bar.topics.get(key)).join(', ')
    const chart = make('div', 'stat-activity')
    const every = Math.ceil(bars.length / MAX_TICKS)
    bars.forEach((bar, index) => {
      const column = make('div', 'stat-column')
      column.title = textOf(bar) + (bar.count ? ' (' + detailOf(bar) + ')' : '')
      column.setAttribute('role', 'img')
      column.setAttribute('aria-label', column.title)
      const fill = make('div', bar.count ? 'stat-column-fill' : 'stat-column-empty')
      fill.style.height = PERCENT * bar.count / most + '%'
      fill.append(...types.filter(({ key }) => bar.topics.has(key)).map(type => {
        const segment = make('span', 'stat-column-type')
        segment.style.flexGrow = bar.topics.get(type.key)
        TaskTopics.colour(segment, type)
        return segment
      }))
      if (index === best)
        fill.append(make('span', 'stat-column-count', String(bar.count)))
      const space = make('div', 'stat-column-space')
      space.append(fill)

      /* Counted from the right, so today or this week always has its date. */

      column.append(space, make('span', 'stat-column-date', (bars.length - 1 - index) % every ? '' : formatDay(bar.from)))
      chart.append(column)
    })
    const idle = bars.filter(({ count }) => !count).length
    const facts = [
      t(isWeekly ? 'Most in the week {date}' : 'Most on {date}', { date: textOf(bars[best]) }),
      t(isWeekly ? '{count} of {all} weeks without a task' : '{count} of {all} days without a task', { all: bars.length, count: idle }),
      ...(earlier ? [t('{count} parts are older', { count: earlier })] : []),
    ]
    return [
      make('h3', 'form-label', t(isWeekly ? 'Parts per week' : 'Parts per day')),
      StatisticsDialog._activityLegend(types, bars, parts), chart,
      make('p', 'settings-hint', facts.join(' · ')),
    ]
  }

  /** The types with their colours and numbers, so one sees which are missing. */

  static _activityLegend(types, bars, parts) {
    const legend = make('div', 'stat-types')
    legend.append(...types.map(type => {
      const count = bars.reduce((sum, { topics }) => sum + (topics.get(type.key) || 0), 0)
      const last = parts.filter(({ date, topic }) => topic === type.key && date && date <= bars.at(-1).to)
        .map(({ date }) => date).sort().pop()
      const item = make('span', 'stat-type')
      TaskTopics.colour(item, type)
      item.classList.toggle('missing', !count)
      item.title = type.name || t('without type')
      item.append(
        make('span', 'stat-type-colour'), make('strong', '', type.short || t('without type')),
        count ? count + ' ' + t(count === 1 ? 'part' : 'parts') + ', ' + t('last {date}', { date: formatDay(last) }) : t('not worked on'),
      )
      return item
    }))
    return legend
  }

  /** What the type is made of. */

  static _regularity(regular) {
    if (!regular?.type)
      return []
    const facts = [
      t('{count} of the last {all} weeks active', { all: regular.weeks, count: regular.active }),
      t('{share} % in the strongest week', { share: Math.round(regular.strongest) }),
      t('parts per week on average: {count}', { count: formatNumber(Math.round(regular.perWeek * TENTH) / TENTH) }),
    ]
    return [
      make('h3', 'form-label', t('Regularity')),
      make('p', 'settings-hint', facts.join(' · ') + '. ' + t('All buckets count.')),
    ]
  }

  // ── What to repeat ──

  _repeat(parts) {
    const weak = toRepeat(parts)
    if (!weak.length)
      return []
    const list = make('div', 'stat-repeat')
    list.append(...weak.slice(0, MAX_REPEAT).map(part => this._repeatRow(part)))
    return [
      make('h3', 'form-label', t('Worth repeating')), list,
      ...(weak.length > MAX_REPEAT
        ? [make('p', 'settings-hint', t('and {count} more', { count: weak.length - MAX_REPEAT }))] : []),
    ]
  }

  _repeatRow({ date, key, path, rating, slug, task, topic }) {
    const row = make('button', 'stat-repeat-row')
    row.title = t('Open task')
    TaskTopics.colour(row, this.app.topics.describe(topic))
    const light = make('span', 'task-light')
    light.title = ratingLabel(rating)
    light.append(...RATINGS.map(({ value }) => {
      const lamp = make('span', 'task-lamp')
      lamp.classList.toggle('lit', isLit(value, rating))
      colourRating(lamp, value)
      return lamp
    }))
    row.append(
      light, make('span', 'stat-topic-name', task + ' ' + key),
      make('span', 'settings-hint', this.app.topics.describe(topic).name),
      make('span', 'stat-average settings-hint', date ? formatDate(date) : ''),
    )
    row.addEventListener('click', () => {
      this.close()
      this.app.fileTree.openIn(slug, path)
    })
    return row
  }

}
