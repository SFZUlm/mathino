import { make } from './dom.js'
import { isPdf } from './simulation.js'
import { shownName } from './task-kind.js'
import { t } from './i18n.js'

const MINUTE_MS = 60000

/** A suggestion that is seldom wrong: tomorrow morning. */

const HOUR = 8

/** `2027-01-12T08:00` in the time of the user, as the input needs it. */

const forInput = date => new Date(date - date.getTimezoneOffset() * MINUTE_MS).toISOString().slice(0, 16)

const tomorrow = () => {
  const date = new Date()
  date.setDate(date.getDate() + 1)
  date.setHours(HOUR, 0, 0, 0)
  return date
}

/** A time as people write it, e.g. `Di., 12.01.2027, 08:00`. */

export const timeText = date => date.toLocaleString(document.documentElement.lang || [], {
  day: '2-digit', hour: '2-digit', minute: '2-digit', month: '2-digit', weekday: 'short', year: 'numeric',
})

/** Asks from when on students may see a solution. */

export class ReleaseDialog {

  constructor() {
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog release-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._overlay.append(this._dialog)
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  /**
   * @param {string} path - Path of the solution or PDF file.
   * @param {Date|null} until - Time that was set before.
   * @param {function(Date|null): Promise} onSave - Gets the new time, or null for at once.
   */

  open(path, until, onSave) {
    const name = shownName(path.split('/').pop())
    const title = isPdf(path) ? t('Lock the PDF file until a time') : t('Lock the solution until a time')
    this._dialog.setAttribute('aria-label', title)
    const header = make('div', 'dialog-header')
    header.append(make('span', '', title))
    const input = make('input', 'form-input')
    Object.assign(input, { min: forInput(new Date()), required: true, type: 'datetime-local', value: forInput(until || tomorrow()) })
    input.setAttribute('aria-label', t('Open from'))
    const hint = make('p', 'settings-hint error-hint')
    const body = make('div', 'settings-body')
    body.append(
      make('p', 'settings-hint', isPdf(path) ? t('Until then students do not see “{name}”. Teachers can open it at any time.', { name }) : t('Until then students see that there is a solution, but they cannot open “{name}”. Teachers can open it at any time.', { name })),
      make('h4', 'form-label', t('Open from')), input, hint,
    )
    const row = make('div', 'dialog-actions')
    const add = (text, look, onClick) => {
      const button = make('button', 'btn ' + look, text)
      button.addEventListener('click', onClick)
      row.append(button)
    }
    const save = async time => {
      try {
        await onSave(time)
        this.close()
      }
      catch (err) {
        hint.textContent = err.message
      }
    }
    if (until)
      add(t('Open now'), 'btn-secondary', () => save(null))
    add(t('Cancel'), 'btn-secondary', () => this.close())
    add(t('Lock'), 'btn-primary', () => {
      const time = new Date(input.value)
      if (time > new Date())
        save(time)
      else
        hint.textContent = t('Please choose a time that is still to come.')
    })
    this._dialog.replaceChildren(header, body, row)
    this._overlay.classList.add('visible')
    input.focus()
  }

}
