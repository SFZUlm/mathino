import { baseOf } from './task-kind.js'
import { formatDate, t } from './i18n.js'
import { make } from './dom.js'

const MAX_TEXT = 300
const LAST = 'mathino:wish-to'

/** Tell a teacher that one would like to look at a task more closely. */

export class WishDialog {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Wishes} wishes - Sends the wish or takes it back.
   */

  constructor(app, wishes) {
    this.app = app
    this._wishes = wishes
    this._overlay = make('div', 'dialog-overlay wish-overlay')
    this._body = make('div', 'dialog wish-dialog')
    this._body.setAttribute('role', 'dialog')
    this._body.setAttribute('aria-modal', 'true')
    this._overlay.append(this._body)
    this._overlay.addEventListener('pointerdown', evt => {
      if (evt.target === this._overlay)
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  async open(slug, path) {
    let people
    try {
      people = await this._wishes.recipients(slug)
    }
    catch (err) {
      this.app.toast.error(err.message)
      return
    }
    const sent = this._wishes.sentFor(slug, path)
    const title = t('Look at {task} more closely', { task: baseOf(path) })
    this._body.setAttribute('aria-label', title)
    const header = make('div', 'dialog-header')
    const close = make('button', 'icon-btn')
    close.title = t('Close')
    close.append(make('span', 'material-symbols-outlined', 'close'))
    close.addEventListener('click', () => this.close())
    header.append(make('span', '', title), close)
    const content = make('div', 'settings-body')
    content.append(...people.length ? this._form(slug, path, people, sent)
      : [make('p', '', t('There is nobody yet who can get your wish. Your teacher has to log in to MATHINO once.'))])
    this._body.replaceChildren(header, content)
    this._overlay.classList.add('visible')
    content.querySelector('textarea')?.focus()
  }

  _form(slug, path, people, sent) {
    const to = make('select', 'form-input')
    to.setAttribute('aria-label', t('To'))
    to.append(...people.map(({ name, username }) => {
      const option = make('option', '', name)
      option.value = username
      return option
    }))
    const last = localStorage.getItem(LAST)
    if (people.some(({ username }) => username === last))
      to.value = last
    const text = make('textarea', 'form-input')
    Object.assign(text, { maxLength: MAX_TEXT, placeholder: t('For example: part b, I do not understand the second step'), rows: 3 })
    text.setAttribute('aria-label', t('What about? (optional)'))
    text.value = sent ? sent.text : ''
    const buttons = make('div', 'dialog-actions wish-actions')
    const add = (className, label, onClick) => {
      const button = make('button', 'btn ' + className, label)
      button.addEventListener('click', () => this._run(button, onClick))
      buttons.append(button)
    }
    if (sent)
      add('btn-secondary', t('Take back'), () => this._wishes.remove(sent.id))
    add('btn-primary', sent ? t('Send again') : t('Send'), async () => {
      await this._wishes.send({ bucket: slug, task: path, text: text.value, to: to.value })
      localStorage.setItem(LAST, to.value)
      this.app.toast.success(t('Sent to {name}.', { name: to.selectedOptions[0].textContent }))
    })
    return [
      ...sent ? [make('p', 'settings-result', t('You sent this wish to {name} on {date}.', { date: formatDate(sent.created), name: sent.name }))] : [],
      make('h3', 'form-label', t('To')), to,
      make('h3', 'form-label', t('What about? (optional)')), text,
      make('p', 'settings-hint', t('This is not anonymous: the person you choose sees your name. MATHINO does not show it to anybody else.')),
      buttons,
    ]
  }

  async _run(button, onClick) {
    button.disabled = true
    try {
      await onClick()
      this.close()
    }
    catch (err) {
      this.app.toast.error(err.message)
    }
    button.disabled = false
  }

}
