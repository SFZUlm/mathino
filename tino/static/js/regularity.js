/** So many weeks are looked at, and so many are needed for a result. */

const WEEKS = 8

export const MIN_WEEKS = 4

const DAY_MS = 86400000
const WEEK = 7
const SCHOOL_DAYS = 5

/** From so many days without school on, a week belongs to the holidays. */

const FREE_DAYS = 3

/** One week may always have so many times the share it had if all were the same. */

const FAIR = 2

const PERCENT = 100

const toNumber = iso => Date.parse(iso + 'T00:00:00Z') / DAY_MS

/** Monday of the week; day 4 (5 January 1970) was the first Monday. */

const monday = number => number - (number - 4) % WEEK

/** The four types: regular or not, and much or little. */

const TYPES = {
  false: { false: 'occasional', true: 'seasonal' },
  true: { false: 'steady', true: 'workhorse' },
}

/**
 * How regularly somebody works, from the last weeks. Holidays and the current
 * week only count if something was done in them, so they are never a gap.
 * @param {{ date: string }[]} parts - All parts; those without a date are left out.
 * @param {string} today - ISO date.
 * @param {object} settings - `holidays` and the limits in `regularity`.
 * @returns {{ active: number, perWeek: number, strongest: number, type: string, weeks: number } | null}
 *   `strongest` is a percentage, `type` is empty as long as there are too few
 *   weeks; null if nothing was done at all.
 */

export const regularity = (parts, today, { holidays, regularity: limits }) => {
  const counts = new Map()
  parts.filter(({ date }) => date && date <= today).forEach(({ date }) => {
    const week = monday(toNumber(date))
    counts.set(week, (counts.get(week) || 0) + 1)
  })
  if (!counts.size)
    return null

  const free = holidays.map(({ first, last }) => [toNumber(first), toNumber(last)])
  const isFree = week => Array.from({ length: SCHOOL_DAYS }, (_item, index) => week + index)
    .filter(day => free.some(([first, last]) => day >= first && day <= last)).length >= FREE_DAYS
  const start = Math.min(...counts.keys())
  const current = monday(toNumber(today))
  const weeks = []
  for (let week = current; week >= start && weeks.length < WEEKS; week -= WEEK) {
    if (counts.has(week) || (week !== current && !isFree(week)))
      weeks.push(counts.get(week) || 0)
  }

  const total = weeks.reduce((sum, count) => sum + count, 0)
  const active = weeks.filter(Boolean).length
  const strongest = total ? PERCENT * Math.max(...weeks) / total : 0
  const isRegular = PERCENT * active / weeks.length >= limits.active_weeks
    && strongest <= Math.max(limits.strongest_week, PERCENT * FAIR / weeks.length)
  const perWeek = weeks.length ? total / weeks.length : 0
  return {
    active, perWeek, strongest, weeks: weeks.length,
    type: weeks.length < MIN_WEEKS ? '' : TYPES[isRegular][perWeek >= limits.many_parts],
  }
}
