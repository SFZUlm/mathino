import { personal } from './personal-settings.js'

/**
 * Cut the margins of a page: only the inner part of its SVG is shown. All four
 * sides lose a strip of the same width, on low pages a smaller one.
 */

export const cropPage = svg => {
  if (!svg || !(svg.dataset.fullPage || svg.getAttribute('viewBox')))
    return
  svg.dataset.fullPage ||= svg.getAttribute('viewBox')
  const [left, top, width, height] = svg.dataset.fullPage.split(/[\s,]+/u).map(Number)
  const strip = Math.min(width, height) * personal.cropFraction
  const inner = { height: height - strip - strip, width: width - strip - strip }
  svg.setAttribute('viewBox', [left + strip, top + strip, inner.width, inner.height].join(' '))
  svg.setAttribute('width', inner.width)
  svg.setAttribute('height', inner.height)
}
