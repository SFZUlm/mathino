import { t } from './i18n.js'

/** Folder inside every bucket that holds its simulations. */

export const SIMULATION_DIR = 'simulationen'

const HTML = '.html'

/** An address like `binomial.html?n=50`, without a server in front. */

const RELATIVE = /^[^:?#]+\.html(?:\?[^#]*)?$/iu
const EXTERNAL = /^(?:https?:|mailto:)/iu

/** Whether a file is a simulation: a web page that is shown beside a task. */

export const isSimulation = path => path.endsWith(HTML)

export const simulationName = path => path.split('/').pop().slice(0, -HTML.length)

const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'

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
  const base = path.slice(0, -HTML.length)
  const numberOf = name => Number(
    name.startsWith(base) && (/^(?:[_-]| ?\()(\d{1,3})\)?\.html$/u.exec(name.slice(base.length)) || [])[1],
  )
  return [...files].filter(name => numberOf(name) > 0)
    .sort((nameA, nameB) => numberOf(nameB) - numberOf(nameA))[0] || null
}

/** Simulations in the bucket with the Typst packages, which all buckets can use. */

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

  /** The bucket for a new simulation: the shared one if the user may write there. */

  homeFor(slug) {
    return this.slug && this.app.fileTree.canEdit(this.slug) ? this.slug : slug
  }

}

/**
 * The simulation that a link in a file means, seen from the folder of that file:
 * one of the same bucket, else one for all buckets. The folder for simulations
 * need not be named.
 */

const target = (app, file, href) => {
  const folder = 'http://bucket/' + file.path.split('/').map(encodeURIComponent).join('/')
  const url = new URL(href, folder)
  const named = decodeURIComponent(url.pathname.slice(1))
  const inFolder = `${SIMULATION_DIR}/${decodeURIComponent(new URL(href, 'http://bucket/').pathname.slice(1))}`
  const find = files => [named, inFolder].find(name => files.has(name))
    || numbered(named, files) || numbered(inFolder, files)
  const own = find(app.fileTree.filesOf(file.slug))
  const shared = own ? null : find(app.simulations.paths)
  return { isFound: Boolean(own || shared), path: own || shared || named, query: url.search, slug: shared ? app.simulations.slug : file.slug }
}

/**
 * Follow a link on a page: a simulation opens beside it, a web address in a new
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
    const { isFound, ...simulation } = target(app, file, href)
    if (!isFound)
      app.toast.error(t('There is no simulation “{name}”. Is the file named differently?', { name: simulation.path }))
    else if (app.viewPanes.isEditorMode)
      window.open(urlOf(simulation), '_blank', 'noopener')
    else
      app.viewPanes.openBeside(simulation)
  }
}
