/**
 * How well a part of a task went: 1 (green) to 3 (red).
 */

export const RATINGS = [
  { label: 'gekonnt', value: 1 },
  { label: 'noch Lücken', value: 2 },
  { label: 'schwierig', value: 3 },
]

/** Hue of the best rating; the worst is red (0). */

const BEST_HUE = 130
const WORST = RATINGS.length

/** Mean rating of the finished parts, or null when none is rated. */

export const averageRating = ({ done, ratings }) => {
  const values = done.map(key => ratings[key]).filter(Boolean)
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

/** `2.333` as `2,3` and `2` as `2`. */

export const ratingText = value => String(Number(value.toFixed(1))).replace('.', ',')

/** Give an element the colour of a (mean) rating. */

export const colourRating = (el, value) => {
  el.style.setProperty('--rating-hue', String(Math.round(BEST_HUE * (WORST - value) / (WORST - 1))))
}
