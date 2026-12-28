import { CONTENT, SOLUTION, TASK, kindOf } from './task-kind.js'
import { Popup } from './popup.js'
import { t } from './i18n.js'

const KINDS = [
  { kind: TASK, text: t('Task (-A)') },
  { kind: SOLUTION, text: t('Solution (-L)') },
  { kind: CONTENT, text: t('Content') },
]

/**
 * The small edit menu of a file in the tree: rename or lock it. For a Typst file,
 * also choose whether it is a task, a solution or other content.
 */

export class FileMenu extends Popup {

  constructor() {
    super('file-menu')
  }

  /**
   * @param {HTMLElement} button - The menu opens below it.
   * @param {string} path - Path of the file.
   * @param {{ onKind: Function|null, onRelease: Function|null, onRename: Function, onSplit: Function|undefined, onTopic: Function, releaseText: string, topic: string, topics: object[] }} actions - What the items do.
   */

  open(button, path, { onKind, onRelease, onRename, onSplit, onTopic, releaseText, topic, topics }) {
    const current = kindOf(path)
    this._menu.replaceChildren(
      this._item('edit', t('Rename…'), onRename),
      ...onSplit ? [this._item('content_cut', t('Split…'), onSplit)] : [],
      ...onRelease ? [this._item('lock_clock', releaseText, onRelease)] : [],
      ...onKind ? [
        FileMenu._label(t('This file is')),
        ...KINDS.map(({ kind, text }) => this._choice(text, kind === current, () => onKind(kind))),
      ] : [],
      ...topics.length ? [
        FileMenu._label(t('Type of task')),
        ...topics.map(item => {
          const choice = this._choice(item.name, item.short === topic, () => onTopic(item.short))
          choice.classList.add('topic-choice')
          choice.style.setProperty('--topic', item.colour)
          return choice
        }),
        this._choice(t('no type'), !topic, () => onTopic('')),
      ] : [],
    )
    this.show(button)
  }

  static _label(text) {
    const label = document.createElement('div')
    label.className = 'file-menu-label'
    label.textContent = text
    return label
  }

  /** One of several items of which one is chosen. */

  _choice(text, isCurrent, onChoose) {
    const item = this._item(
      isCurrent ? 'radio_button_checked' : 'radio_button_unchecked', text,
      () => isCurrent || onChoose(),
    )
    item.setAttribute('role', 'menuitemradio')
    item.setAttribute('aria-checked', String(isCurrent))
    return item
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

}
