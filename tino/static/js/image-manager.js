import { BinaryPreview } from './editor-binary.js'
import { bucketPath } from './git-api.js'
import { isSimulation } from './simulation.js'
import { t } from './i18n.js'

/** Folder inside every bucket that holds its images. */

export const IMAGE_DIR = 'bilder'

const PATH_TYPE = 'text/x-tino-path'

/**
 * Keeps a bucket's images in its image folder: uploads, copies between buckets,
 * and dropping images into the editor.
 */

export class ImageManager {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
  }

  /** Images in a bucket's image folder. */

  static filter(filePaths) {
    return [...filePaths].filter(
      path => path.startsWith(`${IMAGE_DIR}/`) && BinaryPreview.isImage(path),
    )
  }

  /** URL of a file's raw content. */

  static url(slug, path) {
    return `${bucketPath(slug)}/files/raw/${path.split('/').map(encodeURIComponent).join('/')}`
  }

  /** Names must survive URLs and file systems alike. */

  static cleanFile(file) {
    const name = file.name.normalize('NFC').replace(/[\\/#?%:*"<>|]/gu, '-')
    return new File([file], name, { type: file.type })
  }

  /**
   * Store images in a bucket's image folder. Never overwrites: another image of
   * the same name makes the new one get a number.
   * @returns {Promise<string[]>} Paths of the stored images.
   */

  async store(slug, files) {
    const clean = files.map(ImageManager.cleanFile)
    const { uploaded } = await this.app.api.uploadFiles(slug, clean, IMAGE_DIR, true)
    await this.app.fileTree.reloadBuckets([slug])
    return uploaded
  }

  /** Warning naming the documents that use an image, or '' if there are none. */

  async usageWarning(slug, path) {
    const name = path.split('/').pop()
    const results = await this.app.api.search(name, slug).catch(() => [])
    const docs = results
      .filter(result => result.path.endsWith('.typ') && result.snippets.length)
      .map(result => result.path)
    return docs.length ? `\n\n${t('Still used in:')} ${docs.join(', ')}` : ''
  }

  /** Whether an image can be inserted into the open document. */

  canInsert() {
    const { bucket, currentFile } = this.app
    return Boolean(bucket && currentFile && currentFile.endsWith('.typ')
      && this.app.fileTree.canEdit(bucket))
  }

  /** Insert an image of any bucket; one from another bucket is copied first. */

  async insert(slug, path, pos) {
    await this._insertStored(pos, async () => {
      if (slug === this.app.bucket)
        return [path]
      const res = await fetch(ImageManager.url(slug, path))
      if (!res.ok)
        throw new Error(t('Image not found'))
      const file = new File([await res.blob()], path.split('/').pop())
      return this.store(this.app.bucket, [file])
    })
  }

  /** Get the images into the bucket, then write their calls into the document. */

  async _insertStored(pos, getPaths) {
    if (!this.canInsert()) {
      this.app.toast.error(t('Open a Typst document first to insert images.'))
      return
    }
    const { bucket, currentFile } = this.app
    try {
      const paths = await getPaths()
      if (bucket === this.app.bucket && currentFile === this.app.currentFile)
        this._write(paths
          .map(path => `#image("/${path.replace(/["\\]/gu, '\\$&')}")`).join('\n'), pos)
    }
    catch (err) {
      this.app.toast.error(t('Could not insert image: {error}', { error: err.message }))
    }
  }

  /* Paths start at the bucket root, so they stay valid when a document moves. */

  _write(text, pos) {
    const { view } = this.app.els.editor
    const near = Math.min(pos, view.state.doc.length)

    /* Dropped into a word, go behind it instead of tearing it apart. */

    const word = view.state.wordAt(near)
    const at = word && near > word.from ? word.to : near
    const line = view.state.doc.lineAt(at)

    /* Dropped behind a text, start a new line, else a heading would swallow it. */

    const lead = at === line.to && line.text.trim() ? '\n' : ''
    const insert = lead + text
    view.dispatch({
      changes: { from: at, insert },
      scrollIntoView: true,
      selection: { anchor: at + insert.length },
    })
    view.focus()
  }

  /** Accept images dropped into the editor (from the desktop, tree or gallery). */

  bind() {
    const host = document.getElementById('editor')
    const mark = on => host.classList.toggle('image-drop', on)
    host.addEventListener('dragover', evt => {
      const internal = evt.dataTransfer.types.includes(PATH_TYPE)
      if (!internal && !evt.dataTransfer.types.includes('Files'))
        return
      evt.preventDefault()
      evt.stopPropagation()
      evt.dataTransfer.dropEffect = this.canInsert() ? 'copy' : 'none'
      mark(this.canInsert())
    }, true)
    host.addEventListener('dragleave', evt => {
      if (!host.contains(evt.relatedTarget))
        mark(false)
    }, true)
    host.addEventListener('drop', evt => {
      mark(false)
      this._onDrop(evt)
    }, true)
    ImageManager._keepPageOnMisdrop()
  }

  _onDrop(evt) {
    const path = evt.dataTransfer.getData(PATH_TYPE)
    const images = [...evt.dataTransfer.files].filter(file => BinaryPreview.isImage(file.name))

    /* Anything else, e.g. a dropped text file, stays with CodeMirror. */

    if (!path && !images.length)
      return
    evt.preventDefault()
    evt.stopPropagation()
    const { view } = this.app.els.editor
    const pos = view.posAtCoords({ x: evt.clientX, y: evt.clientY }, false)
    if (images.length)
      this._insertStored(pos, () => this.store(this.app.bucket, images))
    else if (BinaryPreview.isImage(path))
      this.insert(this.app.fileTree.drag.dragBucket, path, pos)
    else if (isSimulation(path))
      this._linkSimulation(this.app.fileTree.drag.dragBucket, path, pos)
  }

  /** Write a link to a simulation into the document. */

  _linkSimulation(slug, path, pos) {
    if (![this.app.bucket, this.app.simulations.slug].includes(slug))
      this.app.toast.error(t('Only simulations of the same bucket or those for all buckets can be linked.'))
    else if (this.canInsert())
      this._write(`#underline(link("${path.split('/').pop()}")[Simulation öffnen])`, pos)
  }

  /** A file dropped next to a target would otherwise replace the whole app. */

  static _keepPageOnMisdrop() {
    for (const type of ['dragover', 'drop'])
      window.addEventListener(type, evt => {
        if (evt.dataTransfer && evt.dataTransfer.types.includes('Files'))
          evt.preventDefault()
      })
  }

}
