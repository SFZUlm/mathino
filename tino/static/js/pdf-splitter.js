import { baseOf, isPdfContent } from './task-kind.js'
import { make, makeTick } from './dom.js'
import { pdfUrl } from './simulation.js'
import { t } from './i18n.js'

const FORBIDDEN = /[\\/#?%:*"<>|]/gu

const nameOf = path => path.split('/').pop().replace(/\.pdf$/u, '')

const iconButton = (icon, title, onClick, className = 'icon-btn') => {
  const button = make('button', className)
  button.title = title
  button.setAttribute('aria-label', title)
  button.append(make('span', 'material-symbols-outlined', icon))
  button.addEventListener('click', onClick)
  return button
}

/** Shows the pages of a PDF file as tiles, to cut it between them into several files. */

export class PdfSplitter {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog split-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._dialog.setAttribute('aria-label', t('Split the PDF file'))
    this._overlay.append(this._dialog)
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape' && !this._closeLarge())
        this.close()
    })
    document.body.append(this._overlay)
  }

  close() {
    this._overlay.classList.remove('visible')
    this._dialog.replaceChildren()
  }

  /** After an upload: a file with several pages can be split right away. */

  async offer(slug, path) {
    const { pages } = await this.app.api.pdfPages(slug, path).catch(() => ({ pages: [] }))
    if (pages.length > 1)
      this.app.toast.success(t('“{name}” has {count} pages.', { count: pages.length, name: nameOf(path) }),
        { run: () => this.open(slug, path), text: t('Split…') })
  }

  async open(slug, path) {
    try {
      const { pages, version } = await this.app.api.pdfPages(slug, path)
      if (pages.length < 2) {
        this.app.toast.info(t('This PDF file has only one page.'))
        return
      }
      this._file = { path, slug }
      this._count = pages.length
      this._tiles = pages.map((size, index) => this._tile(index + 1, size, version))
    }
    catch (err) {
      this.app.toast.error(t(err.message))
      return
    }

    /** Pages where a part begins, with what was entered for it. */

    this._parts = new Map([[1, { topic: this.app.topics.of(slug, path) }]])
    this._build()
    this._draw()
    this._overlay.classList.add('visible')
  }

  _url(number, query) {
    return pdfUrl(this._file, 'page/' + number) + '?' + query
  }

  _tile(number, [width, height], version) {
    const tile = make('div', 'split-tile')
    const page = make('button', 'split-page')
    page.title = t('Enlarge page {number}', { number })
    page.setAttribute('aria-label', page.title)
    const image = make('img')
    Object.assign(image, { alt: '', height, loading: 'lazy', src: this._url(number, 'small=true&v=' + version), width })
    page.append(image, make('span', 'split-number', String(number)))
    page.addEventListener('click', () => this._enlarge(number, version))
    tile.append(page)
    if (number > 1)
      tile.append(iconButton('content_cut', t('Cut before page {number}', { number }), () => this._cut(number), 'split-cut'))
    return tile
  }

  _build() {
    const header = make('div', 'dialog-header')
    header.append(make('span', '', t('Split the PDF file') + ' – ' + nameOf(this._file.path)), iconButton('close', t('Close'), () => this.close()))
    this._body = make('div', 'settings-body split-body')
    this._error = make('p', 'settings-hint error-hint')
    const tools = make('div', 'split-tools')
    this._all = make('button', 'btn btn-secondary btn-small')
    this._all.addEventListener('click', () => this._cutAll())
    tools.append(make('p', 'settings-hint', t('The scissors begin a new part. Each part becomes a PDF file of its own. A click on a page enlarges it.')), this._all)
    this._sections = make('div', '')
    this._body.append(tools, this._sections)
    const { box, label } = makeTick(t('Keep the whole file, too'), false)
    this._keep = box
    const cancel = make('button', 'btn btn-secondary', t('Cancel'))
    cancel.addEventListener('click', () => this.close())
    this._save = make('button', 'btn btn-primary')
    this._save.addEventListener('click', () => this._split())
    const row = make('div', 'dialog-actions split-actions')
    row.append(label, this._error, cancel, this._save)
    this._dialog.replaceChildren(header, this._body, row)
  }

  get _starts() {
    return [...this._parts.keys()].sort((one, other) => one - other)
  }

  _cut(number) {
    const before = this._starts.filter(start => start < number).pop()
    this._parts.set(number, { topic: this._parts.get(before).topic })
    this._draw()
  }

  _join(number) {
    this._parts.delete(number)
    this._draw()
  }

  _cutAll() {
    const isDone = this._parts.size === this._count
    for (let number = 2; number <= this._count; number += 1)
      if (isDone)
        this._parts.delete(number)
      else if (!this._parts.has(number))
        this._parts.set(number, { topic: this._parts.get(1).topic })
    this._draw()
  }

  /** The tiles are moved, not made again, so nothing flickers. */

  _draw() {
    const starts = this._starts
    const { scrollTop } = this._body
    this._sections.replaceChildren(...starts.map((start, index) => this._section(start, starts[index + 1] || this._count + 1, index)))
    this._body.scrollTop = scrollTop
    this._all.textContent = this._parts.size === this._count ? t('Join all pages again') : t('Every page on its own')
    this._save.disabled = starts.length < 2
    this._save.textContent = starts.length < 2 ? t('Split') : t('Split into {count} files', { count: starts.length })
    this._error.textContent = ''
  }

  _section(start, end, index) {
    const part = this._parts.get(start)
    const section = make('section', 'split-section')
    const head = make('div', 'split-head')
    const name = make('input', 'form-input')
    part.fallback = nameOf(this._file.path) + ' ' + (index + 1)
    Object.assign(name, { maxLength: 150, placeholder: part.fallback, type: 'text', value: part.name || '' })
    name.setAttribute('aria-label', t('Name of part {number}', { number: index + 1 }))
    name.addEventListener('input', () => {
      part.name = name.value
      this._error.textContent = ''
    })
    head.append(name)
    const topics = isPdfContent(this._file.path) ? this.app.topics.forBucket(this._file.slug) : []
    if (topics.length)
      head.append(PdfSplitter._topicSelect(topics, part))
    if (index)
      head.append(iconButton('link', t('Join with the part above'), () => this._join(start)))
    const tiles = make('div', 'split-tiles')
    tiles.append(...this._tiles.slice(start - 1, end - 1))
    section.append(head, tiles)
    return section
  }

  static _topicSelect(topics, part) {
    const select = make('select', 'form-input')
    select.setAttribute('aria-label', t('Type of task'))
    select.append(new Option(t('no type'), ''), ...topics.map(({ name, short }) => new Option(name, short)))
    select.value = topics.some(({ short }) => short === part.topic) ? part.topic : ''
    part.topic = select.value
    select.addEventListener('change', () => {
      part.topic = select.value
    })
    return select
  }

  _enlarge(number, version) {
    this._closeLarge()
    const large = make('button', 'split-large')
    large.setAttribute('aria-label', t('Close'))
    const image = make('img')
    Object.assign(image, { alt: t('Page {number}', { number }), src: this._url(number, 'v=' + version) })
    large.append(image)
    large.addEventListener('click', () => this._closeLarge())
    this._dialog.append(large)
    large.focus()
  }

  /** Whether there was an enlarged page. */

  _closeLarge() {
    const large = this._dialog.querySelector('.split-large')
    large?.remove()
    return Boolean(large)
  }

  _read() {
    const parts = this._starts.map(first => {
      const { fallback, name, topic } = this._parts.get(first)
      return { first, name: (name || '').replace(FORBIDDEN, '-').trim().replace(/\.pdf$/iu, '').replace(/^\.+/u, '') || fallback, topic }
    })
    if (new Set(parts.map(({ name }) => name.toLowerCase())).size < parts.length)
      throw new Error(t('Every part needs a name of its own'))
    return parts
  }

  async _split() {
    const { path, slug } = this._file
    const { api, bucket, editor, fileTree, openTabs, toast } = this.app
    this._save.disabled = true
    try {
      const parts = this._read()
      const folder = path.split('/').slice(0, -1).join('/')
      const old = path.split('/').pop()
      const before = fileTree.namesIn(slug, folder)
      const { paths } = await api.splitPdf(slug, path, parts, this._keep.checked)
      const names = paths.map(item => item.split('/').pop())
      await api.orderFiles(slug, folder, before.flatMap(name => name === old ? [...this._keep.checked ? [old] : [], ...names] : [name]))
      if (slug === bucket && !this._keep.checked && openTabs.includes(path))
        editor.closeTab(path)
      this.close()
      await fileTree.reloadBuckets([slug])
      await this.app.topics.reread(slug)
      this.app.overview.reread(slug)
      await fileTree.openIn(slug, paths[0])
      toast.success(this._keep.checked
        ? t('“{name}” is split into {count} files.', { count: paths.length, name: baseOf(old) })
        : t('“{name}” is split into {count} files. The whole one is in the trash.', { count: paths.length, name: baseOf(old) }))
    }
    catch (err) {
      this._error.textContent = t(err.message)
      this._save.disabled = false
    }
  }

}
