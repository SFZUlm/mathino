import { SOLUTION, TASK, kindOf, pathForKind } from './task-kind.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const folderOf = path => path.split('/').slice(0, -1).join('/')

/**
 * Several files of one folder that are marked in the tree (click with the Ctrl or
 * Shift key, or a long press), to move or delete them together.
 */

export class TreeSelection {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._slug = null
    this._paths = new Set()
    this._last = null
    this._bar = make('div', 'selection-bar')
    this._bar.hidden = true
    this._bar.setAttribute('role', 'status')
  }

  bind() {
    this.app.els.fileTree.after(this._bar)
    document.addEventListener('keydown', evt => {
      if (!this._paths.size || evt.target.closest('input, textarea, select, [contenteditable=true], .cm-editor')
        || document.querySelector('.dialog-overlay.visible'))
        return
      if (evt.key === 'Escape')
        this.clear()
      else if (evt.key === 'Delete') {
        evt.preventDefault()
        this.app.fileTree.actions.trash(this._slug, this.all)
      }
    })
  }

  get size() {
    return this._paths.size
  }

  has(slug, path) {
    return this._slug === slug && this._paths.has(path)
  }

  /** Marked files; a hidden solution belongs to its task. */

  get all() {
    const files = this.app.fileTree.filesOf(this._slug)
    const solutions = [...this._paths].filter(path => kindOf(path) === TASK)
      .map(path => pathForKind(path, SOLUTION)).filter(path => files.has(path))
    return [...new Set([...this._paths, ...solutions])]
  }

  /** Mark a file or not any more. In another folder this starts anew. */

  toggle(slug, path) {
    if (this._slug !== slug || !this._paths.size || folderOf(path) !== folderOf(this._last))
      this._paths.clear()
    this._slug = slug
    this._last = path
    if (!this._paths.delete(path))
      this._paths.add(path)
    this._show()
  }

  /** A file was clicked without a key: a range can begin there. */

  startAt(slug, path) {
    this.clear()
    this._slug = slug
    this._last = path
  }

  /**
   * Mark everything from the file clicked last, or else the open one, to this one,
   * as it is in the list. The beginning stays, so the range can be changed.
   */

  extend(slug, path) {
    if (!this._last && slug === this.app.bucket)
      Object.assign(this, { _last: this.app.currentFile, _slug: slug })
    const rows = this._rowsBeside(slug, path)
    const from = this._slug === slug ? rows.indexOf(this._last) : -1
    if (from < 0) {
      this.toggle(slug, path)
      return
    }
    const ends = [from, rows.indexOf(path)].sort((one, two) => one - two)
    this._paths = new Set(rows.slice(ends[0], ends[1] + 1))
    this._show()
  }

  _rowsBeside(slug, path) {
    const row = this.app.els.fileTree
      .querySelector(`[data-bucket="${CSS.escape(slug)}"] [data-file="${CSS.escape(path)}"]`)
    return row ? [...row.parentElement.children].filter(({ dataset }) => dataset.file).map(({ dataset }) => dataset.file) : []
  }

  clear() {
    if (!this._paths.size)
      return
    this._paths.clear()
    this._show()
  }

  /** The files of a bucket changed: forget those that are gone. */

  prune(slug) {
    if (slug !== this._slug || !this._paths.size)
      return
    const files = this.app.fileTree.filesOf(slug)
    this._paths = new Set([...this._paths].filter(path => files.has(path)))
    this._showBar()
  }

  mark(item, slug) {
    const isMarked = this.has(slug, item.dataset.file)
    item.classList.toggle('selected', isMarked)
    if (isMarked)
      item.setAttribute('aria-selected', 'true')
    else
      item.removeAttribute('aria-selected')
  }

  _show() {
    this.app.els.fileTree.querySelectorAll('.file-item')
      .forEach(item => this.mark(item, item.closest('.bucket-root').dataset.bucket))
    this._showBar()
  }

  _showBar() {
    const { size } = this._paths
    this._bar.hidden = !size
    if (!size)
      return
    const button = (icon, title, onClick) => {
      const el = make('button', 'icon-btn')
      el.title = title
      el.setAttribute('aria-label', title)
      el.append(make('span', 'material-symbols-outlined', icon))
      el.addEventListener('click', onClick)
      return el
    }
    this._bar.replaceChildren(
      make('span', '', size === 1 ? t('1 file marked') : t('{count} files marked', { count: size })),
      button('delete', t('Into the trash'), () => this.app.fileTree.actions.trash(this._slug, this.all)),
      button('close', t('Mark none'), () => this.clear()),
    )
  }

}
