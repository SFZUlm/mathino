import { RATINGS, colourRating, ratingLabel } from './task-rating.js'
import { make } from './dom.js'

export const RATING_STEPS = [1, 1.5, 2, 2.5, 3]

/** Share of a bar from which on there is space for a number in it. */

const LABEL_SHARE = 0.06

/** A bar with a segment for each entry `{ className, count, label, rating }`. */

export const ratingBar = (entries, total) => {
  const bar = make('div', 'stat-bar')
  entries.filter(({ count }) => count).forEach(({ className = 'rated', count, label, rating }) => {
    const segment = make('span', 'stat-segment ' + className)
    segment.style.flexGrow = count
    segment.title = (label || ratingLabel(rating)) + ': ' + count
    segment.setAttribute('role', 'img')
    segment.setAttribute('aria-label', segment.title)
    if (rating)
      colourRating(segment, rating)
    if (count / total >= LABEL_SHARE)
      segment.textContent = count
    bar.append(segment)
  })
  return bar
}

/** What the colours mean; `others` are entries `{ className, label }` without a rating. */

export const ratingLegend = (others = []) => {
  const legend = make('div', 'stat-legend')
  const entries = [...RATINGS.map(({ label, value }) => ({ className: 'rated', label, value })), ...others]
  legend.append(...entries.map(({ className, label, value }) => {
    const item = make('span', '')
    const swatch = make('span', 'stat-swatch ' + className)
    if (value)
      colourRating(swatch, value)
    item.append(swatch, label)
    return item
  }))
  return legend
}
