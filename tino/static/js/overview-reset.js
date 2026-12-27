const make = (tag, className, text) => {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}

/**
 * Warns before the dates or all own entries of a task are deleted.
 */

export class OverviewReset {

  constructor() {
    this._overlay = make('div', 'dialog-overlay', '')
    this._title = make('div', 'dialog-header', '')
    this._text = make('p', '', '')
    this._cancel = this._button('btn btn-secondary', 'Abbrechen', () => this.close())
    const dialog = make('div', 'dialog reset-dialog', '')
    dialog.setAttribute('role', 'alertdialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', 'Zurücksetzen')
    const actions = make('div', 'dialog-actions', '')
    actions.append(
      this._cancel,
      this._button('btn btn-danger', 'Nur Datum löschen', () => this._choose('dates')),
      this._button('btn btn-danger', 'Alles löschen', () => this._choose('all')),
    )
    dialog.append(
      this._title, this._text,
      make('p', 'reset-warning', 'Das lässt sich nicht rückgängig machen.'),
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
    this._title.textContent = name + ' zurücksetzen?'
    this._text.textContent = '„Nur Datum löschen“ behält deine Ampeln. „Alles löschen“ entfernt '
      + 'auch die Ampeln, danach sind alle Teile dieser Aufgabe wieder offen.'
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
