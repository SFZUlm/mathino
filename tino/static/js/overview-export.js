import { averageRating, ratingText } from './task-rating.js'
import { isWorked, partDate } from './overview-filter.js'
import { formatDate, formatNumber, t } from './i18n.js'

/** Sorts after every date, so parts without a date come last. */

const NO_DATE = '9999'
const HEADER = ['Date', 'Bucket', 'Task', 'Title', 'Topic', 'Tags', 'Parts', 'Rating', 'Average'].map(text => t(text))

const csvLine = cells =>
  cells.map(cell => '"' + cell.replace(/"/gu, '""') + '"').join(';')

/** One row per task and day with the parts worked on. */

const rowsOf = (tasks, entryOf, filter) => tasks.flatMap(task => {
  const entry = entryOf(task)
  const days = new Map()
  task.sections.flatMap(section => section.parts.map(part => part.key))
    .filter(key => filter.matches(entry, key))
    .filter(key => filter.mode === 'open' || isWorked(entry, key))
    .forEach(key => {
      const date = isWorked(entry, key) ? partDate(entry, key) : ''
      days.set(date, [...(days.get(date) || []), key])
    })
  return [...days].map(([date, parts]) => {
    const average = averageRating({ done: parts, ratings: entry.ratings })
    return {
      average: average ? ratingText(average) : '',
      date, parts,
      ratings: parts.filter(key => entry.ratings[key])
        .map(key => key + ': ' + formatNumber(entry.ratings[key])).join('; '),
      task,
    }
  })
}).sort((one, other) => (one.date || NO_DATE).localeCompare(other.date || NO_DATE))

/** The filtered parts as CSV that Excel and LibreOffice open. */

export const progressCsv = (bucketName, tasks, entryOf, filter, topicName, tagNames) => {
  const lines = rowsOf(tasks, entryOf, filter).map(({ average, date, parts, ratings, task }) => csvLine([
    date ? formatDate(date) : '', bucketName(task.slug), task.name, task.title, topicName(task.topic), tagNames(task), parts.join(', '),
    ratings, average,
  ]))
  return '\uFEFF' + [csvLine(HEADER), ...lines].join('\r\n') + '\r\n'
}

export const downloadCsv = (name, text) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 0)
}
