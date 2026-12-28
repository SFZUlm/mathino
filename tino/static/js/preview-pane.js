import { PreviewZoom } from './preview-zoom.js'
import { SINGLE_ITEM } from './constants.js'
import { followLink, isPdf, isSimulation, pdfUrl, simulationFrame } from './simulation.js'
import { cropPage } from './page-crop.js'
import { pdfPages } from './pdf-pages.js'
import { isPdfContent } from './task-kind.js'
import { personal } from './personal-settings.js'
import { timeText } from './release-dialog.js'
import { t } from './i18n.js'

const TYPST = '.typ'

/**
 * One preview window: shows a compiled file and has its own zoom and PDF button.
 */

export class PreviewPane {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {HTMLElement} root - The window's panel.
   */

  constructor(app, root) {
    this.app = app
    this.root = root
    this._page = root.querySelector('.preview-page')
    this._pdf = root.querySelector('.btn-pdf')
    this._wish = root.querySelector('.btn-wish')
    this._name = root.querySelector('.preview-name')
    this._label = root.querySelector('.preview-label')
    this._zoom = new PreviewZoom(root)

    /** What is shown now: `{ slug, path }` or null. */

    this._file = null
    this._isEmpty = true
  }

  bind() {
    this._zoom.bind()
    this._page.addEventListener('click', evt => followLink(this.app, this._file, evt))
    this._pdf.addEventListener('click', () => this._downloadPdf())
    this._wish.addEventListener('click', () => this.app.wishes.openDialog(this._file.slug, this._file.path))
  }

  setLabel(text) {
    this._label.textContent = text
  }

  /** Beside another preview the page is fitted to the smaller width. */

  setSplit(isSplit) {
    this._zoom.setSplit(isSplit)
  }

  /** Show a file, unless it is there already; `force` compiles it again. */

  async show(file, force) {
    const isSame = file && this._file && !this._isEmpty
      && file.slug === this._file.slug && file.path === this._file.path
      && (file.query || '') === (this._file.query || '')
    if (isSame && !force)
      return
    this._file = file
    this._isEmpty = false
    this._renderGen = (this._renderGen || 0) + SINGLE_ITEM
    const isTyp = Boolean(file && file.path.endsWith(TYPST))
    this._showSimulation(file && isSimulation(file.path) ? file : null)
    this._pdf.classList.toggle('hidden', Boolean(file && this.app.fileTree.lockedUntil(file.slug, file.path)) || !isTyp && !(file && isPdf(file.path)))
    this._wish.classList.toggle('hidden', !isTyp && !(file && isPdfContent(file.path)))
    this.markWish()
    this._name.textContent = file ? file.path.split('/').pop().replace(/\.(?:typ|html|pdf)$/u, '') : ''
    this._name.title = file ? this.app.bucketDisplayName(file.slug) + ': ' + file.path : ''
    const until = isTyp && this.app.fileTree.lockedUntil(file.slug, file.path)
    if (until)
      this._message(t('Locked until {time}', { time: timeText(until) }))
    else if (isTyp)
      await this._fill(!isSame, async () => PreviewPane._drawn((await this.app.api.compile(file.slug, file.path)).pages))
    else if (file && isPdf(file.path))
      await this._fill(!isSame, async () => pdfPages(file, await this.app.api.pdfPages(file.slug, file.path)))
    else if (this._frame)
      this._page.replaceChildren()
    else
      this._message(file
        ? t('No preview available for this file.') : t('Click a file on the left to see it here.'))
  }

  /**
   * Empty a hidden window: pages of both windows share the ids of their SVG
   * definitions, which must not be looked up in an invisible page.
   */

  clear() {
    if (this._isEmpty)
      return
    this._renderGen += SINGLE_ITEM
    this._isEmpty = true
    this._page.replaceChildren()
    this._showSimulation(null)
  }

  /** A simulation fills the whole window instead of a page; null for none. */

  _showSimulation(file) {
    this._frame?.remove()
    this._frame = file ? simulationFrame(file) : null
    this.root.classList.toggle('has-simulation', Boolean(file))
    if (file)
      this._page.parentElement.append(this._frame)
  }

  _message(text) {
    const hint = document.createElement('p')
    hint.className = 'preview-empty'
    hint.textContent = text
    this._page.replaceChildren(hint)
  }

  /** Show whether the user already wished to look at this file more closely. */

  markWish() {
    const isSent = Boolean(this._file && this.app.wishes.sentFor(this._file.slug, this._file.path))
    this._wish.classList.toggle('active', isSent)
    this._wish.title = isSent
      ? t('You would like to look at this task more closely') : t('Tell a teacher that you would like to look at this task more closely')
  }

  /** Other margins were chosen. */

  recrop() {
    this._page.querySelectorAll('.preview-svg-page > svg').forEach(cropPage)
  }

  /** Get the pages via the API and show them. */

  async _fill(isNew, getPages) {
    const gen = this._renderGen
    try {
      const pages = await getPages()
      if (gen !== this._renderGen)
        return
      PreviewPane._renderPages(this._page, pages)
      if (isNew)
        this._zoom.toTop()
      this._zoom.refit()
    }
    catch (err) {
      if (gen === this._renderGen)
        this._renderError(this._page, err)
    }
  }

  /** Render the diagnostics, or the raw error text if there are none. */

  _renderError(preview, err) {
    const diagnostics = err.diagnostics || []
    if (diagnostics.length)
      preview.replaceChildren(this._renderDiagnostics(diagnostics))
    else
      preview.replaceChildren(PreviewPane._renderRawError(t(err.message)))
  }

  /** Build the list of diagnostics. */

  _renderDiagnostics(diagnostics) {
    const list = document.createElement('div')
    list.className = 'preview-errors'
    diagnostics.forEach(diag => list.appendChild(this._renderDiagnostic(diag)))
    return list
  }

  /** Build one diagnostic entry clickable only when it has a location. */

  _renderDiagnostic(diag) {
    const item = document.createElement(diag.file ? 'button' : 'div')
    item.className = `preview-error-item preview-error-${diag.severity}`
    item.appendChild(PreviewPane._span('preview-error-message', diag.message))
    if (diag.file)
      this._makeClickable(item, diag)
    return item
  }

  /** Wire the entry to jump to its location on click. */

  _makeClickable(item, diag) {
    const loc = `${diag.file}:${diag.line}:${diag.column}`
    item.appendChild(PreviewPane._span('preview-error-loc', loc))
    item.type = 'button'
    item.addEventListener('click', () => this._jumpToDiagnostic(diag))
  }

  /** Open the diagnostic's file and move the caret to its position. */

  async _jumpToDiagnostic(diag) {
    await this.app.fileTree.openIn(this._file.slug, diag.file)

    // Typst can report column 0; setCursor is 1-based.
    this.app.els.editor.setCursor(diag.line, Math.max(SINGLE_ITEM, diag.column))
  }

  /** Create a span with a class and text content. */

  static _span(className, text) {
    const span = document.createElement('span')
    span.className = className
    span.textContent = text
    return span
  }

  /** Fallback when there are no structured diagnostics. */

  static _renderRawError(message) {
    const pre = document.createElement('pre')
    pre.className = 'preview-error'
    pre.textContent = message
    return pre
  }

  /** Make elements of compiled pages. */

  static _drawn(pages) {
    const box = document.createElement('div')
    return pages.map(svg => {
      box.innerHTML = svg
      return box.firstElementChild
    })
  }

  /** Put all SVG pages together off-DOM and swap them in with a single reflow. */

  static _renderPages(preview, pages) {
    const fragment = document.createDocumentFragment()
    pages.forEach(svg => {
      const page = document.createElement('div')
      page.className = 'preview-svg-page'
      page.append(svg)
      cropPage(page.firstElementChild)
      fragment.appendChild(page)
    })
    preview.replaceChildren(fragment)
  }

  /** Download the shown .typ file compiled to PDF, or the PDF file itself. */

  _downloadPdf() {
    if (!this._file)
      return
    const path = this._file.path.split('/').map(encodeURIComponent).join('/')
    const link = document.createElement('a')
    link.href = isPdf(this._file.path) ? pdfUrl(this._file) + '?download=true'
      : `api/buckets/${encodeURIComponent(this._file.slug)}/compile/pdf/${path}`
        + (personal.isCropped ? '?crop=' + personal.crop : '')
    link.download = ''
    link.click()
  }

}
