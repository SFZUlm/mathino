import { averageRating } from './task-rating.js'

/** Ratings from which on a part is worth repeating. */

const WEAK = 2.5

/** So many rated parts are needed before a topic is called weak. */

const MIN_RATED = 3

/** Mean rating from which on a topic needs practice. */

const NEEDS_PRACTICE = 1.75

/** Below this share of finished parts a topic was hardly worked on. */

const HARDLY = 0.25

/**
 * Every part of every task with the own rating.
 * @returns {object[]} `{ date, done, key, path, rating, slug, task, topic }`.
 */

export const collectParts = (slug, tasks, entryOf) => tasks.flatMap(task => {
  const entry = entryOf(task)
  return task.sections.flatMap(section => section.parts).map(({ key }) => {
    const done = entry.done.includes(key)
    return {
      date: done ? entry.dates[key] || entry.date || '' : '', done, key, path: task.path,
      rating: done ? entry.ratings[key] || 0 : 0, slug, task: task.name, topic: task.topic,
    }
  })
})

/** Numbers of some parts: how many there are, finished, by rating, and the mean. */

export const summarize = parts => {
  const done = parts.filter(part => part.done)
  const counts = new Map()
  done.forEach(({ rating }) => counts.set(rating, (counts.get(rating) || 0) + 1))
  const rated = done.filter(({ rating }) => rating)
  return {
    average: averageRating({
      done: rated.map((_part, index) => index), ratings: rated.map(({ rating }) => rating),
    }),
    counts, done: done.length, open: parts.length - done.length, rated: rated.length, total: parts.length,
  }
}

/** Numbers per topic in the order of the settings; tasks without a topic come last. */

export const byTopic = (parts, topics) => [...topics.map(({ short }) => short), '']
  .map(short => ({ short, ...summarize(parts.filter(part => part.topic === short)) }))
  .filter(({ total }) => total)

/** The topic with the worst mean rating, if it needs practice at all. */

export const weakest = topics => topics
  .filter(({ average, rated }) => rated >= MIN_RATED && average >= NEEDS_PRACTICE)
  .sort((one, other) => other.average - one.average)[0] || null

/** The topic that was worked on least, if that is hardly at all. */

export const neglected = topics => topics
  .filter(({ done, total }) => done / total < HARDLY)
  .sort((one, other) => one.done / one.total - other.done / other.total)[0] || null

/** Parts to repeat: the worst first, among those the ones done longest ago. */

export const toRepeat = parts => parts
  .filter(({ rating }) => rating >= WEAK)
  .sort((one, other) => other.rating - one.rating || one.date.localeCompare(other.date))
