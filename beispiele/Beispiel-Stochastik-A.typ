// Beispiel-Stochastik: Glücksrad (MATHINO)
#set page(margin: 2cm)
#set text(lang: "de", size: 11pt)
#show link: set text(fill: rgb("#1a6fd4"))
#let teil(name, body) = grid(columns: (1.6em, 1fr), row-gutter: 0.6em, strong[#name)], body)

= Beispiel Stochastik: Glücksrad
Übung #sym.dot.c Stochastik #h(1fr) _mit Taschenrechner_

Ein Glücksrad zeigt bei jeder Drehung mit der Wahrscheinlichkeit $p = 0.3$ einen Gewinn. Es wird 50-mal gedreht. Die Zufallsgröße $X$ gibt die Anzahl der Gewinne an.

#teil("a")[Berechnen Sie den Erwartungswert und die Standardabweichung von $X$.]

#teil("b")[Bestimmen Sie die Wahrscheinlichkeit dafür, dass die Anzahl der Gewinne höchstens um eine Standardabweichung vom Erwartungswert abweicht.]

#teil("c")[Beschreiben Sie, wie sich das Säulendiagramm der Verteilung verändert, wenn das Rad statt 50-mal 200-mal gedreht wird.]

#v(1em)
Zum Ausprobieren: #link("binomial.html?n=50&p=0.3")[Simulation öffnen]
