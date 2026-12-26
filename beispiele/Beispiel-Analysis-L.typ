// Beispiel-Analysis: Kubische Funktion (MATHINO)
#set page(margin: 2cm)
#set text(lang: "de", size: 11pt)
#let teil(name, body) = block(above: 1.2em, grid(columns: (1.6em, 1fr), strong[#name)], body))

// ---------- Schaubild, ohne Zusatzpakete gezeichnet ----------
#let f(x) = 0.25 * calc.pow(x, 3) - 1.5 * calc.pow(x, 2) + 2.25 * x
#let einheit = 1.55cm
#let (xmin, xmax, ymin, ymax) = (-0.7, 4.8, -1.4, 3.1)
#let punkt(x, y) = ((x - xmin) * einheit, (ymax - y) * einheit)
#let kurve(von, bis) = range(0, 101).map(i => von + (bis - von) * i / 100).map(x => punkt(x, f(x)))
#let zug(punkte, farbe) = {
  let (start, ..rest) = punkte
  curve(stroke: 1.4pt + farbe, curve.move(start), ..rest.map(p => curve.line(p)))
}
#let schaubild = box(width: (xmax - xmin) * einheit, height: (ymax - ymin) * einheit, {
  let setze(x, y, inhalt, dx: 0pt, dy: 0pt) = {
    let (px, py) = punkt(x, y)
    place(top + left, dx: px + dx, dy: py + dy, inhalt)
  }
  let strecke(a, b, stil) = place(top + left, line(start: punkt(..a), end: punkt(..b), stroke: stil))
  let pfeil(spitze, richtung) = {
    let (px, py) = punkt(..spitze)
    let ecken = if richtung == "x" { ((px, py), (px - 7pt, py - 3pt), (px - 7pt, py + 3pt)) } else { ((px, py), (px - 3pt, py + 7pt), (px + 3pt, py + 7pt)) }
    place(top + left, polygon(fill: black, ..ecken))
  }
  for x in range(0, 5) { strecke((x, ymin), (x, ymax), 0.4pt + luma(215)) }
  for y in range(-1, 4) { strecke((xmin, y), (xmax, y), 0.4pt + luma(215)) }
  // eingeschlossene Fläche
  place(top + left, polygon(fill: rgb("#006be1").transparentize(78%), ..kurve(0, 3)))
  strecke((xmin, 0), (xmax, 0), 0.8pt); pfeil((xmax, 0), "x")
  strecke((0, ymin), (0, ymax), 0.8pt); pfeil((0, ymax), "y")
  for x in range(1, 5) { setze(x, 0, text(9pt)[#x], dx: -2.5pt, dy: 4pt) }
  for y in (-1, 1, 2, 3) { setze(0, y, text(9pt)[#y], dx: -14pt, dy: -4pt) }
  setze(xmax, 0, $x$, dx: -8pt, dy: 6pt); setze(0, ymax, $y$, dx: 7pt, dy: 0pt)
  strecke((-0.6, 2.45), (4.5, -1.375), (paint: rgb("#d9480f"), thickness: 1pt, dash: "dashed"))
  place(top + left, zug(kurve(-0.42, 4.5), rgb("#006be1")))
  for (x, y, name, dx, dy) in ((1, 1, $H$, -12pt, -15pt), (2, 0.5, $W$, 5pt, -13pt), (3, 0, $T$, -4pt, -17pt)) {
    setze(x, y, circle(radius: 2.4pt, fill: black), dx: -2.4pt, dy: -2.4pt)
    setze(x, y, name, dx: dx, dy: dy)
  }
  setze(4.3, 2.0, text(rgb("#006be1"), $f$), dx: 10pt); setze(0.35, 1.8, text(rgb("#d9480f"), $t$), dx: 4pt, dy: -8pt)
})

= Beispiel Analysis: Lösung

#teil("a")[
  Ausklammern und zweite binomische Formel:
  $ f(x) = 1/4 x (x^2 - 6 x + 9) = 1/4 x (x - 3)^2. $
  $x_1 = 0$ ist eine einfache, $x_2 = 3$ eine doppelte Nullstelle.
]

#teil("b")[
  $ f'(x) &= 3/4 x^2 - 3 x + 9/4 = 3/4 (x - 1)(x - 3), \ f''(x) &= 3/2 x - 3, quad f'''(x) = 3/2. $
  - $f'(1) = 0$ und $f''(1) = -3/2 < 0$ ergeben den Hochpunkt $H(1|1)$.
  - $f'(3) = 0$ und $f''(3) = 3/2 > 0$ ergeben den Tiefpunkt $T(3|0)$.
  - $f''(2) = 0$ und $f'''(2) != 0$ ergeben den Wendepunkt $W(2|1/2)$.
  #align(center, schaubild)
]

#teil("c")[
  Zwischen $0$ und $3$ ist $f(x) >= 0$, also
  $ A = integral_0^3 f(x) dif x = [1/16 x^4 - 1/2 x^3 + 9/8 x^2]_0^3 = 81/16 - 27/2 + 81/8 = 27/16. $
]

#teil("d")[
  Mit $f'(2) = -3/4$ und $W(2|1/2)$ folgt
  $ t: y = -3/4 (x - 2) + 1/2 = -3/4 x + 2. $
  Achsenschnittpunkte: $(0|2)$ und $(8/3|0)$. Das Dreieck hat den Inhalt $1/2 dot 8/3 dot 2 = 8/3$.
]
