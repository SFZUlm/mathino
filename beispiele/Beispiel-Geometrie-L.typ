// Beispiel-Geometrie: Quadratische Pyramide (MATHINO)
#set page(margin: 2cm)
#set text(lang: "de", size: 11pt)
#let teil(name, body) = block(above: 1.2em, grid(columns: (1.6em, 1fr), strong[#name)], body))

// ---------- Schrägbild, ohne Zusatzpakete gezeichnet ----------
// x₁ zeigt nach vorne links, x₂ nach rechts, x₃ nach oben.
#let einheit = 1.02cm
#let bild(p) = (
  (4.6 + p.at(1) - 0.5 * p.at(0)) * einheit,
  (6.9 - p.at(2) + 0.36 * p.at(0)) * einheit,
)
#let blau = rgb("#1864ab")
#let orange = rgb("#e8590c")

#let pyramide(schnitt: false) = box(width: 12.6 * einheit, height: 10.1 * einheit, {
  let (A, B, C, D, S) = ((6, 0, 0), (6, 6, 0), (0, 6, 0), (0, 0, 0), (3, 3, 6))
  let kante(a, b, stil) = place(top + left, line(start: bild(a), end: bild(b), stroke: stil))
  let flaeche(farbe, ..ecken) = place(top + left, polygon(fill: farbe, ..ecken.pos().map(bild)))
  let schrift(p, inhalt, dx: 0pt, dy: 0pt) = {
    let (x, y) = bild(p)
    place(top + left, dx: x + dx, dy: y + dy, inhalt)
  }
  let achse(ende, name, dx: 0pt, dy: 0pt) = {
    kante((0, 0, 0), ende, 0.6pt + luma(90))
    let (x0, y0) = bild((0, 0, 0))
    let (x, y) = bild(ende)
    let w = calc.atan2((x - x0) / 1pt, (y - y0) / 1pt)
    let ecke(l, q) = (x - l * calc.cos(w) * 1pt - q * calc.sin(w) * 1pt, y - l * calc.sin(w) * 1pt + q * calc.cos(w) * 1pt)
    place(top + left, polygon(fill: luma(90), (x, y), ecke(8, 3), ecke(8, -3)))
    schrift(ende, name, dx: dx, dy: dy)
  }
  let hinten = (paint: blau.lighten(25%), thickness: 0.9pt, dash: "dashed")
  let vorne = (paint: blau, thickness: 1.5pt, cap: "round")

  // Grundebene mit Gitter
  for i in range(0, 8) {
    kante((i, 0, 0), (i, 7, 0), 0.35pt + luma(215))
    kante((0, i, 0), (7, i, 0), 0.35pt + luma(215))
  }
  flaeche(blau.transparentize(90%), A, B, C, D)
  achse((8.2, 0, 0), $x_1$, dx: -16pt, dy: -6pt)
  achse((0, 7.6, 0), $x_2$, dx: -6pt, dy: 6pt)
  achse((0, 0, 6.8), $x_3$, dx: 7pt, dy: 0pt)

  // verdeckte Kanten
  kante(A, D, hinten); kante(D, C, hinten); kante(D, S, hinten)

  if schnitt {
    let (P, Q, R, T) = ((5, 1, 2), (5, 5, 2), (1, 5, 2), (1, 1, 2))
    flaeche(orange.transparentize(55%), P, Q, R, T)
    kante(R, T, (paint: orange, thickness: 0.9pt, dash: "dashed"))
    kante(T, P, (paint: orange, thickness: 0.9pt, dash: "dashed"))
  }

  // sichtbare Seitenflächen: vorne heller, rechts dunkler
  flaeche(gradient.linear(blau.transparentize(86%), blau.transparentize(62%), angle: 90deg), A, B, S)
  flaeche(gradient.linear(blau.transparentize(66%), blau.transparentize(40%), angle: 90deg), B, C, S)
  for (a, b) in ((A, B), (B, C), (A, S), (B, S), (C, S)) { kante(a, b, vorne) }

  if schnitt {
    kante((5, 1, 2), (5, 5, 2), 1.5pt + orange)
    kante((5, 5, 2), (1, 5, 2), 1.5pt + orange)
    schrift((5, 1, 2), text(orange, $E$), dx: -16pt, dy: -8pt)
  }

  for (p, name, dx, dy) in ((A, $A$, -15pt, -4pt), (B, $B$, 3pt, 5pt), (C, $C$, 6pt, -14pt), (D, $D$, -14pt, -13pt), (S, $S$, -4pt, -17pt)) {
    let (x, y) = bild(p)
    place(top + left, dx: x - 2.2pt, dy: y - 2.2pt, circle(radius: 2.2pt, fill: black))
    schrift(p, name, dx: dx, dy: dy)
  }
})

= Beispiel Geometrie: Lösung

#teil("a")[
  $ arrow(B C) times arrow(B S) = vec(-6, 0, 0) times vec(-3, -3, 6) = vec(0, 36, 18) = 18 dot vec(0, 2, 1) $
  Punktprobe mit $C(0|6|0)$ ergibt $2 x_2 + x_3 = 12$.
]

#teil("b")[
  Mit den Normalenvektoren $arrow(n)_1 = vec(0, 2, 1)$ und $arrow(n)_2 = vec(0, 0, 1)$ gilt
  $ cos phi = abs(arrow(n)_1 dot arrow(n)_2) / (abs(arrow(n)_1) dot abs(arrow(n)_2)) = 1 / sqrt(5), quad phi approx 63","4 degree. $
]

#teil("c")[
  $ d = abs(2 dot 0 + 0 - 12) / sqrt(0^2 + 2^2 + 1^2) = 12 / sqrt(5) approx 5","37 $
]

#teil("d")[
  #align(center, pyramide(schnitt: true))
  Von jeder Grundecke bis $E$ legt man ein Drittel des Weges zur Spitze zurück, denn $2 = 1/3 dot 6$. Zum Beispiel ist
  $ arrow(O A) + 1/3 arrow(A S) = vec(6, 0, 0) + 1/3 vec(-3, 3, 6) = vec(5, 1, 2). $
  Die Eckpunkte sind $(5|1|2)$, $(5|5|2)$, $(1|5|2)$ und $(1|1|2)$. Die Schnittfläche ist ein Quadrat mit der Seitenlänge $4$ und dem Inhalt $16$.

  $ V = V_"ganz" - V_"oben" = 1/3 dot 36 dot 6 - 1/3 dot 16 dot 4 = 72 - 64/3 = 152/3 approx 50","7 $
]
