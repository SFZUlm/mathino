import { GERMAN } from './i18n-de.js'

const STORAGE_KEY = 'mathino:language'
const TEXT_ATTRIBUTES = ['title', 'placeholder', 'aria-label', 'alt']

/** Languages of the interface by code. */

export const LANGUAGES = { de: 'Deutsch', en: 'English' }

const saved = localStorage.getItem(STORAGE_KEY)

/** The language does not change while the page is open. */

export const language = saved in LANGUAGES ? saved : 'de'

/** Remember another language, it is used when the page is loaded again. */

export const saveLanguage = code => localStorage.setItem(STORAGE_KEY, code)

/**
 * Text in the language of the user. The English text is the key; `{name}` in
 * it is replaced with the value of that name.
 */

export const t = (text, values = {}) => {
  const translated = language === 'de' && Object.hasOwn(GERMAN, text) ? GERMAN[text] : text
  return translated.replace(/\{(\w+)\}/gu, (match, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : match)
}

/** `2027-01-12` as `12.01.2027` or `12/01/2027`. */

export const formatDate = iso => iso.split('-').reverse().join(language === 'de' ? '.' : '/')

/** The same without the year. */

export const formatDay = iso => {
  const [, month, day] = iso.split('-')
  return language === 'de' ? day + '.' + month + '.' : day + '/' + month
}

/** A moment like `2027-01-12T17:00:00+00:00` in the time of the user. */

export const formatMoment = iso => {
  const moment = new Date(iso)
  const time = [moment.getHours(), moment.getMinutes()].map(value => String(value).padStart(2, '0')).join(':')
  return formatDate(moment.toLocaleDateString('sv')) + ', ' + time
}

/** Numbers with a comma or a point. */

export const formatNumber = value => language === 'de' ? String(value).replace('.', ',') : String(value)

/** Translate the texts and tooltips that are part of the page itself. */

const translatePage = () => {
  document.documentElement.lang = language
  if (language !== 'en') {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      const text = node.data.trim()
      if (text)
        node.data = node.data.replace(text, () => t(text))
    }
    TEXT_ATTRIBUTES.forEach(name => {
      document.body.querySelectorAll('[' + name + ']').forEach(el => {
        el.setAttribute(name, t(el.getAttribute(name)))
      })
    })
  }
  document.documentElement.classList.remove('loading')
}

translatePage()
