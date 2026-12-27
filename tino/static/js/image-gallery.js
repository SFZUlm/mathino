import { IMAGE_DIR, ImageManager } from './image-manager.js'
import { BinaryPreview } from './editor-binary.js'
import { t } from './i18n.js'

const icon = name => {
  const span = document.createElement('span')
  span.className = 'material-symbols-outlined'
  span.textContent = name
  return span
}

const iconButton = (name, title, onClick) => {
  const btn = document.createElement('button')
  btn.className = 'icon-btn'
  btn.title = title
  btn.append(icon(name))
  btn.addEventListener('click', onClick)
  return btn
}

/**
 * Overview of a bucket's image folder. Takes the place of the preview, so
 * images can be dragged from here into the editor or onto another bucket.
 */

export class ImageGallery {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._slug = null
    this._workspace = document.querySelector('.workspace')
    this._grid = document.getElementById('gallery-grid')
    this._title = document.getElementById('gallery-title')
    this._viewer = document.getElementById('gallery-viewer')
    this._input = document.getElementById('gallery-input')
    this._add = document.getElementById('btn-gallery-add')
  }

  get isOpen() {
    return this._slug !== null
  }

  /** Show the images of a bucket. */

  open(slug) {
    this.app.overview.close()
    this._slug = slug
    this._shown = null
    this._workspace.classList.add('gallery-open')
    this._add.classList.toggle('hidden', !this.app.fileTree.canEdit(slug))
    this.refresh(slug)
    this.app.viewPanes.render()
  }

  /** Return to the preview. */

  close() {
    if (!this.isOpen)
      return
    this._slug = null
    this._workspace.classList.remove('gallery-open')
    this.app.viewPanes.render()
  }

  /** Re-render if the images of the shown bucket changed. */

  refresh(slug) {
    if (slug !== this._slug)
      return
    const images = ImageManager.filter(this.app.fileTree.filesOf(slug))
    const signature = JSON.stringify(images)
    if (signature === this._shown)
      return
    this._shown = signature
    this._title.textContent = `${t('Images')} – ${this.app.bucketDisplayName(slug)} (${images.length})`
    this._grid.replaceChildren(...images.map(path => this._card(slug, path)))
    if (!images.length)
      this._grid.append(this._emptyHint(slug))
  }

  _emptyHint(slug) {
    const hint = document.createElement('p')
    hint.className = 'preview-empty'
    hint.textContent = this.app.fileTree.canEdit(slug)
      ? t('No images yet. Drop some here.') : t('No images yet.')
    return hint
  }

  _card(slug, path) {
    const name = path.slice(IMAGE_DIR.length + '/'.length)
    const card = document.createElement('div')
    card.className = 'gallery-card'
    card.dataset.file = path
    card.draggable = true

    /* No button: Firefox would not let the card be dragged by it. */

    const thumb = document.createElement('div')
    thumb.className = 'gallery-thumb'
    thumb.tabIndex = 0
    thumb.setAttribute('role', 'button')
    thumb.title = name
    const img = document.createElement('img')
    Object.assign(img, {
      alt: name, draggable: false, loading: 'lazy', src: ImageManager.url(slug, path),
    })
    thumb.append(img)
    thumb.addEventListener('click', () => this._enlarge(slug, path, name))
    thumb.addEventListener('keydown', evt => {
      if (['Enter', ' '].includes(evt.key)) {
        evt.preventDefault()
        this._enlarge(slug, path, name)
      }
    })
    const caption = document.createElement('span')
    caption.className = 'gallery-name'
    caption.textContent = name
    const footer = document.createElement('div')
    footer.className = 'gallery-footer'
    footer.append(caption, ...this._actions(slug, path))
    card.append(thumb, footer)
    return card
  }

  _actions(slug, path) {
    const actions = [iconButton('add_photo_alternate', t('Insert into document'), () => {
      this.app.images.insert(slug, path, this.app.els.editor.selection.from)
    })]
    if (this.app.fileTree.canEdit(slug))
      actions.push(iconButton('delete', t('Delete'), () => this._delete(slug, path)))
    return actions
  }

  async _delete(slug, path) {
    const usage = await this.app.images.usageWarning(slug, path)
    // eslint-disable-next-line no-alert
    if (!confirm(t('Delete "{name}"?', { name: path }) + usage))
      return
    if (slug === this.app.bucket)
      this.app.editor.closeTab(path)
    await this.app.api.deleteFile(slug, path)
    await this.app.fileTree.reloadBuckets([slug])
  }

  _enlarge(slug, path, name) {
    const img = this._viewer.querySelector('img')
    img.src = ImageManager.url(slug, path)
    img.alt = name
    this._viewer.querySelector('p').textContent = name
    this._viewer.showModal()
  }

  /** Bind the panel's buttons and drag-and-drop. */

  bind() {
    document.getElementById('btn-gallery-close')
      .addEventListener('click', () => this.close())
    this._viewer.addEventListener('click', () => this._viewer.close())
    this._add.addEventListener('click', () => this._input.click())
    this._input.addEventListener('change', () => {
      this._store([...this._input.files])
      this._input.value = ''
    })
    this._bindDrag(document.getElementById('gallery-panel'))
  }

  _bindDrag(panel) {
    panel.addEventListener('dragstart', evt => {
      const card = evt.target.closest('.gallery-card')
      if (card)
        this.app.fileTree.drag.start(evt, this._slug, card.dataset.file, 'file')
    })
    panel.addEventListener('dragover', evt => {
      const { types } = evt.dataTransfer
      if (!this.app.fileTree.canEdit(this._slug)
        || !(types.includes('Files') || types.includes('text/x-tino-path')))
        return
      evt.preventDefault()
      evt.dataTransfer.dropEffect = types.includes('Files') ? 'copy' : 'move'
      panel.classList.add('drop-active')
    })
    panel.addEventListener('dragleave', evt => {
      if (!panel.contains(evt.relatedTarget))
        panel.classList.remove('drop-active')
    })
    panel.addEventListener('drop', evt => {
      evt.preventDefault()
      panel.classList.remove('drop-active')
      this._onDrop(evt)
    })
  }

  _onDrop(evt) {
    if (!this.app.fileTree.canEdit(this._slug))
      return
    const path = evt.dataTransfer.getData('text/x-tino-path')
    if (!path)
      this._store([...evt.dataTransfer.files])
    else if (BinaryPreview.isImage(path))
      this.app.fileTree.drag.move(path, 'file', this._slug, IMAGE_DIR)
  }

  async _store(files) {
    const images = files.filter(file => BinaryPreview.isImage(file.name))
    if (images.length < files.length)
      this.app.toast.error(t('Only PNG, JPG, GIF, SVG and WebP images can be stored here.'))
    if (images.length)
      await this.app.images.store(this._slug, images)
  }

}
