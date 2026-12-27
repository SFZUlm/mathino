import { formatNumber, t } from './i18n.js'

/**
 * How well a part of a task went: 1 (green) to 3 (red). In between two
 * neighbouring lamps are lit: 1.5 and 2.5.
 */

export const RATINGS = [
  { label: t('mastered'), value: 1 },
  { label: t('some gaps'), value: 2 },
  { label: t('difficult'), value: 3 },
]

const STEP = 0.5
const BEST = 1
const WORST = RATINGS.length

/** Hue of the best rating; the worst is red (0). */

const BEST_HUE = 130

/** The rating after a click, or null when it was the last one. */

export const nextRating = rating => {
  const next = rating ? rating + STEP : BEST
  return next > WORST ? null : next
}

/** Whether a lamp is on; between two ratings both of their lamps are. */

export const isLit = (lamp, rating) => Boolean(rating) && Math.abs(lamp - rating) < 1

export const ratingLabel = rating => {
  const [first, second] = RATINGS.filter(({ value }) => isLit(value, rating))
  return second ? t('between “{one}” and “{other}”', { one: first.label, other: second.label }) : first.label
}

/** Mean rating of the finished parts, or null when none is rated. */

export const averageRating = ({ done, ratings }) => {
  const values = done.map(key => ratings[key]).filter(Boolean)
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

/** `2.333` as `2,3` and `2` as `2`. */

export const ratingText = value => formatNumber(Number(value.toFixed(1)))

/** Give an element the colour of a (mean) rating. */

export const colourRating = (el, value) => {
  el.style.setProperty('--rating-hue', String(Math.round(BEST_HUE * (WORST - value) / (WORST - BEST))))
}
