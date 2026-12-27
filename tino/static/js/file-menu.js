import { CONTENT, SOLUTION, TASK, kindOf } from './task-kind.js'
import { t } from './i18n.js'

const KINDS = [
  { kind: TASK, text: t('Task (-A)') },
  { kind: SOLUTION, text: t('Solution (-L)') },
  { kind: CONTENT, text: t('Content') },
]

/** Smallest distance to the edge of the page. */

const MARGIN = 8

/**
 * The small edit menu of a Typst file in the tree: rename it or choose whether
 * it is a task, a solution or other content.
 */

export class FileMenu {

  constructor() {
    this._menu = document.createElement('div')
    this._menu.className = 'tree-new-menu file-menu hidden'
    this._menu.setAttribute('role', 'menu')
    document.body.append(this._menu)
    document.addEventListener('pointerdown', evt => {
      if (!this._menu.contains(evt.target))
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    window.addEventListener('blur', () => this.close())
    document.getElementById('file-tree').addEventListener('scroll', () => this.close())
  }

  /**
   * @param {HTMLElement} button - The menu opens below it.
   * @param {string} path - Path of the file.
   * @param {{ onKind: Function, onRename: Function }} actions - What the items do.
   */

  open(button, path, { onKind, onRename }) {
    const label = document.createElement('div')
    label.className = 'file-menu-label'
    label.textContent = t('This file is')
    const current = kindOf(path)
    this._menu.replaceChildren(
      this._item('edit', t('Rename…'), onRename),
      label,
      ...KINDS.map(({ kind, text }) => {
        const isCurrent = kind === current
        const item = this._item(
          isCurrent ? 'radio_button_checked' : 'radio_button_unchecked', text,
          () => isCurrent || onKind(kind),
        )
        item.setAttribute('role', 'menuitemradio')
        item.setAttribute('aria-checked', String(isCurrent))
        return item
      }),
    )
    this._menu.classList.remove('hidden')
    this._place(button.getBoundingClientRect())
    this._menu.firstElementChild.focus()
  }

  close() {
    this._menu.classList.add('hidden')
  }

  _item(icon, text, onClick) {
    const item = document.createElement('button')
    item.className = 'tree-new-item'
    item.setAttribute('role', 'menuitem')
    const symbol = document.createElement('span')
    symbol.className = 'material-symbols-outlined'
    symbol.textContent = icon
    item.append(symbol, text)
    item.addEventListener('click', () => {
      this.close()
      onClick()
    })
    return item
  }

  /** Below the button, or above it if there is no space left. */

  _place(anchor) {
    const { height, width } = this._menu.getBoundingClientRect()
    const left = Math.min(anchor.left, window.innerWidth - width - MARGIN)
    const top = anchor.bottom + height + MARGIN > window.innerHeight
      ? anchor.top - height : anchor.bottom
    Object.assign(this._menu.style, { left: left + 'px', top: Math.max(MARGIN, top) + 'px' })
  }

}
