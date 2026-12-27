/** Settings that belong to this browser: theme, font size and cut margins. */

const THEME = 'tino:theme'
const FONT_SIZE = 'mathino:font-size'
const CROP = 'mathino:crop'
const CROP_ON = 'mathino:crop-on'

export const FONT_SIZES = { max: 140, min: 80, normal: 100, step: 10 }
export const CROPS = { max: 10, min: 1, normal: 5, step: 1 }

const PERCENT = 100

/** On narrower pages the toolbar has only icons; larger texts need more space. */

const FULL_TOOLBAR_PX = 1450

const readNumber = (key, { max, min, normal }) => {
  const value = Number(localStorage.getItem(key))
  return value ? Math.min(max, Math.max(min, value)) : normal
}

const fitToolbar = scale => {
  document.querySelector('.toolbar')
    .classList.toggle('compact', window.innerWidth <= FULL_TOOLBAR_PX * scale)
}

export const personal = {

  get theme() {
    return document.documentElement.dataset.theme
  },

  set theme(value) {
    document.documentElement.dataset.theme = value
    localStorage.setItem(THEME, value)
  },

  /** In percent. */

  get fontSize() {
    return readNumber(FONT_SIZE, FONT_SIZES)
  },

  set fontSize(value) {
    localStorage.setItem(FONT_SIZE, value)
    this.apply()
  },

  /** Strip cut from every side of a page in percent of its width. */

  get crop() {
    return readNumber(CROP, CROPS)
  },

  set crop(value) {
    localStorage.setItem(CROP, value)
  },

  get isCropped() {
    return localStorage.getItem(CROP_ON) === 'yes'
  },

  set isCropped(value) {
    localStorage.setItem(CROP_ON, value ? 'yes' : '')
  },

  /** What to cut as a fraction, 0 for whole pages. */

  get cropFraction() {
    return this.isCropped ? this.crop / PERCENT : 0
  },

  bind() {
    this.apply()
    window.addEventListener('resize', () => fitToolbar(this.fontSize / PERCENT))
  },

  /** Use the saved theme and font size. */

  apply() {
    document.documentElement.dataset.theme = localStorage.getItem(THEME) || this.theme
    document.documentElement.style.setProperty('--font-scale', this.fontSize / PERCENT)
    fitToolbar(this.fontSize / PERCENT)
    window.dispatchEvent(new Event('resize'))
  },

}
