import { RATINGS, colourRating, isLit, ratingLabel, ratingText } from './task-rating.js'
import { RATING_STEPS, ratingBar, ratingLegend } from './rating-bar.js'
import { formatDate, formatMoment, t } from './i18n.js'
import { FeedbackStore } from './feedback-store.js'
import { baseOf } from './task-kind.js'
import { make } from './dom.js'

const WHOLE_TASK = 'ganze Aufgabe'

const partName = key => key === WHOLE_TASK ? t('whole task') : key

const lamps = rating => {
  const light = make('span', 'task-light')
  light.title = ratingLabel(rating)
  light.append(...RATINGS.map(({ value }) => {
    const lamp = make('span', 'task-lamp')
    lamp.classList.toggle('lit', isLit(value, rating))
    colourRating(lamp, value)
    return lamp
  }))
  return light
}

const tick = (text, isChecked) => {
  const label = make('label', 'feedback-tick')
  const box = make('input', '')
  Object.assign(box, { checked: isChecked, type: 'checkbox' })
  label.append(box, make('span', '', text))
  return { box, label }
}

const action = (className, icon, text, onClick) => {
  const button = make('button', 'btn btn-small ' + className)
  button.append(make('span', 'material-symbols-outlined', icon), text)
  button.addEventListener('click', onClick)
  return button
}

/**
 * Voluntary and anonymous feedback, a tab of the statistics: teachers ask
 * groups how some tasks went, and their members may send their ratings.
 */

export class FeedbackPanel {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Function} onChange - Called after something was done, to draw again.
   */

  constructor(app, onChange) {
    this.app = app
    this._onChange = onChange
    this.rounds = { can_ask: false, min_answers: 0, mine: [], open: [] }
    this._isAsking = false
    this._pointedOut = null
  }

  /** Get the rounds. Without an answer there are none, the statistics go on. */

  async load() {
    this._store = new FeedbackStore(this.app.username)
    this.rounds = await this.app.api.feedback().catch(() => this.rounds)
  }

  /** Whether the tab is of any use for the user. */

  get isUseful() {
    return this.rounds.can_ask || this.rounds.open.length > 0
  }

  get hasNews() {
    return this.rounds.open.some(({ id }) => !this._store.hasSeen(id))
  }

  /**
   * A note for the groups as long as a round is open. It goes away when the
   * user closes it or takes part: nobody shall feel pushed.
   */

  drawNote(note, onLook) {
    const round = this.rounds.open.find(({ id, until }) => !this._store.isSent(id) && !this._store.isHidden(id)
      && !(until && new Date(until) <= new Date()))
    note.hidden = !round
    if (this._pointedOut && this._pointedOut !== round?.id)
      this._pointOut(null)
    if (!round)
      return
    const text = make('button', 'feedback-note-text')
    text.title = t('Show these tasks in the list')
    text.setAttribute('aria-pressed', String(this._pointedOut === round.id))
    text.addEventListener('click', () => {
      this._pointOut(this._pointedOut === round.id ? null : round)
      text.setAttribute('aria-pressed', String(this._pointedOut === round.id))
    })
    text.append(
      make('strong', '', t('Voluntary and anonymous') + ': '),
      t('{name} asks how {tasks} went', { name: round.owner, tasks: Object.keys(round.tasks).map(baseOf).join(', ') }),
      round.until ? ' (' + t('until {date}', { date: formatMoment(round.until) }) + ')' : '',
    )
    const close = make('button', 'icon-btn')
    close.title = t('Do not show this note any more')
    close.setAttribute('aria-label', close.title)
    close.append(make('span', 'material-symbols-outlined', 'close'))
    close.addEventListener('click', () => {
      this._store.hide(round.id)
      this.drawNote(note, onLook)
    })
    const look = make('button', 'btn btn-secondary btn-small', t('Have a look'))
    look.addEventListener('click', onLook)
    note.replaceChildren(make('span', 'material-symbols-outlined', 'shield_person'), text, look, close)
  }

  /** Mark the tasks of a round in the file list, or none any more. */

  _pointOut(round) {
    this._pointedOut = round && round.id
    this.app.fileTree.pointOut(round && round.bucket, round ? Object.keys(round.tasks) : [])
  }

  /** @returns {HTMLElement[]} Contents of the tab. */

  render() {
    this._store.see(this.rounds.open.map(({ id }) => id))
    return [
      ...this.rounds.open.map(round => this._invitation(round)),
      ...(this.rounds.can_ask ? this._teacher() : []),
    ]
  }

  _bucketName(slug) {
    const bucket = this.app.fileTree.bucketOf(slug)
    return bucket ? bucket.name || slug : slug
  }

  /** Do something on the server and draw the tab again. */

  async _run(call, message) {
    try {
      const rounds = await call()
      if (rounds && rounds.mine)
        this.rounds = rounds
      if (message)
        this.app.toast.success(message)
      this._onChange()
    }
    catch (err) {
      this.app.toast.error(err.message)
    }
  }

  // ── Taking part ──

  _invitation(round) {
    const card = make('section', 'feedback-card')
    const isSent = this._store.isSent(round.id)
    const badge = make('p', 'feedback-badge')
    badge.append(make('span', 'material-symbols-outlined', 'shield_person'), t('Voluntary and anonymous'))
    card.append(
      badge,
      make('h3', 'feedback-title', t('{name} would like to know how these tasks went', { name: round.owner })),
      make('p', 'settings-hint', this._bucketName(round.bucket)
        + (round.until ? ' · ' + t('until {date}', { date: formatMoment(round.until) }) : '')),
    )
    const tasks = this._ratedTasks(round)
    if (tasks.length)
      card.append(make('h4', 'form-label', t('Exactly this is sent')), ...tasks.map(({ row }) => row))
    else
      card.append(make('p', '', t('You have not rated any part of these tasks yet. Do that with the traffic lights in the overview, if you want to take part.')))
    card.append(this._promise(round))
    if (isSent)
      card.append(make('p', 'settings-result', t('Your ratings were shared. Until the end you can replace or withdraw them in this browser.')))
    card.append(this._sendButtons(round, tasks, isSent))
    return card
  }

  /** The own ratings of the tasks, each with a tick to leave it out. */

  _ratedTasks({ bucket, tasks }) {
    return Object.entries(tasks).flatMap(([path, parts]) => {
      const { done, ratings } = this.app.progress.entry(bucket, path)
      const rated = parts.filter(key => done.includes(key) && ratings[key])
      if (!rated.length)
        return []
      const row = make('div', 'feedback-task')
      const { box, label } = tick(baseOf(path), true)
      const lights = make('span', 'feedback-lights')
      lights.append(...rated.map(key => {
        const part = make('span', '')
        part.append(partName(key), lamps(ratings[key]))
        return part
      }))
      row.append(label, lights)
      return [{ box, path, ratings: Object.fromEntries(rated.map(key => [key, ratings[key]])), row }]
    })
  }

  _promise(round) {
    const list = make('ul', 'feedback-promise')
    list.append(...[
      t('You decide. Whether you take part is not shown to anybody.'),
      t('Only the ratings are stored, without your name and without the time.'),
      t('{name} only sees how often each rating was given, after the end and from {count} answers on. Then the single answers are deleted.', { count: this.rounds.min_answers, name: round.owner }),
      t('Your own ratings stay in MATHINO under your name as before. Only you see them there; whoever runs the server could look them up.'),
    ].map(text => make('li', '', text)))
    return list
  }

  _sendButtons(round, tasks, isSent) {
    const row = make('div', 'feedback-actions')
    if (tasks.length) {
      const send = action('btn-primary', 'send', t(isSent ? 'Share again' : 'Share voluntarily and anonymously'), () => this._send(round, tasks))
      const update = () => {
        send.disabled = !tasks.some(({ box }) => box.checked)
      }
      tasks.forEach(({ box }) => box.addEventListener('change', update))
      row.append(send)
    }
    if (isSent)
      row.append(action('btn-secondary', 'undo', t('Withdraw'), () => this._run(async () => {
        await this.app.api.withdrawFeedback(round.id, this._store.token(round.id))
        this._store.forget(round.id)
      }, t('Your ratings were withdrawn.'))))
    return row
  }

  _send(round, tasks) {
    const token = this._store.token(round.id)
    const ratings = Object.fromEntries(tasks.filter(({ box }) => box.checked).map(task => [task.path, task.ratings]))
    return this._run(async () => {
      await this.app.api.sendFeedback(round.id, token, ratings)
      this._store.keep(round.id, token)
    }, t('Shared anonymously. Thank you!'))
  }

  // ── Asking ──

  _teacher() {
    if (this._isAsking)
      return [this._form()]
    const ask = action('btn-secondary', 'add', t('Ask for feedback'), () => {
      this._isAsking = true
      this._onChange()
    })
    return [
      make('p', 'settings-hint', t('Ask groups how some tasks went. Taking part is voluntary and anonymous: you see results only after the end, from {count} answers on, and never who took part.', { count: this.rounds.min_answers })),
      ask, ...this.rounds.mine.map(round => this._round(round)),
    ]
  }

  _form() {
    const form = make('section', 'feedback-card')
    const select = make('select', 'form-input')
    select.setAttribute('aria-label', t('Bucket'))
    this.app.fileTree.readableBuckets().forEach(({ name, slug }) => {
      const option = make('option', '', name || slug)
      option.value = slug
      select.append(option)
    })
    select.value = this.app.fileTree.bucketOf(this.app.bucket) ? this.app.bucket : select.options[0].value
    if (!select.value)
      select.selectedIndex = 0
    const groups = make('div', 'feedback-choices')
    const tasks = make('div', 'feedback-choices')
    const until = make('input', 'form-input')
    until.type = 'datetime-local'
    until.setAttribute('aria-label', t('End of the feedback'))
    const fill = () => this._fillForm(select.value, groups, tasks)
    select.addEventListener('change', fill)
    fill()
    const chosen = box => [...box.querySelectorAll('input:checked')].map(({ value }) => value)
    const actions = make('div', 'feedback-actions')
    actions.append(
      action('btn-primary', 'lock_open', t('Open for these groups'), () => this._ask({
        bucket: select.value, groups: chosen(groups), tasks: chosen(tasks), until: until.value ? new Date(until.value).toISOString() : null,
      })),
      action('btn-secondary', 'close', t('Cancel'), () => {
        this._isAsking = false
        this._onChange()
      }),
    )
    form.append(
      make('h3', 'feedback-title', t('Ask for feedback')),
      make('h4', 'form-label', t('Bucket')), select,
      make('h4', 'form-label', t('Groups that may answer')), groups,
      make('h4', 'form-label', t('Tasks')), tasks,
      make('h4', 'form-label', t('End of the feedback')), until,
      make('p', 'settings-hint', t('At this time it ends by itself. If you leave it empty, you end it yourself.')), actions,
    )
    return form
  }

  async _fillForm(slug, groups, tasks) {
    const entries = (values, nameOf) => values.map(value => {
      const { box, label } = tick(nameOf(value), false)
      box.value = value
      return label
    })
    tasks.replaceChildren(...entries(this.app.fileTree.taskPaths(slug), baseOf))
    groups.replaceChildren()
    try {
      const names = await this.app.api.feedbackGroups(slug)
      groups.replaceChildren(...entries(names, name => name))
      if (!names.length)
        groups.append(make('p', 'settings-hint', t('No group may open this bucket yet.')))
    }
    catch (err) {
      groups.replaceChildren(make('p', 'settings-hint', err.message))
    }
  }

  _ask(round) {
    if (!round.groups.length || !round.tasks.length) {
      this.app.toast.error(t('Choose at least one group and one task.'))
      return null
    }
    if (round.until && new Date(round.until) <= new Date()) {
      this.app.toast.error(t('The end has to be in the future.'))
      return null
    }
    return this._run(async () => {
      const rounds = await this.app.api.openFeedback(round)
      this._isAsking = false
      return rounds
    }, t('Open now. The groups see it in their statistics.'))
  }

  // ── Own rounds ──

  _round(round) {
    const card = make('section', 'feedback-card')
    const names = Object.keys(round.tasks).map(baseOf)
    card.append(
      make('h3', 'feedback-title', names.join(', ')),
      make('p', 'settings-hint', [
        this._bucketName(round.bucket), round.groups.join(', '), t('since {date}', { date: formatDate(round.created) }),
        ...(round.is_open && round.until ? [t('until {date}', { date: formatMoment(round.until) })] : []),
      ].join(' · ')),
    )
    const actions = make('div', 'feedback-actions')
    if (round.is_open) {
      card.append(make('p', '', t(round.has_enough
        ? 'Open. There are enough answers for a result.'
        : 'Open. There are fewer than {count} answers so far, that is too few for a result.', { count: this.rounds.min_answers })))
      actions.append(action('btn-primary', 'bar_chart', t('End and show the result'), () => this._finish(round)))
    }
    else if (round.count)
      card.append(make('p', '', t('Finished with {count} answers', { count: round.count })), ratingLegend(), ...FeedbackPanel._results(round))
    else
      card.append(make('p', '', t('Finished without a result, because there were fewer than {count} answers.', { count: this.rounds.min_answers })))
    actions.append(action('btn-secondary', 'delete', t('Delete'), () => this._delete(round)))
    card.append(actions)
    return card
  }

  _finish(round) {
    const question = round.has_enough
      ? t('End the feedback now? After that nobody can answer any more.')
      : t('There are fewer than {count} answers. If you end it now, there will be no result. End it anyway?', { count: this.rounds.min_answers })
    // eslint-disable-next-line no-alert
    if (confirm(question))
      this._run(() => this.app.api.finishFeedback(round.id))
  }

  _delete(round) {
    // eslint-disable-next-line no-alert
    if (confirm(t('Delete this feedback with all answers and results?')))
      this._run(() => this.app.api.deleteFeedback(round.id))
  }

  static _results({ results, tasks }) {
    return Object.entries(tasks).map(([path, parts]) => {
      const box = make('div', 'feedback-result')
      if (!parts.some(key => results[path][key])) {
        box.append(make('h4', 'stat-topic-name', baseOf(path)), make('p', 'settings-hint', t('too few answers')))
        return box
      }
      box.append(make('h4', 'stat-topic-name', baseOf(path)), ...parts.map(key => FeedbackPanel._resultRow(key, results[path][key])))
      return box
    })
  }

  static _resultRow(key, counts) {
    const row = make('div', 'feedback-part')
    row.append(make('span', '', partName(key)))
    if (!counts) {
      row.append(make('span', 'settings-hint', t('too few answers')))
      return row
    }
    const entries = RATING_STEPS.map(rating => ({ count: counts[rating.toFixed(1)] || 0, rating }))
    const total = entries.reduce((sum, { count }) => sum + count, 0)
    const mean = entries.reduce((sum, { count, rating }) => sum + count * rating, 0) / total
    row.append(ratingBar(entries, total), make('span', 'stat-average', 'Ø ' + ratingText(mean)))
    return row
  }

}
