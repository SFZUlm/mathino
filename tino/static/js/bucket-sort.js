import { t } from './i18n.js'

/** Pixels the pointer has to move before a click becomes a drag. */

const THRESHOLD = 4

/** Close to the edge of the list it scrolls by itself. */

const EDGE = 28
const SCROLL_STEP = 8

const STEPS = { ArrowDown: 1, ArrowUp: -1 }

/** Both drag a bucket; the icon only if there are dots, i.e. for administrators. */

const HANDLES = '.bucket-grip, .bucket-grip ~ .bucket-icon'

const MARKS = ['sort-before', 'sort-after']

/**
 * Lets the rows of a list be moved by their six dots, with a mouse, a finger or
 * the arrow keys: the buckets by administrators, the files and folders of a
 * bucket by editors, and the tasks of a package.
 */

export class BucketSort {

  /**
   * @param {HTMLElement} tree - List of the buckets.
   * @param {function(string, string|null)} onMove - Slug to move and the one it goes before.
   * @param {object} [options] - For other lists: `handles` and `rows` are selectors, `key` is
   *   the data attribute of a row, `scroller` the element that scrolls and `mode` the class
   *   of the list meanwhile. `grip` is a selector for the dots. `siblings` finds the rows
   *   a row can be sorted with, and `bodyOf` the part of a row that is always visible.
   */

  constructor(tree, onMove, {
    bodyOf = row => row, grip = '.bucket-grip', handles = HANDLES, key = 'bucket', mode = 'sorting',
    rows = '.bucket-root', scroller = tree, siblings = null,
  } = {}) {
    this._tree = tree
    this._onMove = onMove
    Object.assign(this, { _bodyOf: bodyOf, _grip: grip, _handles: handles, _key: key, _mode: mode, _rows: rows, _scroller: scroller, _siblings: siblings })
  }

  static gripHtml(title = t('Drag to change the order for everybody')) {
    return '<span class="material-symbols-outlined bucket-grip" role="button" tabindex="0" ' +
      `title="${title}">drag_indicator</span>`
  }

  bind() {
    this._tree.addEventListener('pointerdown', evt => {
      if (evt.button === 0 && evt.target.closest(this._handles))
        this._start(evt)
    })
    this._tree.addEventListener('keydown', evt => {
      if (evt.key in STEPS && evt.target.matches(this._grip)) {
        evt.preventDefault()
        this._step(evt.target.closest(this._rows), STEPS[evt.key])
      }
    })
  }

  _roots(row) {
    if (row && this._siblings)
      return this._siblings(row)
    return [...this._tree.querySelectorAll(this._rows)]
  }

  _step(root, step) {
    const roots = this._roots(root)
    const to = roots.indexOf(root) + step
    if (to < 0 || to >= roots.length)
      return
    const before = step > 0 ? roots[to + 1] : roots[to]
    this._onMove(root.dataset[this._key], before ? before.dataset[this._key] : null, root)
  }

  _start(evt) {
    evt.preventDefault()
    const row = evt.target.closest(this._rows)
    const slug = row.dataset[this._key]
    const giveBack = BucketSort._stopNativeDrag(row)
    const events = new AbortController()
    const options = { signal: events.signal }
    let target = null
    let isMoving = false
    const move = ({ clientY, pointerId }) => {
      if (pointerId !== evt.pointerId)
        return
      if (!isMoving && Math.abs(clientY - evt.clientY) < THRESHOLD)
        return
      isMoving = true
      this._scroll(clientY)
      target = this._mark(row, clientY)
    }
    const stop = isDrop => {
      events.abort()
      giveBack()
      this._clear()
      if (isMoving)
        BucketSort._swallowClick()
      if (isDrop && isMoving && target)
        this._onMove(slug, target.before, row)
    }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', () => stop(true), options)
    window.addEventListener('pointercancel', () => stop(false), options)
    window.addEventListener('keydown', ({ key }) => {
      if (key === 'Escape')
        stop(false)
    }, options)
  }

  /** Rows that can be dragged into folders, too, must not do that by their dots. */

  static _stopNativeDrag(row) {
    const all = []
    for (let el = row; el; el = el.parentElement.closest('[draggable="true"]'))
      if (el.draggable)
        all.push(el)
    all.forEach(el => {
      el.draggable = false
    })
    return () => all.forEach(el => {
      el.draggable = true
    })
  }

  /** Else dropping a bucket by its icon would also open or close it. */

  static _swallowClick() {
    const events = new AbortController()
    window.addEventListener('click', evt => evt.stopPropagation(), { capture: true, signal: events.signal })
    setTimeout(() => events.abort(), 0)
  }

  _scroll(clientY) {
    const { bottom, top } = this._scroller.getBoundingClientRect()
    if (clientY < top + EDGE)
      this._scroller.scrollTop -= SCROLL_STEP
    else if (clientY > bottom - EDGE)
      this._scroller.scrollTop += SCROLL_STEP
  }

  /** Show where the bucket would go. */

  _mark(row, clientY) {
    this._clear()
    this._tree.classList.add(this._mode)
    const roots = this._roots(row)
    roots.find(root => root.dataset[this._key] === row.dataset[this._key])?.classList.add('sorted')
    const next = roots.find(root => {
      const { height, top } = this._bodyOf(root).getBoundingClientRect()
      return clientY < top + height / 2
    })
    if (next)
      next.classList.add('sort-before')
    else
      roots.at(-1).classList.add('sort-after')
    return { before: next ? next.dataset[this._key] : null }
  }

  _clear() {
    this._tree.classList.remove(this._mode)
    for (const root of this._roots())
      root.classList.remove('sorted', ...MARKS)
  }

}
