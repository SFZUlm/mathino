import { make } from './dom.js'
import { t } from './i18n.js'

/**
 * Warns before the dates or all own entries of a task are deleted.
 */

export class OverviewReset {

  constructor() {
    this._overlay = make('div', 'dialog-overlay', '')
    this._title = make('div', 'dialog-header', '')
    this._text = make('p', '', '')
    this._cancel = this._button('btn btn-secondary', t('Cancel'), () => this.close())
    const dialog = make('div', 'dialog reset-dialog', '')
    dialog.setAttribute('role', 'alertdialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', t('Reset'))
    const actions = make('div', 'dialog-actions', '')
    actions.append(
      this._cancel,
      this._button('btn btn-danger', t('Delete dates only'), () => this._choose('dates')),
      this._button('btn btn-danger', t('Delete everything'), () => this._choose('all')),
    )
    dialog.append(
      this._title, this._text,
      make('p', 'reset-warning', t('This cannot be undone.')),
      actions,
    )
    this._overlay.append(dialog)
    this._overlay.addEventListener('click', evt => {
      if (evt.target === this._overlay)
        this.close()
    })
    this._overlay.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
  }

  _button(className, text, onClick) {
    const button = make('button', className, text)
    button.addEventListener('click', onClick)
    return button
  }

  /**
   * Ask what to delete. Nothing happens before the user chose it.
   * @param {string} name - Name of the task.
   * @param {Function} onReset - Called with `dates` or `all`.
   */

  open(name, onReset) {
    this._onReset = onReset
    this._title.textContent = t('Reset {name}?', { name })
    this._text.textContent = t('“Delete dates only” keeps your traffic lights. “Delete everything” removes them, too; then all parts of this task are open again.')
    this._overlay.classList.add('visible')
    this._cancel.focus()
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  _choose(what) {
    this.close()
    this._onReset(what)
  }

}
