import { isLit } from './task-rating.js'

/** Date of a finished part: its own one, else the date of the whole task. */

export const partDate = (entry, key) => entry.dates[key] ?? entry.date

/** Only the checkbox counts, a date alone does not. */

export const isWorked = (entry, key) => entry.done.includes(key)

/**
 * Filter bar of the overview: all parts, the finished ones (optionally of a
 * period or with some ratings only) or the open ones.
 */

export class OverviewFilter {

  /** @param {Function} onChange - Called after every change of the filter. */

  constructor(onChange) {
    this.bar = document.getElementById('overview-filter')
    this.mode = 'all'
    this._ratings = new Set()
    this._onChange = onChange
    this._from = document.getElementById('overview-from')
    this._to = document.getElementById('overview-to')
  }

  bind() {
    this._buttons().forEach(btn => {
      btn.addEventListener('click', () => this._setMode(btn.dataset.mode))
    })
    ;[this._from, this._to].forEach(input => {
      input.addEventListener('change', () => {
        if (input.checkValidity())
          this._setMode('done')
      })
    })
    document.getElementById('btn-overview-period-clear')
      .addEventListener('click', () => {
        this._from.value = ''
        this._to.value = ''
        this._setMode(this.mode)
      })
  }

  /** Show only finished parts for which this lamp is lit, too, or no longer. */

  toggleRating(value) {
    if (!this._ratings.delete(value))
      this._ratings.add(value)
    this._setMode('done')
  }

  get hasPeriod() {
    return this.mode === 'done' && Boolean(this._from.value || this._to.value)
  }

  /** Whether a part of a task passes the filter. */

  matches(entry, key) {
    if (this.mode === 'all')
      return true
    if (this.mode === 'open')
      return !isWorked(entry, key)
    return isWorked(entry, key)
      && (!this._ratings.size || [...this._ratings].some(lamp => isLit(lamp, entry.ratings[key])))
      && this._inPeriod(partDate(entry, key))
  }

  _inPeriod(date) {
    const from = this._from.value
    const to = this._to.value
    if (!from && !to)
      return true
    return Boolean(date) && (!from || date >= from) && (!to || date <= to)
  }

  _setMode(mode) {
    this.mode = mode
    if (mode !== 'done')
      this._ratings.clear()
    this.bar.querySelectorAll('[data-rating]').forEach(btn => {
      const isActive = this._ratings.has(Number(btn.dataset.rating))
      btn.classList.toggle('active', isActive)
      btn.setAttribute('aria-pressed', String(isActive))
    })
    this._buttons().forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === mode)
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === mode))
    })
    this.bar.classList.toggle('no-period', mode !== 'done')
    this._onChange()
  }

  _buttons() {
    return this.bar.querySelectorAll('[data-mode]')
  }

}
