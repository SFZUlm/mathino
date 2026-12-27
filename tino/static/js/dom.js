/** Create an element with a class and a text. */

export const make = (tag, className, text) => {
  const el = document.createElement(tag)
  if (className)
    el.className = className
  if (text)
    el.textContent = text
  return el
}
