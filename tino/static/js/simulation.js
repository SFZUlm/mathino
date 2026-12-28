import { t } from './i18n.js'

/** Folder inside every bucket for simulations and PDF files that its tasks link to. */

export const MATERIAL_DIR = 'material'

const HTML = '.html'
const PDF = '.pdf'

/** An address like `binomial.html?n=50` or `formulas.pdf`, without a server in front. */

const RELATIVE = /^[^:?#]+\.(?:html|pdf)(?:\?[^#]*)?$/iu
const EXTERNAL = /^(?:https?:|mailto:)/iu

/** Whether a file is a simulation: a web page that is shown beside a task. */

export const isSimulation = path => path.endsWith(HTML)

export const isPdf = path => path.endsWith(PDF)

/** Files that belong into the folder for material. */

export const isMaterial = path => isSimulation(path) || isPdf(path)

export const simulationName = path => path.split('/').pop().slice(0, -HTML.length)

const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

/** Address of a PDF file or a part of it: `file`, `pages` or `page/3`. */

export const pdfUrl = ({ path, slug }, part = 'file') => `api/buckets/${encodeURIComponent(slug)}/pdf/${part}/`
  + path.split('/').map(encodeURIComponent).join('/')

/** Address of a simulation; it can read the colours of MATHINO behind the `#`. */

const urlOf = ({ path, query, slug }) => `api/buckets/${encodeURIComponent(slug)}/simulation/`
  + path.split('/').map(encodeURIComponent).join('/') + (query || '') + '#' + theme()

/**
 * A window for a simulation. The server and the frame both lock it up: the page
 * can calculate and draw, but reach neither MATHINO nor the internet.
 */

export const simulationFrame = file => {
  const frame = document.createElement('iframe')
  frame.className = 'simulation'
  frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-downloads')

  /* For buttons that copy a table; the page has no origin that could be named. */

  frame.allow = 'clipboard-write *; fullscreen *'
  frame.title = t('Simulation {name}', { name: simulationName(file.path) })
  frame.src = urlOf(file)
  return frame
}

/** Tell the simulations that MATHINO is light or dark now. */

new MutationObserver(() => {
  document.querySelectorAll('iframe.simulation')
    .forEach(frame => frame.contentWindow.postMessage({ design: theme() }, '*'))
}).observe(document.documentElement, { attributeFilter: ['data-theme'] })

/**
 * The same file with a number that a browser added when it was downloaded, like
 * `coin_1.html` or `coin (2).html`; the latest one, or null.
 */

const numbered = (path, files) => {
  const ending = path.slice(path.lastIndexOf('.'))
  const base = path.slice(0, -ending.length)
  const numberOf = name => Number(
    name.startsWith(base) && name.endsWith(ending)
      && (/^(?:[_-]| ?\()(\d{1,3})\)?$/u.exec(name.slice(base.length, -ending.length)) || [])[1],
  )
  return [...files].filter(name => numberOf(name) > 0)
    .sort((nameA, nameB) => numberOf(nameB) - numberOf(nameA))[0] || null
}

/**
 * Material in the bucket with the Typst packages, which all buckets can use.
 * New ones are kept in the bucket of their tasks, unless somebody puts them there.
 */

export class SharedSimulations {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this.slug = null
    this.paths = new Set()
  }

  async load() {
    const { bucket, paths } = await this.app.api.simulations().catch(() => ({ bucket: null, paths: [] }))
    this.slug = bucket
    this.paths = new Set(paths)
  }

  /** Whether everybody may see this file, whatever their role in its bucket is. */

  has(file) {
    return Boolean(file) && file.slug === this.slug && this.paths.has(file.path)
  }

}

/**
 * The simulation or PDF file that a link in a file means, seen from the folder of that file:
 * one of the same bucket, else one for all buckets. The folder for
 * material need not be named, nor any other one if the file was moved there.
 */

const target = (app, file, href) => {
  const folder = 'http://bucket/' + file.path.split('/').map(encodeURIComponent).join('/')
  const url = new URL(href, folder)
  const named = decodeURIComponent(url.pathname.slice(1))
  const name = named.split('/').pop()
  const inFolder = `${MATERIAL_DIR}/${name}`
  const find = files => [named, inFolder].find(name => files.has(name))
    || [...files].find(path => path === name || path.endsWith('/' + name))
    || numbered(named, files) || numbered(inFolder, files)
  const own = find(app.fileTree.filesOf(file.slug))
  const shared = own ? null : find(app.simulations.paths)
  return { isFound: Boolean(own || shared), path: own || shared || named, query: url.search, slug: shared ? app.simulations.slug : file.slug }
}

/**
 * Follow a link on a page: a simulation or a PDF file opens beside it, a web address in a new
 * tab, so that nobody leaves MATHINO by accident.
 */

export const followLink = (app, file, evt) => {
  const link = evt.target.closest('a')
  const href = link && (link.getAttribute('href') || link.getAttribute('xlink:href'))
  if (!href || !file)
    return
  if (EXTERNAL.test(href)) {
    evt.preventDefault()
    window.open(href, '_blank', 'noopener')
  }
  else if (RELATIVE.test(href)) {
    evt.preventDefault()
    const { isFound, ...found } = target(app, file, href)
    if (!isFound)
      app.toast.error(t('There is no file “{name}” in the material. Is it named differently?', { name: found.path.split('/').pop() }))
    else if (app.viewPanes.isEditorMode)
      window.open(isPdf(found.path) ? pdfUrl(found) : urlOf(found), '_blank', 'noopener')
    else
      app.viewPanes.openBeside(found)
  }
}
