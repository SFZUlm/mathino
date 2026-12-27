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
 * Lets administrators move buckets within the list by their six dots or
 * their icon, with a mouse, a finger or the arrow keys. The order is the same for everybody.
 */

export class BucketSort {

  /**
   * @param {HTMLElement} tree - List of the buckets.
   * @param {function(string, string|null)} onMove - Slug to move and the one it goes before.
   */

  constructor(tree, onMove) {
    this._tree = tree
    this._onMove = onMove
  }

  static gripHtml() {
    return '<span class="material-symbols-outlined bucket-grip" role="button" tabindex="0" ' +
      `title="${t('Drag to change the order for everybody')}">drag_indicator</span>`
  }

  bind() {
    this._tree.addEventListener('pointerdown', evt => {
      if (evt.button === 0 && evt.target.closest(HANDLES))
        this._start(evt)
    })
    this._tree.addEventListener('keydown', evt => {
      if (evt.key in STEPS && evt.target.matches('.bucket-grip')) {
        evt.preventDefault()
        this._step(evt.target.closest('.bucket-root'), STEPS[evt.key])
      }
    })
  }

  _roots() {
    return [...this._tree.querySelectorAll('.bucket-root')]
  }

  _step(root, step) {
    const roots = this._roots()
    const to = roots.indexOf(root) + step
    if (to < 0 || to >= roots.length)
      return
    const before = step > 0 ? roots[to + 1] : roots[to]
    this._onMove(root.dataset.bucket, before ? before.dataset.bucket : null)
  }

  _start(evt) {
    evt.preventDefault()
    const slug = evt.target.closest('.bucket-root').dataset.bucket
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
      target = this._mark(slug, clientY)
    }
    const stop = isDrop => {
      events.abort()
      this._clear()
      if (isMoving)
        BucketSort._swallowClick()
      if (isDrop && isMoving && target)
        this._onMove(slug, target.before)
    }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', () => stop(true), options)
    window.addEventListener('pointercancel', () => stop(false), options)
    window.addEventListener('keydown', ({ key }) => {
      if (key === 'Escape')
        stop(false)
    }, options)
  }

  /** Else dropping a bucket by its icon would also open or close it. */

  static _swallowClick() {
    const events = new AbortController()
    window.addEventListener('click', evt => evt.stopPropagation(), { capture: true, signal: events.signal })
    setTimeout(() => events.abort(), 0)
  }

  _scroll(clientY) {
    const { bottom, top } = this._tree.getBoundingClientRect()
    if (clientY < top + EDGE)
      this._tree.scrollTop -= SCROLL_STEP
    else if (clientY > bottom - EDGE)
      this._tree.scrollTop += SCROLL_STEP
  }

  /** Show where the bucket would go. */

  _mark(slug, clientY) {
    this._clear()
    this._tree.classList.add('sorting')
    const roots = this._roots()
    roots.find(root => root.dataset.bucket === slug)?.classList.add('sorted')
    const next = roots.find(root => {
      const { height, top } = root.getBoundingClientRect()
      return clientY < top + height / 2
    })
    if (next)
      next.classList.add('sort-before')
    else
      roots.at(-1).classList.add('sort-after')
    return { before: next ? next.dataset.bucket : null }
  }

  _clear() {
    this._tree.classList.remove('sorting')
    for (const root of this._roots())
      root.classList.remove('sorted', ...MARKS)
  }

}
