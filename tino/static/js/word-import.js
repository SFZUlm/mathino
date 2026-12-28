import { CONTENT, SOLUTION, TASK, pathForKind, shownName } from './task-kind.js'
import { ImageManager } from './image-manager.js'
import { make, makeTick } from './dom.js'
import { t } from './i18n.js'

const WORD = /\.docx?$/iu
const OLD_WORD = /\.doc$/iu
const IS_SOLUTION = /(?:-L|[\s_-]*l(?:ö|oe)sung(?:en)?)$/iu
const IS_CONTENT = /s[ck]ript/iu
const ENDING = /-A$/u

/** What got lost, by the names the server uses. */

const NOTES = {
  boxes: count => t('Text boxes: {count}. Their text is at the end of the file, as a comment.', { count }),
  cropped: count => t('Cropped images: {count}. They are shown as a whole again.', { count }),
  drawings: count => t('Drawings, charts or shapes: {count}. Save them as an image in Word and drag them onto the bucket.', { count }),
  formulas: count => t('Old formulas (MathType or Equation 3): {count}. Please write them again.', { count }),
  header: () => t('Header and footer were left out.'),
  images: count => t('Images in a format that Typst does not know: {count}. The places are marked in red.', { count }),
  repeated: count => t('Parts with the same letter: {count}. They share a traffic light until you name them differently.', { count }),
}

export const isWord = file => WORD.test(file.name)

/** Asks for name, kind and type of a Word document, then turns it into a Typst file. */

export class WordImport {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._queue = []
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog word-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._dialog.setAttribute('aria-label', t('From a Word document'))
    this._overlay.append(this._dialog)
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this._next()
    })
    document.body.append(this._overlay)
  }

  /** Pick documents without dragging, for example on a tablet. */

  choose() {
    const slug = this.app.bucket
    if (!slug || !this.app.fileTree.canEdit(slug)) {
      this.app.toast.error(t('Choose a bucket first.'))
      return
    }
    const input = make('input')
    Object.assign(input, { accept: '.docx', multiple: true, type: 'file' })
    input.addEventListener('change', () => this.open(slug, [...input.files]))
    input.click()
  }

  /** Go through some documents one after the other. */

  open(slug, files, folder = '') {
    const old = files.filter(({ name }) => OLD_WORD.test(name))
    if (old.length)
      this.app.toast.error(t('Please save “{name}” as .docx in Word first.', { name: old[0].name }))
    this._slug = slug
    this._folder = folder
    this._queue = files.filter(file => !old.includes(file))
    this._next()
  }

  _next() {
    if (this._busy)
      return
    this._file = this._queue.shift()
    if (this._file)
      this._ask()
    else
      this._overlay.classList.remove('visible')
  }

  _show(content, actions) {
    const header = make('div', 'dialog-header')
    header.append(make('span', '', t('From a Word document')))
    const body = make('div', 'settings-body')
    body.append(...content)
    const row = make('div', 'dialog-actions')
    row.append(...actions)
    this._dialog.replaceChildren(header, body, row)
    this._overlay.classList.add('visible')
  }

  static _button(text, onClick, look = 'btn-secondary') {
    const button = make('button', 'btn ' + look, text)
    button.addEventListener('click', onClick)
    return button
  }

  static _select(label, options, value) {
    const select = make('select', 'form-input')
    select.setAttribute('aria-label', label)
    select.append(...options.map(([key, text]) => new Option(text, key, false, key === value)))
    return select
  }

  _ask() {
    const base = ImageManager.cleanFile(this._file).name.replace(WORD, '').trim()
    this._name = make('input', 'form-input')
    Object.assign(this._name, { maxLength: 100, type: 'text', value: base.replace(ENDING, '').replace(IS_SOLUTION, '') || base })
    this._name.setAttribute('aria-label', t('Name'))
    this._kind = WordImport._select(t('Kind'), [
      [TASK, t('Task (-A)')], [SOLUTION, t('Solution (-L)')], [CONTENT, t('Content')],
    ], (IS_SOLUTION.test(base) && SOLUTION) || (IS_CONTENT.test(base) && CONTENT) || TASK)
    this._topic = WordImport._select(t('Type of task'), [
      ['', t('no type')], ...this.app.topics.forBucket(this._slug).map(({ name, short }) => [short, name]),
    ], '')
    const { box, label } = makeTick(t('Take margins and font size from the Word document'), this.app.settings.word.original)
    this._original = box
    this._convert = WordImport._button(t('Convert'), () => this._run(), 'btn-primary')
    this._show([
      make('p', 'settings-hint', t('MATHINO makes a Typst file of “{name}”. The Word document itself is not kept.', { name: this._file.name })),
      make('h4', 'form-label', t('Name')), this._name,
      make('h4', 'form-label', t('Kind')), this._kind,
      make('h4', 'form-label', t('Type of task')), this._topic, label,
      make('p', 'settings-hint', t('Whoever may open the bucket sees the file at once.')),
    ], [WordImport._button(t('Cancel'), () => this._next()), this._convert])
    this._name.focus()
  }

  async _run() {
    const name = this._name.value.trim()
    if (!name) {
      this._name.focus()
      return
    }
    const path = (this._folder ? this._folder + '/' : '') + name
    if (this.app.fileTree.filesOf(this._slug).has(pathForKind(path, this._kind.value))) {
      this.app.toast.error(t('There is already a file “{name}”.', { name: shownName(pathForKind(name, this._kind.value)) }))
      return
    }
    this._busy = true
    this._convert.disabled = true
    this._convert.textContent = t('Converting…')
    try {
      const result = await this.app.api.convertWord(this._slug, { file: this._file, kind: this._kind.value, name: path, original: this._original.checked, topic: this._topic.value })
      this.app.fileTree.expandBucket(this._slug)
      await this.app.fileTree.reloadBuckets([this._slug])
      await this.app.fileTree.openIn(this._slug, result.path)
      this._report(result)
    }
    catch (err) {
      this.app.toast.error(t('The document could not be converted: {error}', { error: t(err.message) }))
      this._convert.disabled = false
      this._convert.textContent = t('Convert')
    }
    this._busy = false
  }

  /** Tell what was found and what is missing. */

  _report({ images, notes, parts, path }) {
    const content = [make('p', '', t('“{name}” is ready.', { name: shownName(path.split('/').pop()) }))]
    if (this._kind.value === TASK)
      content.push(make('p', 'settings-hint', parts
        ? t('Parts with a traffic light: {count}.', { count: parts })
        : t('No parts like a), b) were found, so the whole task has one traffic light.')))
    if (images)
      content.push(make('p', 'settings-hint', t('Images: {count}. They are in the folder “Images”.', { count: images })))
    const texts = Object.entries(notes).map(([key, count]) => NOTES[key](count))
    if (texts.length) {
      const list = make('ul', 'word-notes')
      list.append(...texts.map(text => make('li', '', text)))
      content.push(make('h4', 'form-label', t('Please check')), list)
    }
    content.push(make('p', 'settings-hint', t('Compare the result with your document once, above all the formulas.')))
    const done = WordImport._button(this._queue.length ? t('Next document') : t('Finish'), () => this._next(), 'btn-primary')
    this._show(content, [done])
    done.focus()
  }

}
