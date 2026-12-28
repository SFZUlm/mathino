import { Popup } from './popup.js'
import { IMAGE_DIR } from './image-manager.js'
import { MATERIAL_DIR } from './simulation.js'
import { make } from './dom.js'
import { t } from './i18n.js'

/**
 * The "New" dropdown menu in the file-explorer header. Offers creating a file,
 * a folder, a bucket from a template or a file from a Word document, delegating to the existing actions.
 */

export class TreeNewMenu {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._btn = document.getElementById('btn-tree-new')
    this._menu = document.getElementById('tree-new-menu')
    this._targets = new Popup('file-menu new-target')
  }

  /** Bind the toggle button, item clicks, and outside-click / Escape dismissal. */

  bind() {
    this._btn.addEventListener('click', evt => {
      evt.stopPropagation()
      this._toggle()
    })
    this._menu.addEventListener('click', evt => {
      const item = evt.target.closest('.tree-new-item')
      if (!item)
        return
      this._close()
      this._chooseTarget(item.dataset.action)
    })
    document.addEventListener('click', () => this._close())
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this._close()
    })
  }

  _toggle() {
    const willOpen = this._menu.classList.contains('hidden')
    this._menu.classList.toggle('hidden', !willOpen)
    this._btn.setAttribute('aria-expanded', String(willOpen))
  }

  _close() {
    if (this._menu.classList.contains('hidden'))
      return
    this._menu.classList.add('hidden')
    this._btn.setAttribute('aria-expanded', 'false')
  }

  /** New things go to the marked bucket; with several of them the user is asked. */

  _chooseTarget(action) {
    const { fileTree } = this.app
    const slugs = this.app.shownBuckets.filter(slug => fileTree.canEdit(slug))
    const run = slug => fileTree.runIn(slug, () => this._run(action))
    if (action === 'template')
      this._run(action)
    else if (slugs.length > 1) {
      this._targets.fill(make('div', 'file-menu-label', t('In which bucket?')), ...slugs.map(slug => {
        const item = make('button', 'tree-new-item')
        item.append(make('span', 'material-symbols-outlined', 'database'), this.app.bucketDisplayName(slug))
        item.addEventListener('click', () => {
          this._targets.close()
          run(slug)
        })
        return item
      }))
      this._targets.show(this._btn)
    }
    else
      run(slugs[0] || this.app.bucket)
  }

  /** Folder of the opened file: a new one most likely belongs beside it. */

  get _folder() {
    const { currentFile, viewPanes } = this.app
    const folder = currentFile && (viewPanes.hasFile || viewPanes.isEditorMode) ? currentFile.split('/').slice(0, -1).join('/') : ''
    return [IMAGE_DIR, MATERIAL_DIR].includes(folder) ? '' : folder
  }

  _run(action) {
    if (action === 'file')
      this.app.editor.createNewFile(this._folder)
    else if (action === 'folder')
      this.app.fileTree.actions.createFolder()
    else if (action === 'template')
      this.app.templatePicker.open()
    else if (action === 'word')
      this.app.wordImport.choose()
  }

}
