import { pdfUrl } from './simulation.js'

const SVG = 'http://www.w3.org/2000/svg'

/** Pages this far away, in heights of the window, are loaded already. */

const AHEAD = '100%'

/** Loads the image of a page as soon as the page gets close. */

const watcher = new IntersectionObserver(entries => {
  entries.filter(({ isIntersecting }) => isIntersecting).forEach(({ target }) => {
    watcher.unobserve(target)
    target.firstElementChild.setAttribute('href', target.dataset.image)
  })
}, { rootMargin: AHEAD })

/**
 * The pages of a PDF file, each an SVG with one image. So zoom, margins and the
 * brightness of the paper work like with compiled pages.
 */

export const pdfPages = (file, { pages, version }) => pages.map(([width, height], index) => {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', [0, 0, width, height].join(' '))
  svg.dataset.image = pdfUrl(file, 'page/' + (index + 1)) + '?v=' + version
  const image = document.createElementNS(SVG, 'image')
  image.setAttribute('width', width)
  image.setAttribute('height', height)
  svg.append(image)
  watcher.observe(svg)
  return svg
})
