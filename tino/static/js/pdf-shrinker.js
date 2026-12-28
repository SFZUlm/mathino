import { formatNumber, t } from './i18n.js'
import { make } from './dom.js'

const IS_PDF = /\.pdf$/iu

/** Smaller files are uploaded as they are. */

const MIN_BYTES = 500000

/** Only this much smaller is worth a changed file. */

const MIN_GAIN = 0.9
const MAX_WORKERS = 4
const MB = 1000000
const PERCENT = 100

/** Files that are done sooner need no window. */

const PATIENCE_MS = 700

const sizeText = bytes => formatNumber((bytes / MB).toFixed(1)) + ' MB'

/** Tablets have little memory for a page. */

const isTablet = () => /iPad|iPhone/u.test(navigator.userAgent)
  || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)

/** Runs jobs on some workers; each job gets what the worker answers, or null if it fails. */

class Pool {

  constructor(onProgress) {
    this._onProgress = onProgress
    this._queue = []
    this._idle = []
    const count = Math.min(isTablet() ? 2 : MAX_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))
    this._workers = Array.from({ length: count }, () => this._worker())
  }

  _worker() {
    const worker = new Worker(new URL('./vendor/shrinknotes-worker.js', import.meta.url))
    const finish = answer => {
      const { job } = worker
      worker.job = null
      this._idle.push(worker)
      if (job)
        job.resolve(answer)
      this._next()
    }
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress')
        this._onProgress(data.id, data.frac)
      else
        finish(data.res)
    }
    worker.onerror = evt => {
      evt.preventDefault()
      finish(null)
    }
    this._idle.push(worker)
    return worker
  }

  run(raw, id) {
    return new Promise(resolve => {
      this._queue.push({ id, raw, resolve })
      this._next()
    })
  }

  _next() {
    while (this._idle.length && this._queue.length) {
      const worker = this._idle.pop()
      worker.job = this._queue.shift()
      const raw = worker.job.raw.slice()
      worker.postMessage({ id: worker.job.id, raw, strong: true }, [raw.buffer])
    }
  }

  close() {
    this._workers.forEach(worker => worker.terminate())
  }

}

/**
 * Makes PDF files with handwriting smaller before they are uploaded. Goodnotes
 * writes every stroke as hundreds of small shapes; ShrinkNotes turns them into one.
 */

export class PdfShrinker {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog pdf-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._dialog.setAttribute('aria-label', t('Making the PDF file smaller'))
    this._overlay.append(this._dialog)
    document.body.append(this._overlay)
  }

  /**
   * @param {File[]} files - All kinds of files.
   * @returns {Promise<File[]>} The same ones, with smaller PDF files; none if the user cancels.
   */

  async shrink(files) {
    const result = []
    for (const file of files) {
      const isBig = IS_PDF.test(file.name) && file.size >= MIN_BYTES
      const small = isBig ? await this._shrinkOne(file) : file
      if (!small)
        return []
      result.push(small)
    }
    return result
  }

  /** The smaller file, the same one if that is not possible or not wanted, or null to cancel. */

  async _shrinkOne(file) {
    const parts = []
    let sizes = []
    const bar = make('progress')
    bar.max = PERCENT
    const pool = new Pool((id, fraction) => {
      parts[id] = Math.max(parts[id] || 0, fraction)
      this._draw(bar, parts, sizes)
    })
    const choice = new Promise(resolve => {
      this._show(file, bar, resolve)
    })
    const patience = setTimeout(() => this._overlay.classList.add('visible'), PATIENCE_MS)
    try {
      return await Promise.race([choice, this._convert(file, pool, evt => {
        if (evt.type === 'plan')
          sizes = evt.streams
        else if ('id' in evt)
          parts[evt.id] = 1
        this._draw(bar, parts, sizes)
      })])
    }
    catch {
      this.app.toast.info(t('“{name}” could not be made smaller and is uploaded as it is.', { name: file.name }))
      return file
    }
    finally {
      clearTimeout(patience)
      pool.close()
      this._overlay.classList.remove('visible')
    }
  }

  async _convert(file, pool, onEvent) {
    const { shrinkPdf } = await import('./vendor/shrinknotes.js')
    const { bytes, totals } = await shrinkPdf(new Uint8Array(await file.arrayBuffer()), (raw, id) => pool.run(raw, id), onEvent)
    if (!totals.replaced || bytes.length > file.size * MIN_GAIN)
      return file
    this.app.toast.success(t('“{name}”: {before} → {after}', { after: sizeText(bytes.length), before: sizeText(file.size), name: file.name }))
    return new File([bytes], file.name, { type: 'application/pdf' })
  }

  _draw(bar, parts, sizes) {
    const all = sizes.reduce((sum, size) => sum + size, 0)
    if (all)
      bar.value = PERCENT * sizes.reduce((sum, size, id) => sum + size * (parts[id] || 0), 0) / all
  }

  _show(file, bar, resolve) {
    const header = make('div', 'dialog-header')
    header.append(make('span', '', t('Making the PDF file smaller')))
    const body = make('div', 'settings-body')
    body.append(make('p', '', t('MATHINO makes “{name}” ({size}) smaller before it is uploaded. That happens on this device and can take a minute with a long notebook.',
      { name: file.name, size: sizeText(file.size) })), bar)
    const row = make('div', 'dialog-actions')
    const add = (text, value) => {
      const button = make('button', 'btn btn-secondary', text)
      button.addEventListener('click', () => resolve(value))
      row.append(button)
    }
    add(t('Cancel'), null)
    add(t('Upload the original'), file)
    this._dialog.replaceChildren(header, body, row)
  }

}
