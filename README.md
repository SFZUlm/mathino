<img src="tino/static/img/icon.svg" alt="M mit Ampelfarben, das Symbol von MATHINO" width="120">

# MATHINO

**Aufgaben, Lösungen und Skripte mit [Typst](https://typst.app/) aufbereiten und Schülern bereitstellen.**
Lehrkräfte schreiben direkt im Browser. Schülerinnen und Schüler rechnen die Aufgaben, vergleichen sie mit der Lösung und halten fest, was sie schon können.

> MATHINO basiert auf **[TINO](https://github.com/confirm/tino)** (Version 1.26.0) der [confirm IT](https://confirm.ch), einem gemeinsamen Typst-Editor im Browser, und wurde für den Einsatz in der Schule wesentlich verändert. Ohne diese Arbeit gäbe es MATHINO nicht. MATHINO ist kein Angebot von confirm und wird von dort nicht betreut.

*English: MATHINO is based on TINO, a collaborative Typst editor, and was changed substantially for use at school: a reader role without access to the source, two previews side by side, and a personal progress overview for every student. Licensed under the AGPL-3.0, like TINO.*

**[Anleitung für Schüler](docs/anleitung-schueler.md)** · **[Anleitung für Lehrkräfte](docs/anleitung-lehrkraefte.md)**

![Aufgabe und Lösung nebeneinander](bilder/vergleich.png)

## Die Grundlage: Skripte in Typst

**Alles in MATHINO baut auf Typst auf.** Typst ist eine Sprache für Dokumente: Man schreibt einfachen Text, und daraus wird eine sauber gesetzte Seite mit Formeln, Tabellen und Zeichnungen. Es leistet Ähnliches wie LaTeX, ist aber leichter zu lernen und viel schneller.

![Der Editor: in der Mitte der Typst-Text einer Aufgabe, rechts daneben die fertig gesetzte Seite](bilder/editor.png)

**Das ist kein WYSIWYG wie in Word:** Man formatiert nicht auf der fertigen Seite, sondern schreibt Text mit einfachen Zeichen. `= Tangente an eine Parabel` wird zur Überschrift, `*Grenzwert*` wird fett und `$x^2$` eine Formel. Das Ergebnis erscheint kurz nach dem Tippen daneben. Knöpfe über dem Text helfen bei Fettdruck, Listen, Tabellen, Bildern und Formeln. Das braucht etwas Eingewöhnung, dafür gelingen Formeln schnell, und das Layout verrutscht nicht.

- **Aufbereiten:** Aufgabe und fertige Seite stehen nebeneinander. Aufgaben, ausführliche Lösungen und ganze Skripte entstehen auf dieselbe Weise und sehen einheitlich aus. Eigene Vorlagen und Bibliotheken, etwa für 3D-Zeichnungen, lassen sich einbinden.
- **Bereitstellen:** Was gespeichert ist, ist sofort für die Schüler da, geordnet nach Themen und mit der Lösung daneben. Sie sehen nur die fertige Seite, auf dem Tablet wie am PC, und können sie als PDF laden. Lösungen lassen sich bis zu einem Zeitpunkt sperren.
- **Pflegen:** Ein Fehler ist an einer Stelle verbessert, und alle haben die neue Fassung. Niemand muss Blätter neu verteilen.

Vorhandenes geht nicht verloren: Word-Dokumente wandelt MATHINO in Typst um, und PDFs stehen direkt neben den Aufgaben.

## Schlank gebaut: Dateien statt Datenbank

**MATHINO braucht keine Datenbank.** Alles liegt als gewöhnliche Dateien in einem Ordner: Aufgaben und Lösungen als Typst-Dateien, dazu Bilder, PDFs und Simulationen. Auch Einstellungen, Klassen und Ampeln sind kleine Textdateien. Das ganze Programm läuft in einem einzigen Docker-Container.

- **Schlank:** Es gibt nur ein Programm einzurichten, zu aktualisieren und zu sichern. Ein kleiner Server zu Hause oder in der Schule genügt.
- **Leicht zu kopieren:** Ein Bucket, also ein Ordner mit Aufgaben, lässt sich als ZIP-Datei herunterladen und in einem anderen MATHINO wieder importieren. Einzelne Dateien zieht man einfach in die Liste.
- **Leicht auszutauschen:** So können Lehrkräfte Aufgaben und Lösungen untereinander weitergeben, auch wenn jede ihr eigenes MATHINO betreibt. Die Einträge der Schüler sind in der ZIP-Datei nicht enthalten. Nutzt eine Aufgabe eine eigene Bibliothek oder eine Simulation aus dem Bucket `packages`, gibt man diese mit weiter.
- **Unabhängig:** Die Dateien lassen sich auch ohne MATHINO öffnen und bearbeiten, mit jedem Texteditor und mit Typst.

**Wofür es gedacht ist:** für eine Lehrkraft oder ein kleines Team mit einigen Klassen. Zwei Klassen gleichzeitig, also rund 60 Personen, sind kein Problem. Für Hunderte Schüler zur selben Zeit oder als Plattform für eine ganze Schule ist MATHINO nicht gebaut.

> Beim Austausch das Urheberrecht beachten: Eigene Aufgaben darf man weitergeben, Prüfungsaufgaben und Texte aus Schulbüchern oft nicht.

## Selbsteinschätzung mit der Ampel

**Die Ampeln sind ein wichtiges Werkzeug zur Selbsteinschätzung:** Nach jedem Aufgabenteil halten die Schülerinnen und Schüler ehrlich für sich fest, ob sie ihn können (grün), ob noch Lücken da sind (gelb) oder ob er ihnen schwerfällt (rot). Dazwischen gibt es zwei halbe Schritte, dann leuchten zwei Lämpchen. So sehen sie selbst, was schon sitzt und was sie vor der Prüfung noch einmal üben sollten.

![Aufgabe einschätzen](bilder/einschaetzen.png)

**Tags** ordnen Aufgaben zusätzlich, zum Beispiel für die nächste Prüfung. Administratoren legen sie mit Farbe fest. Manche setzen nur sie, dann gelten sie für alle; die übrigen, etwa „Wiederholen“, setzt jeder für sich.

**Jeder Aufgabenteil bekommt ein Datum.** So lässt sich gut Buch führen, was schon gemacht ist und was im Kurs noch nicht behandelt wurde. Ältere Teile behalten ihr Datum, auch wenn später weitere dazukommen, und jede Angabe lässt sich wieder löschen, einzeln oder mit dem kleinen Knopf rechts oben auf der Karte für die ganze Aufgabe.

**Schaltet man nur die Übersicht ein, sieht man alle Aufgaben als Kacheln** und kann sie filtern:

- nach einem Zeitraum: Was wurde in den letzten Wochen gerechnet?
- nach gut gelösten Aufgaben (grün) und nach solchen, die man eher wiederholen sollte (gelb und rot)
- nach allem, was noch offen ist
- nach Tags

Jede Auswahl gibt es auch als CSV-Datei für die Tabellenkalkulation.

Sind alle Teile einer Aufgabe bearbeitet und eingeschätzt, bekommt ihre Kachel einen gelben Rahmen; die Farbe legen Administratoren fest.

Die Aufgabe bleibt beim Einschätzen neben ihrer Kachel sichtbar. Die Einschätzung gehört dem Schüler: Jeder sieht nur seine eigene Liste.

**Die Statistik zeigt, wo noch Lücken sind:** Für jedes Thema steht dort, wie viele Teile bearbeitet sind und wie gut sie gelungen sind, dazu der zeitliche Verlauf nach Aufgabentypen, eine Einschätzung der Regelmäßigkeit (vom Gelegenheitstäter bis zum Arbeitstier) und eine Liste zum Wiederholen. Auch sie sieht nur der Schüler selbst.

![Statistik](bilder/statistik.png)

## Was MATHINO anders macht als TINO

- **Übersicht:** alle Aufgaben eines Buckets und die Inhalte mit Aufgabentyp als Kacheln, mit einer kleinen Ampel je Aufgabenteil (gekonnt, noch Lücken, schwierig), Datum, Suche in Aufgaben- und Lösungstexten, wahlweise über mehrere Buckets (Strg+Klick in der Liste), Auswahl nach Aufgabentyp, Filter und CSV-Export; neben einer Vorschau nur die Kachel der offenen Aufgabe
- **Eigene Liste für jeden:** Jeder Benutzer sieht und ändert nur seine eigenen Einträge
- **Weitermachen, wo man aufgehört hat:** MATHINO merkt sich für jede Person die offenen Aufgaben, auch beim Wechsel zwischen PC und iPad
- **Arbeitspakete:** Administratoren stellen in der Übersicht Aufgaben aus einem oder mehreren Buckets zusammen und geben sie mit einer Frist an Gruppen. Die Schüler sehen ihre Pakete mit Links zu den Aufgaben, Bearbeitetes wird grau, und die Statistik zeigt, was noch offen ist. Offene Pakete stehen auch links unter der Bucket-Liste
- **Wünsche:** Wer eine Aufgabe genauer ansehen möchte, schickt das mit einem Knopf über der Seite an eine Lehrkraft, mit Namen und auf Wunsch einem kurzen Text. Dort erscheint ein roter Punkt am Zahnrad, die Liste steht in den Einstellungen
- **Rückmeldung, freiwillig und anonym:** Lehrkräfte fragen einzelne Gruppen, wie bestimmte Aufgaben liefen. Wer mag, schickt seine Ampeln ohne Namen und Uhrzeit. Ein Ergebnis gibt es erst nach dem Ende der Abstimmung und ab fünf Abgaben, danach werden die einzelnen Abgaben gelöscht
- **Rolle `reader`:** sieht nur das fertige Dokument, nie den Typst-Quelltext
- **Vorschau 1 und Vorschau 2:** zwei Dokumente nebeneinander, auch aus verschiedenen Buckets; die Fenster lassen sich per Ziehen tauschen und in der Breite verändern, auch mit dem Finger auf dem Tablet
- **Dateiliste:** alle Buckets auf einmal, Farbe und Symbol je Thema, Lösungen eingerückt, Durchschnitt der eigenen Einschätzung; bei Bedarf eingeklappt
- **Aufgaben und Inhalte:** Aufgaben bekommen Ampeln; andere Dokumente, etwa ein Skript, stehen mit eigenem Symbol in der Liste und bekommen Ampeln, sobald sie einen Aufgabentyp haben
- **Einstellungen:** Hell oder Dunkel, Deutsch oder Englisch, Schriftgröße, Papier abdunkeln, Ränder in Vorschau und PDF abschneiden; für Administratoren auch Farben, Tags, Aufgabentypen, die Erkennung der Aufgabenteile und API-Schlüssel
- **Gruppen:** Administratoren sehen, wer zu welcher Gruppe gehört, legen eigene Gruppen an und fassen mehrere zu einer zusammen; das Auge an jedem Bucket zeigt mit Häkchen, wer ihn sehen darf
- **Aufgabentypen:** Ein Klick auf den Stift neben einer Datei wählt den Typ; er färbt Liste, Übersicht und Statistik und dient als Filter. Typen gelten für alle Klassen oder nur für einzelne
- **Klassen:** Jede Gruppe lässt sich als Klasse kennzeichnen. In der Leiste ganz links wählen Administratoren dann eine Klasse aus: MATHINO bekommt deren Farbe und zeigt nur ihre Buckets und Arbeitspakete; auch die Statistik lässt sich nach Klassen auswählen. An den Zugriffsrechten ändert das nichts. Schüler bekommen dieselbe Leiste mit ihren eigenen Klassen, sobald sie in mehreren sind
- **Buckets sichern und übertragen:** als ZIP-Datei herunterladen und wieder importieren, nur für Administratoren. Sind mehrere markiert, kommen alle zusammen in ein Archiv, dazu die Einstellungen, Klassen und Arbeitspakete, aber keine Passwörter und nichts über einzelne Schüler
- **Bilder:** eigener Ordner je Bucket mit Übersicht, Einfügen per Ziehen
- **PDFs in der Liste:** Ein PDF, das man auf einen Bucket oder Ordner zieht, steht dort zwischen den Typst-Dateien, lässt sich genauso anordnen und ist für Schüler sichtbar. Es zählt als Inhalt: Mit einem Aufgabentyp erscheint es in der Übersicht und bekommt eine Ampel. Mehrseitige PDFs lassen sich in einem Fenster mit allen Seiten als Kacheln in einzelne Dateien aufteilen. Über den Stift wählt man den Typ oder sperrt es bis zu einer Zeit
- **Material:** Simulationen (HTML-Dateien) und PDFs, die nur verlinkt werden sollen, liegen in jedem Bucket im Ordner „Material“, den Schüler nicht in der Liste sehen. Sie öffnen sich neben der Aufgabe, über einen Link in der Typst-Datei wie `#link("formelsammlung.pdf")[Formelsammlung öffnen]` oder `#link("binomial.html?n=50&p=0.3")[Simulation öffnen]`; aus der Liste in den Editor gezogen schreibt MATHINO ihn selbst. Material für mehrere Buckets kommt in den Ordner `material` des Buckets `packages`; das dürfen alle Angemeldeten öffnen. Simulationen laufen abgeschottet: ohne Zugriff auf MATHINO, die Anmeldung oder das Internet, deshalb muss alles in der einen Datei stehen
- **PDFs aus Goodnotes werden klein:** Beim Ablegen verkleinert der Browser ein PDF mit Handschrift vor dem Hochladen, oft auf einen kleinen Bruchteil. Die Schrift bleibt beim Vergrößern scharf. Das macht [ShrinkNotes](https://github.com/hermelin-codes/shrinknotes) (MIT), das in MATHINO enthalten ist
- **Word-Dokumente:** Eine `.docx` auf einen Bucket ziehen (oder **+ → Aus Word-Dokument**) macht daraus eine Typst-Datei, mit Formeln, Tabellen und Bildern. „Aufgabe 1“ und Teile wie `a)` werden erkannt und bekommen Ampeln. MATHINO sagt, was dabei verloren geht, etwa Textfelder, Zeichnungen und Formeln aus MathType. Die Umwandlung macht [Pandoc](https://pandoc.org) (GPL-2.0-or-later)
- **Lösungen sperren:** Über den Stift neben einer Aufgabe oder Lösung legt man fest, ab wann Schüler die Lösung öffnen dürfen. Bis dahin sehen sie ein Schloss mit der Zeit. Gesperrt wird auf dem Server, auch die Suche verrät nichts
- **Reihenfolge:** Wer einen Bucket bearbeiten darf, sortiert Ordner, Dateien und Aufgaben an den Punkten links vor dem Symbol, mit Maus, Finger oder Pfeiltasten. Sie gilt für alle, auch in der Übersicht. Eine Lösung bleibt immer bei ihrer Aufgabe
- **Markieren und Papierkorb:** Mit Strg oder Umschalt und Klick lassen sich mehrere Dateien eines Ordners markieren und zusammen verschieben oder löschen. Gelöschtes liegt 30 Tage im Papierkorb des Buckets und lässt sich zurücklegen
- **Weggelassen:** Commit und History in der Oberfläche, DOCX-Export, Vim-Modus

![Übersicht](bilder/overview.png)

## Ausprobieren

Du brauchst [Docker](https://docs.docker.com/get-docker/) mit Compose.

```sh
git clone https://github.com/SFZUlm/mathino.git
cd mathino
docker compose up --build
```

Dann <http://localhost:5000> öffnen, einen Bucket anlegen und die Dateien aus [`beispiele/`](beispiele) in die Dateiliste ziehen.

> **Achtung:** So gestartet ist die Anmeldung abgeschaltet, und jeder Besucher ist Administrator. Deshalb ist MATHINO zunächst nur auf dem eigenen Rechner erreichbar.

Läuft Docker auf einem anderen Rechner als der Browser, gib MATHINO im Heimnetz frei, mit einer Datei `.env` neben der `docker-compose.yml`:

```sh
MATHINO_ADRESSE=0.0.0.0
MATHINO_PORT=5000
```

Danach ist es unter `http://ADRESSE-DES-RECHNERS:5000` zu erreichen, für jeden im Netz und mit allen Rechten.

## Aktualisieren

```sh
sh aktualisieren.sh
```

Das Skript holt die neueste Fassung von GitHub, baut sie und startet MATHINO neu. Startet sie nicht, stellt es die bisherige wieder her. Aufgaben und Einträge bleiben erhalten, sie liegen getrennt vom Programm. Liegt die eigene `docker-compose.yml` in einem anderen Ordner, gib ihn an: `sh aktualisieren.sh /pfad/zum/ordner`.

Eigene Einstellungen gehören in die Datei `.env` oder in eine eigene `docker-compose.yml` außerhalb dieses Ordners, damit sie dem Aktualisieren nicht im Weg stehen.

## Sicherungen

MATHINO sichert jede Nacht alles: Buckets, Einstellungen, Klassen und die Ampeln der Schüler. Es hebt drei ZIP-Dateien im Ordner `sicherungen` neben den Daten auf: `letzte-nacht.zip`, `letzte-woche.zip` und `aelter.zip` (bis etwa fünf Wochen alt). Wann zuletzt gesichert wurde, steht unter **Einstellungen → Verwaltung → Sicherung**.

Die Sicherungen enthalten auch Namen und die Zugangsdaten der Anmeldung, gib sie also nicht weiter. Sie liegen auf derselben Festplatte wie die Daten. Gegen einen Defekt hilft nur eine Kopie auf einem anderen Gerät: Sichere den ganzen Server oder binde einen anderen Speicher ein und nenne seinen Pfad in `TINO_BACKUP_DIR`.

**Zurückholen:** Eine einzelne Datei kopiert man aus der ZIP-Datei und zieht sie in MATHINO in den Bucket. Für alles hält man MATHINO an, entpackt die ZIP-Datei in den Datenordner (`/data`), sodass die Dateien wieder dem Benutzer 1234 gehören, und startet es neu.

Gelöschte Dateien liegen 30 Tage im Papierkorb ihres Buckets, gelöschte Buckets ebenso lange unten in der Liste der Buckets.

## Mit Anmeldung betreiben

Für den echten Einsatz braucht MATHINO eine Adresse mit `https://` (über einen Reverse-Proxy) und einen Anmeldedienst mit OpenID Connect, zum Beispiel IServ. Eingerichtet wird das unter **Einstellungen → Anmeldung**:

1. Adresse von MATHINO und Adresse des Schulservers eintragen.
2. Der Administrator des Schulservers legt einen Zugang an (in IServ: Verwaltung → System → Single-Sign-On) und trägt dort die angezeigte Weiterleitungs-URI ein. Client-ID und Client-Geheimnis kommen in die Einstellungen.
3. Den eigenen Benutzernamen als Administrator eintragen, **Speichern und prüfen**, dann **Probeanmeldung**. Sie zeigt, mit welchem Namen und welchen Gruppen man ankommt, und ändert noch nichts.
4. **Anmeldung einschalten** geht erst, wenn die Probeanmeldung als Administrator geklappt hat. MATHINO startet dabei neu.

**Mehrere Schulserver:** Ist der erste eingeschaltet, kommen unter **Weiterer Server** beliebig viele dazu, jeder mit eigenem Knopf auf der Anmeldeseite. Personen und Gruppen der weiteren Server bekommen eine Endung, zum Beispiel `mia@sfz`. So wird niemand mit jemandem verwechselt, der anderswo genauso heißt.

Ausschalten lässt sich die Anmeldung aus Sicherheitsgründen nur auf dem Server, auch falls man sich einmal ausgesperrt hat:

```sh
docker compose exec mathino python -m tino.login_config aus
docker compose restart mathino
```

Statt über die Einstellungen geht es auch mit Umgebungsvariablen; was in den Einstellungen eingeschaltet ist, hat Vorrang:

| Variable | Bedeutung |
|---|---|
| `TINO_BASE_URL` | öffentliche Adresse, zum Beispiel `https://mathino.example.org` |
| `TINO_SECRET_KEY` | langer zufälliger Schlüssel für die Sitzungen |
| `TINO_OIDC_ISSUER_URL` | Adresse des Anmeldedienstes |
| `TINO_OIDC_CLIENT_ID`, `TINO_OIDC_CLIENT_SECRET` | Zugangsdaten der Anwendung |
| `TINO_OIDC_SCOPES`, `TINO_OIDC_GROUPS_CLAIM` | angeforderte Angaben und Feld mit den Gruppen |
| `TINO_ADMIN_USERS`, `TINO_ADMIN_GROUPS` | Benutzer und Gruppen mit allen Rechten, durch Komma getrennt |
| `TINO_DEFAULT_ROLE` | Rolle in Buckets ohne eigene Zugriffsregeln, zum Beispiel `reader` oder `none` |

`TINO_AUTH_DISABLED` muss bei diesem Weg entfallen. Alles Weitere steht in der [Dokumentation von TINO](https://docs.tinotype.com/operations/deployment.html).

Welche Gruppen es gibt und wer dazugehört, steht unter **Einstellungen → Gruppen**. Gruppen vom Anmeldedienst erscheinen dort, sobald sich jemand daraus angemeldet hat. Eigene Gruppen gelten zusätzlich und lassen sich wie die anderen in den Zugriffsrechten eines Buckets eintragen; Administrator wird man durch sie nicht.

Die Einträge aus der Zeit ohne Anmeldung lassen sich einem Konto zuordnen:

```sh
docker compose exec mathino python -m tino.task_progress uebernehmen tino BENUTZERNAME
```

Wer wann welche Aufgabe bearbeitet hat, sind personenbezogene Daten, ebenso die Liste der Benutzer mit Gruppen und letzter Anmeldung. Bitte vor dem Einsatz in der Schule den Datenschutz klären.

## So sind Aufgaben aufgebaut

Zu jeder Aufgabe `Name-A.typ` gehört die Lösung `Name-L.typ`. Alle anderen `.typ`-Dateien sind Inhalte, zum Beispiel Skripte, und erscheinen nur dann in der Übersicht, wenn sie einen Aufgabentyp haben. Umstellen lässt sich das in der Dateiliste über den Stift neben der Datei; dabei ändert sich nur das Ende des Namens.

Damit die Übersicht Titel, Typ und Teile findet, enthält die Aufgabe:

```typst
// Name: Titel der Aufgabe (Quelle)
// Typ: Ana
#let teil(name, body) = grid(columns: (1.6em, 1fr), strong[#name)], body)

#teil("a")[Bestimmen Sie …]
#teil("b")[Berechnen Sie …]
```

Beides legen Administratoren unter **Einstellungen → Verwaltung** fest:

- **Aufgabentypen** mit Kürzel, Bedeutung und Farbe, am Anfang `Ana` (Analysis), `Geom` (Analytische Geometrie) und `Sto` (Stochastik). Den Typ einer Datei wählen Lehrkräfte über den Stift neben der Datei, MATHINO schreibt ihn als `// Typ: Ana` hinein. Erkannt wird er auch hinter einem Mittelpunkt (`· Analysis`) oder am Kürzel im Dateinamen, zum Beispiel `2024-Ana-1-A.typ`. Typen gelten für alle Klassen oder nur für einzelne.
- **Text, an dem ein Aufgabenteil erkannt wird**, am Anfang `#teil("{x}")`. `{x}` steht für den Namen des Teils, mit `*{x})*` würde also auch eine Zeile gefunden, die mit `*a)*` beginnt. **Ausprobieren** zeigt vor dem Speichern, was damit gefunden wird.

![Verwaltung](bilder/einstellungen.png)

Fertige Vorlagen liegen in [`beispiele/`](beispiele): eine Kurvenuntersuchung und eine Pyramide mit Schrägbild, beide ohne Zusatzpakete.

## Entwickeln

```sh
python3 -m venv .venv && . .venv/bin/activate
make develop   # Python 3.14, Node.js und die Typst-CLI müssen installiert sein
make server    # http://localhost:8000
make test
```

## Kontakt

MATHINO wird entwickelt von **R.Reichle (drei)**.

Fehler gefunden oder eine Idee? Schreib ein [Issue](https://github.com/SFZUlm/mathino/issues). Bitte keine Namen oder Daten von Schülern hineinschreiben, die Einträge sind öffentlich.

## Lizenz

MATHINO steht wie TINO unter der [GNU Affero General Public License v3.0](LICENSE).

- Ursprüngliches Programm: TINO, © confirm IT, <https://github.com/confirm/tino>
- Verändert seit Dezember 2026 für MATHINO; die Änderungen zeigt der zweite Commit dieses Repositorys und alle folgenden

Wer eine veränderte Fassung über ein Netzwerk anbietet, muss den Benutzern deren Quellcode zugänglich machen. Dafür gibt es den Link unter **Einstellungen → Über** und den Hinweis auf der Anmeldeseite: Bitte beide auf das eigene Repository umstellen (`tino/static/js/settings-dialog.js` und `tino/static/login.html`).
