# MATHINO: Anleitung für Lehrkräfte

**MATHINO basiert auf Typst.** Alle Aufgaben und Lösungen werden in dieser Sprache geschrieben.

[Typst](https://typst.app/) ist ein freies Satzsystem, ähnlich wie LaTeX, aber leichter zu lernen. Du schreibst einfachen Text mit ein paar Zeichen für die Gestaltung, und daraus entsteht sofort eine fertig gesetzte Seite. Besonders gut kann Typst Formeln: Aus `$x^2 - 4x + 3$` wird ein sauber gesetzter Term. Installieren musst du nichts, Typst ist in MATHINO schon enthalten.

Zum Einstieg gibt es ein kurzes [Tutorial auf Englisch](https://typst.app/docs/tutorial/). Für die ersten Aufgaben reicht die Vorlage weiter unten.

In MATHINO stellst du Aufgaben mit Lösungen für deine Klassen bereit. Die Schüler üben selbstständig und schätzen sich mit einer Ampel ein. Was sie sehen, steht in der [Anleitung für Schüler](anleitung-schueler.md).

- [Überblick](#überblick)
- [Klassen anlegen und Buckets freigeben](#klassen-anlegen-und-buckets-freigeben)
- [Aufgaben schreiben](#aufgaben-schreiben)
- [Word-Dokumente umwandeln](#word-dokumente-umwandeln)
- [Material verlinken: PDFs und Simulationen](#material-verlinken-pdfs-und-simulationen)
- [Arbeitspakete, Wünsche und Rückmeldungen](#arbeitspakete-wünsche-und-rückmeldungen)
- [Aufgabentypen und Tags](#aufgabentypen-und-tags)
- [Häufige Fragen](#häufige-fragen)

## Überblick

MATHINO unterscheidet drei Dinge:

- **Bucket:** eine Sammlung von Aufgaben zu einem Thema. Er bleibt über Jahre bestehen.
- **Klasse:** eine Gruppe von Schülern. Sie wechselt mit dem Schuljahr.
- **Arbeitspaket:** ausgewählte Aufgaben für eine Klasse, meist mit einer Frist.

Ordne Buckets deshalb nach Themen und nicht nach Klassen. Im nächsten Schuljahr gibst du sie nur für die neue Klasse frei.

Wer was darf, hängt von der Rolle ab:

| Rolle | Darf |
|---|---|
| reader | Aufgaben ansehen, Ampeln setzen, Wünsche schicken. Das ist die Rolle für Schüler. |
| viewer | zusätzlich den Typst-Quelltext lesen |
| editor | zusätzlich Aufgaben im Bucket schreiben und ändern |
| Administrator | alles, auch Buckets, Klassen, Arbeitspakete und Einstellungen |

Die ersten drei Rollen gelten für einen einzelnen Bucket. Diese Anleitung ist für Administratoren geschrieben.

## Klassen anlegen und Buckets freigeben

**Klasse anlegen**

1. Öffne **Einstellungen → Gruppen → Neue Klasse** und gib ihr einen Namen, zum Beispiel „Physik 7c“.
2. Wähle eine Farbe und ein kurzes Kürzel für die Leiste links.
3. Trage die Benutzernamen der Schüler ein, oder setze unter **Enthält die Gruppen** den Haken bei der passenden Gruppe vom Schulserver.

Gruppen vom Schulserver kennt MATHINO erst, wenn sich jemand daraus angemeldet hat. Du kannst die Klasse schon vorher anlegen und die Gruppe später dazunehmen.

**Zwischen Klassen wechseln**

Ganz links stehen deine Klassen untereinander. Mit einem Klick bekommt MATHINO die Farbe der Klasse und zeigt nur ihre Buckets und Pakete. **Alle** zeigt wieder alles. Schüler sehen diese Leiste nur, wenn sie in mehreren deiner Klassen sind, und nur mit ihren eigenen Klassen. Sie lesen dort den Namen der Klasse, wähle ihn also entsprechend.

![Links die Leiste mit den Klassen, daneben die Buckets der Klasse K1 Mathe LF und rechts die Übersicht der Aufgaben](bilder/klassen.png)

**Bucket freigeben**

Klicke auf das **Auge** neben dem Bucket und setze den Haken bei der Klasse. Das gilt sofort. Ohne Haken sehen ihn nur Administratoren.

Ein Bucket kann für mehrere Klassen freigegeben sein. Fehlt dir einer in der Ansicht einer Klasse, ist er für sie nicht freigegeben. Unter **Alle** findest du ihn.

**Mehrere Buckets zusammen ansehen**

Klicke mit gedrückter Strg-Taste auf weitere Buckets, auf dem Tablet hältst du den Finger kurz darauf. Die Übersicht zeigt dann die Aufgaben aus allen. In der Liste sind diese Buckets farbig markiert, und der Knopf oben links nennt dieselben. **Aktueller Bucket** in der Übersicht führt zurück zu einem einzigen.

## Aufgaben schreiben

Einen neuen Bucket legst du über den Knopf mit dem Bucket-Namen oben links an. Fertige Dateien ziehst du einfach vom Rechner auf den Bucket. Eine neue Datei bekommst du mit dem **Plus** über der Liste. Sind mehrere Buckets markiert, fragt MATHINO, in welchen sie soll.

**Der Dateiname entscheidet, was eine Datei ist:**

| Ende des Namens | Bedeutung |
|---|---|
| `Tangente-A.typ` | Aufgabe, erscheint in der Übersicht und bekommt Ampeln |
| `Tangente-L.typ` | Lösung zu dieser Aufgabe, in der Liste hinter dem **+** versteckt |
| `Formelsammlung.typ` | anderer Inhalt, zum Beispiel ein Skript. Er bekommt nur dann eine Ampel, wenn er einen Aufgabentyp hat |

Mit dem Stift neben der Datei änderst du das auch später noch.

**Vorlage für eine Aufgabe:**

```typst
// Tangente: Tangente an eine Parabel
// Typ: Ana
#set page(margin: 2cm)
#set text(lang: "de", size: 11pt)
#let teil(name, body) = grid(columns: (1.6em, 1fr), strong[#name)], body)

= Tangente an eine Parabel
Übung

#teil("a")[Bestimmen Sie die Ableitung von $f(x) = x^2 - 4x + 3$.]

#teil("b")[Berechnen Sie die Steigung an der Stelle $x = 3$.]
```

MATHINO liest daraus:

- den **Titel** aus der ersten Zeile, hinter dem Doppelpunkt,
- den **Aufgabentyp** aus der Zeile `// Typ: Ana`. Am einfachsten wählst du ihn über den Stift neben der Datei, dann schreibt MATHINO die Zeile selbst. Im fertigen Blatt ist sie nicht zu sehen,
- die **Teile**, die je eine eigene Ampel bekommen, aus `#teil("a")` am Zeilenanfang.

Ohne Teile bekommt die ganze Aufgabe eine einzige Ampel.

**Inhalte bewerten lassen:** Auch bei einem Skript oder einer Zusammenfassung können die Schüler einschätzen, ob sie alles verstanden haben. Gib der Datei dazu über den Stift einen Aufgabentyp. Dann erscheint sie mit einem Buch-Symbol in der Übersicht, bekommt eine Ampel und zählt bei „bearbeitet“, in der Statistik und in Arbeitspaketen mit. Eine Formelsammlung, die niemand abhaken soll, lässt du einfach ohne Typ.

![Die Übersicht mit der Aufgabe Schall und den beiden Inhalten Tonhöhe und Was ist Schall, rechts oben die Knöpfe für die Aufgabentypen](bilder/inhalte.png)

**Bilder** ziehst du auf den Bucket, sie landen im Ordner „Bilder“. Von dort ziehst du sie in den Editor, MATHINO schreibt die passende Zeile hinein. So wird ein Bild zentriert:

```typst
#align(center, image("/bilder/versuch.png", width: 50%))
```

MATHINO speichert beim Schreiben von selbst.

**Reihenfolge ändern:** Ziehe eine Datei oder einen Ordner an den Punkten links vor dem Symbol nach oben oder unten. Die Schüler sehen dieselbe Reihenfolge, auch in der Übersicht. Die Lösung wandert mit ihrer Aufgabe mit, neue Dateien kommen ans Ende.

**Mehrere Dateien auf einmal:** Klicke die erste Datei an und dann mit gedrückter Strg-Taste weitere im selben Ordner (am Mac die Befehlstaste), auf dem Tablet hältst du den Finger kurz darauf. Für eine ganze Reihe klickst du die erste Datei an und die letzte mit gedrückter Umschalttaste, dann ist auch alles dazwischen markiert. Ziehe eine davon auf einen Ordner oder einen anderen Bucket, dann wandern alle mit, auch die versteckten Lösungen markierter Aufgaben. Unter der Liste steht, wie viele markiert sind; die Esc-Taste hebt die Markierung auf.

**Papierkorb:** Gelöschtes landet im Papierkorb ganz unten im Bucket, mit dem Papierkorb-Symbol, der Entf-Taste oder durch Ziehen. Mit **Rückgängig** holst du es gleich zurück, später klickst du auf den Papierkorb und legst es dort wieder an seinen Platz. Nach 30 Tagen wird es endgültig gelöscht. Die Ampeln der Schüler bleiben beim Zurücklegen erhalten, und Schüler sehen den Papierkorb nicht.

⚠️ Alles, was in einem freigegebenen Bucket liegt, sehen die Schüler sofort. Eine Lösung, die noch niemand sehen soll, sperrst du deshalb vorher.

**Lösung bis zu einer Zeit sperren**

1. Klicke auf den Stift neben der Aufgabe oder der Lösung und dann auf **Lösung sperren …**.
2. Wähle Tag und Uhrzeit und klicke auf **Sperren**.

Bis dahin sehen die Schüler statt des **+** ein Schloss. Beim Draufklicken steht dort „Gesperrt bis …“. Danach geht die Lösung von selbst auf. Über denselben Weg änderst du die Zeit oder gibst die Lösung sofort frei. Die Zeit kannst du auch festlegen, bevor du die Lösung hochlädst.

## Word-Dokumente umwandeln

MATHINO macht aus einem Word-Dokument eine Typst-Datei. Das Dokument selbst wird nicht gespeichert.

1. Ziehe die `.docx`-Datei auf den Bucket, oder klicke auf das **Plus** über der Liste und dann auf **Aus Word-Dokument**.
2. Prüfe den Namen und wähle Art und Aufgabentyp. Mit dem Häkchen übernimmst du Seitenränder und Schriftgröße aus dem Word-Dokument.
3. Klicke auf **Umwandeln**. Danach öffnet sich die neue Datei.

![Fenster Aus Word-Dokument mit Name, Art, Aufgabentyp und dem Häkchen für Seitenränder und Schriftgröße](bilder/word.png)

Formeln, Tabellen und Bilder werden übernommen. „Aufgabe 1“ und Teile wie a), b) erkennt MATHINO und gibt ihnen Ampeln.

Das geht verloren, MATHINO weist dich danach darauf hin:

- Zeichnungen, Formen und Diagramme. Speichere sie in Word als Bild und ziehe sie auf den Bucket.
- Formeln aus MathType oder dem alten Formel-Editor
- Kopf- und Fußzeilen
- Textfelder. Ihr Text steht als Kommentar am Ende der Datei.

Mit welchen Zeilen die neuen Dateien beginnen, etwa für Ränder, Schriftgröße und Tabellen, legst du unter **Einstellungen → Verwaltung → Word-Dokumente** fest.

Vergleiche das Ergebnis einmal mit deinem Dokument, vor allem die Formeln. Ältere `.doc`-Dateien speicherst du vorher in Word als `.docx`.

## Material verlinken: PDFs und Simulationen

**PDFs in der Liste:** Ziehe ein PDF auf den Bucket oder einen Ordner. Es steht dann zwischen den Typst-Dateien und lässt sich an den sechs Punkten genauso verschieben. **Die Schüler sehen es sofort.** Soll es erst später erscheinen, klicke auf den Stift daneben und dann auf **Für Schüler sperren**.

Ein PDF zählt als Inhalt. Wählst du über den Stift einen **Aufgabentyp**, erscheint es auch in der Übersicht und die Schüler können es wie eine Aufgabe mit der Ampel bewerten. Eigene Teile hat ein PDF nicht, es bekommt eine Ampel für das Ganze.

**PDF aufteilen:** Hat ein PDF mehrere Kapitel, mach daraus einzelne Dateien.

1. Klicke nach dem Ablegen auf **Aufteilen** in der Meldung unten rechts oder später auf den Stift und **Aufteilen**.
2. Klicke auf die Schere vor jeder Seite, mit der ein neuer Abschnitt beginnt.
3. Gib den Abschnitten Namen und auf Wunsch einen Aufgabentyp.
4. Klicke auf **In … Dateien aufteilen**. Das ganze PDF kommt in den Papierkorb, außer du setzt den Haken bei **Ganzes PDF zusätzlich behalten**.

Geschnitten wird nur zwischen ganzen Seiten. Fang ein neues Kapitel in deinen Notizen also auf einer neuen Seite an.

**Material:** Was die Schüler nicht in der Liste sehen, sondern nur über einen Link in einer Aufgabe öffnen sollen, gehört in den Ordner „Material“. Dort liegen auch die Simulationen. Eine Simulation ist eine einzelne HTML-Datei.

1. Ziehe die Datei auf den Ordner „Material“. Simulationen landen von selbst dort, auch wenn du sie auf den Bucket ziehst.
2. Öffne die Aufgabe im Editor.
3. Ziehe die Datei aus der Liste an die gewünschte Stelle. MATHINO schreibt den Link hinein.

Du kannst die Datei auch direkt vom Rechner in den Editor ziehen, dann kommt sie in den Ordner „Material“. Auch PDFs aus der Liste lassen sich so verlinken. Ein Klick auf den Link öffnet sie neben der Aufgabe.

Von Hand sehen die Links so aus. Bei einer Simulation sind hinter dem Fragezeichen Startwerte möglich, wenn sie diese auswertet:

```typst
#link("formelsammlung.pdf")[Formelsammlung öffnen]
#link("binomial.html?n=50&p=0.3")[Simulation öffnen]
```

**PDFs aus Goodnotes** sind oft riesig. MATHINO verkleinert sie auf deinem Gerät, bevor es sie hochlädt, und zeigt danach zum Beispiel „16,4 MB → 0,5 MB“. Die Handschrift bleibt beim Vergrößern scharf. Dauert es dir zu lange, klickst du auf **Original hochladen**. Scans und Fotos werden dadurch kaum kleiner, sie kommen unverändert an.

Den Ordner musst du nicht angeben. Eine Datei mit demselben Namen ersetzt die alte, wenn du sie an dieselbe Stelle ziehst.

- Die Schüler sehen den Ordner „Material“ nicht in der Liste, dürfen die Dateien darin aber öffnen. Lösungen gehören erst hinein, wenn sie sichtbar sein dürfen.
- Material gilt für seinen Bucket. Brauchst du es in mehreren, ziehe es auf jeden davon.
- Eine Simulation muss alles in dieser einen Datei enthalten. Sie hat keinen Zugriff auf das Internet, deshalb funktionieren eingebettete GeoGebra-Applets nicht.
- Von einem PDF zeigt MATHINO höchstens die ersten 200 Seiten. Herunterladen lässt es sich vollständig.
- Damit PDFs schnell aufgehen, bereitet der Server die Seiten gleich nach dem Hochladen vor und hebt sie auf. Abschalten lässt sich das unter **Einstellungen → Verwaltung → PDF-Dateien**, dann löscht er die vorbereiteten Bilder wieder.

## Arbeitspakete, Wünsche und Rückmeldungen

**Arbeitspaket schnüren**

1. Öffne die **Übersicht** und klicke auf **Paket schnüren**.
2. Setze Haken bei den Aufgaben, auch aus mehreren Buckets. Ein Klick auf eine Karte zeigt die Aufgabe.
3. Klicke auf **Weiter**, gib einen Titel und eine Frist ein und wähle die Klasse.
4. Mit **Austeilen** sehen es die Schüler sofort.

![Fenster Neues Paket mit Titel, Frist, Klassen und zwei ausgewählten Aufgaben](bilder/paket.png)

Ab fünf Personen in der Klasse zeigt MATHINO, wie viele fertig sind. Wer das ist, siehst du nicht. Fertig ist, wer jedem Teil eine Ampel gegeben hat, egal in welcher Farbe.

**Wünsche**

Möchte ein Schüler eine Aufgabe genauer besprechen, schickt er dir einen Wunsch, mit seinem Namen. Am Zahnrad erscheint dann ein roter Punkt. Die Liste steht unter **Einstellungen → Wünsche**, mit **Erledigt** verschwindet der Eintrag bei euch beiden.

**Statistik**

Unter **Statistik** wählst du oben eine Klasse oder einen einzelnen Bucket. Bei einer Klasse zählen alle Buckets, die für sie freigegeben sind. Hast du links schon eine Klasse gewählt, ist sie gleich eingestellt. Du siehst dort deine eigenen Ampeln, nicht die der Schüler.

**Rückmeldung einholen**

Unter **Statistik → Rückmeldung** fragst du eine Klasse, wie bestimmte Aufgaben gelaufen sind. Inhalte lassen sich dabei nicht auswählen. Das ist freiwillig und ohne Namen. Ein Ergebnis gibt es erst nach dem Ende und ab fünf Abgaben.

**Was du nicht siehst:** Die Ampeln, das Datum und die eigenen Tags einzelner Schüler zeigt MATHINO keiner Lehrkraft. Sie sind auf dem Server gespeichert; wer ihn betreibt, könnte sie dort nachsehen.

## Aufgabentypen und Tags

Beides legst du unter **Einstellungen → Verwaltung** fest.

**Aufgabentypen** haben ein Kürzel, einen Namen und eine Farbe, zum Beispiel „Aku“ für Akustik. An der Farbe erkennst du den Typ in der Liste und in der Übersicht.

So gibst du einer Datei einen Typ:

1. Klicke in der Liste auf den **Stift** neben der Datei.
2. Wähle unter **Aufgabentyp** den passenden aus, oder **kein Typ**.

![Das Menü am Stift mit der Art der Datei und den Aufgabentypen Theorie, Experiment und Akustik](bilder/typ-waehlen.png)

MATHINO schreibt dann eine Zeile wie `// Typ: Exp` in die Datei. Du kannst sie auch selbst schreiben, mit dem Kürzel oder dem ganzen Namen. Im fertigen Blatt sieht man sie nicht. Ohne diese Zeile sucht MATHINO den Typ hinter einem Mittelpunkt (`#sym.dot.c Analysis`) und danach als Kürzel im Dateinamen, zum Beispiel `2024-Ana-1-A.typ`. Jede Datei hat höchstens einen Typ, und eine Lösung übernimmt den ihrer Aufgabe.

In der Übersicht steht für jeden Typ, der dort vorkommt, ein farbiger Knopf. Ein Klick zeigt nur diese Aufgaben und Inhalte, ein zweiter wieder alle.

Jede Klasse kann eigene Typen haben: Wähle über der Liste die Klasse und füge sie dort hinzu. Unter **Für alle Klassen** stehen die Typen, die überall gelten. Mit dem Symbol mit den Personen legst du fest, welche Klassen einen Typ haben. In einem Bucket erkennt MATHINO dann nur die Typen der Klassen, für die er freigegeben ist. Solange er für keine Klasse freigegeben ist, erkennt es alle.

**Tags** sind Etiketten, nach denen man in der Übersicht filtern kann:

- Tags mit **nur Admin** setzt du, und alle sehen sie, zum Beispiel „Prüfung“.
- Alle anderen setzt jeder für sich, zum Beispiel „Wiederholen“. Was die Schüler damit markieren, siehst du nicht.

## Häufige Fragen

**Meine Aufgabe erscheint nicht in der Übersicht.** Der Dateiname muss mit `-A.typ` enden, mit großem A. Andere Inhalte erscheinen, sobald du ihnen über den Stift einen Aufgabentyp gibst.

**Der Knopf für einen Aufgabentyp fehlt in der Übersicht.** Dann hat in den angezeigten Buckets noch keine Aufgabe und kein Inhalt diesen Typ. Ist nur eine einzelne Karte zu sehen, klicke zuerst auf **Alle Aufgaben zeigen**.

**Ein Aufgabentyp fehlt am Stift.** Er gehört dann zu einer anderen Klasse. Prüfe unter **Einstellungen → Verwaltung** das Symbol mit den Personen und am Auge, für wen der Bucket freigegeben ist.

**Die Ampeln für a, b und c fehlen.** `#teil("a")` muss am Anfang einer Zeile stehen.

**Die Schüler sehen einen Bucket nicht.** Prüfe das Auge neben dem Bucket und unter **Einstellungen → Gruppen**, ob die Schüler zur Klasse gehören.

**Das Schuljahr ist zu Ende.** Lege die neue Klasse an und setze beim Auge den Haken bei ihr statt bei der alten. Die Aufgaben bleiben, wie sie sind. Zum Archivieren siehe die nächste Frage.

**Kann ich einen Bucket sichern?** Ja, mit **Herunterladen** in der Leiste oben bekommst du ihn als ZIP-Datei. Die Ampeln der Schüler sind darin nicht enthalten.

**Kann ich mehrere Buckets auf einmal archivieren?** Ja. Markiere sie links mit Strg und Klick, auf dem Tablet durch langes Tippen, und klicke dann auf **Herunterladen**. Im Archiv liegt für jeden Bucket eine eigene ZIP-Datei, die du später einzeln wieder importieren kannst. Dazu kommen die Einstellungen, Klassen, Arbeitspakete und Schriften zum Nachsehen. Passwörter, Namen von Schülern und ihre Ampeln sind nicht dabei.

**Ein Bild fehlt nach dem Verschieben.** Ziehst du eine Aufgabe in einen anderen Ordner desselben Buckets, passt MATHINO die Pfade zu ihren Bildern an. In einen anderen Bucket musst du die Bilder mit verschieben.

**Etwas klemmt.** Lade die Seite neu. Hilft das nicht, notiere die Meldung und die Version, sie steht unter **Einstellungen → Über**.
