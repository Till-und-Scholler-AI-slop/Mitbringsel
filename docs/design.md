# Design mit Claude Design

Das visuelle Design entsteht in Claude Design. Gewählt ist die Richtung „Markt bunt“ (Iteration 4 von „Kräftig & farbig“), der Login folgt Iteration 2 mit kompaktem Kopf, die Startseite Iteration 1 (Seite „Start“, `start-*` und `StartApp`). Das Frontend übernimmt daraus Design-Tokens und Layouts, schreibt die Komponenten aber selbst in Vue nach. Generiertes HTML wird nie 1:1 kopiert.

## Vorgehen

1. **Vorschläge holen:** In Claude Design 2 bis 3 unterschiedliche Stilrichtungen für die Kern-Screens erstellen lassen, jeweils hell und dunkel.
2. **Richtung wählen:** Ich entscheide mich für eine Richtung und lasse sie dort verfeinern.
3. **Tokens ableiten:** Farben, Typografie, Abstände, Radien und Schatten werden als CSS Custom Properties in `styles/tokens.css` festgehalten, mit je einem Satz für hell und dunkel.
4. **Komponenten bauen:** Der Agent baut zuerst die `Base`-Komponenten nach dem Design (siehe [Konventionen](conventions.md)), dann die fachlichen Komponenten und Views.
5. **Abgleich:** Weicht die Umsetzung vom Design ab, weil das Design technisch ungünstig ist (z.B. schlechte Touch-Ziele, zu wenig Kontrast), weist der Agent darauf hin, statt still abzuweichen.

## Kern-Screens

- Login
- Startseite mit den Haushalten
- Listenansicht mit Artikeln (Hauptscreen, Smartphone und Desktop)
- Artikel hinzufügen und bearbeiten (Bottom Sheet auf dem Smartphone, Dialog auf dem Desktop, Karte in der Kontextspalte auf großen Bildschirmen; beim Bearbeiten stehen in allen drei Oberflächen zwischen „Notiz“ und „Löschen“/„Speichern“ die Chips „In andere Liste verschieben“, ausgeblendet bei nur einer aktiven Liste)
- Haushalt verwalten und Einladungslink teilen
- Einstellungen (Sprache, Theme, Account)
- Zustände: leere Liste, offline, Synchronisation läuft, Fehler

## Navigation

Es gibt keinen eigenen Screen mit der Listenübersicht eines Haushalts. Wer einen Haushalt öffnet, landet direkt in einer Liste: in der zuletzt geöffneten (pro Gerät gemerkt), sonst in der ersten aktiven. Hat der Haushalt keine Liste, zeigt die Listenansicht einen Leerzustand mit „Liste anlegen“.

- **Listen wechseln:** über die Chips im Kopf der Listenansicht.
- **Listen-Aktionen** (umbenennen, archivieren, löschen): Chip gedrückt halten (Touch), Rechtsklick (Maus) oder den schon aktiven Chip noch einmal antippen bzw. mit Enter auslösen (Tastatur, Screenreader). Auf dem Desktop öffnen sie sich ebenso über Rechtsklick oder die Kontextmenütaste (`Umschalt+F10`) auf einem Listeneintrag in der Seitenleiste.
- **Archivierte Listen:** ein Chip „Archiv (n)“ am Ende der Chip-Reihe.
- **Kopf der Listenansicht:** Auf dem Handy ein schlanker grüner Kopf mit einer Zeile: Zurück zur Startseite, Haushaltsname (20 px, einzeilig mit „…“) und Sync-Wolke, darunter die Listen-Chips (Entwurf „16 · Haushalt-Menü“, C2). Kein Logo und keine Avatare.
- **Haushalt wechseln:** auf dem Handy nur über die Startseite (eine Leiste unten zum Wechseln ist #323), auf dem Desktop über die Seitenleiste. „Haushalt gründen“ und „Einladungslink einfügen“ gibt es auf der Startseite.
- **Haushalt-Menü:** Der Haushaltsname im Kopf der Listenansicht öffnet ein Menü nur zu diesem Haushalt (Entwurf „16 · Haushalt-Menü“, C2, und „Großer Haushalt (12)“): auf dem Handy ein Blatt von unten, ab `48rem` ein Popover (400 px) unter dem Namen, nicht-modal, schließt per Escape, Druck daneben, „Verwalten“ oder wenn der Fokus es verlässt. Oben Haus, Name und „{n} Mitglieder · du bist {Rolle}“, darunter die Mitglieder in Viererreihen (Gründer:in, Admins, Mitglieder; beim eigenen steht „du“ statt der Rolle), mit Vornamen statt vollem Namen (erstes Wort des Anzeigenamens; teilen sich zwei Mitglieder einen Vornamen, kommt der Anfangsbuchstabe des letzten Worts dazu, „Anna S.“; der volle Name steht im Tooltip). Kopfzeile, die Zeile für Mitglieder und „Verwalten“ zeigen weiter volle Namen. Gründer:in und Admins sehen „Leute einladen“ (erzeugt sofort einen Link, der im Menü mit Kopieren und Teilen erscheint, „Fertig“ führt zurück), „Umbenennen“ (schließt das Menü und öffnet den Umbenennen-Dialog) und „Verwalten“. Mitglieder sehen nur „Haushalt & Mitglieder“ und darunter, wer einladen und umbenennen darf; Admin-Einträge sind für sie ausgeblendet, nicht gesperrt. Offline sind „Leute einladen“ und „Umbenennen“ ausgegraut, mit Hinweis; Mitglieder und „Verwalten“ gehen weiter. Ab 9 Mitgliedern scrollt nur die Mitgliederliste: die dritte Reihe ist angeschnitten, mit Verlauf und „Noch n weitere“, bis ganz nach unten gescrollt ist. Das Menü und das Pop-up der Sync-Wolke schließen sich gegenseitig.
- **Haushalt verwalten:** auf dem Handy eigener Screen (`verwalten-*`) mit grünem Kopf und „Zurück“, auf dem Desktop ein Fenster über der Liste (siehe [Desktop](#desktop)); erreichbar über das Haushalt-Menü und auf dem Desktop über die Seitenleiste. Die Karten der Startseite haben kein Zahnrad.
- **Sync-Wolke:** Den Sync-Status zeigt nur die Listenseite, als runde Wolke ohne Text (Entwurf „16 · Haushalt-Menü“, C2): auf dem Handy rechts im grünen Kopf, auf dem Desktop rechts im Seitenkopf. Start, Verwalten und die Seitenleiste zeigen keinen Sync-Status. Vier Zustände: synchron (weiß, Haken), wartend (weiß, Pfeil nach oben), offline (dunkel, durchgestrichen) und offline mit wartenden Änderungen (dunkel, durchgestrichen); bei wartenden Änderungen ein gelbes Zahl-Badge (ab 100 „99+“), das über alle Haushalte zählt. Ein Tipp öffnet ein kleines, nicht-modales Pop-up mit Titel und ein bis zwei Sätzen, ohne Haushaltsnamen; es schließt per erneutem Tipp, Escape oder Druck daneben. Eine unsichtbare Statuszeile sagt nur an, was zählt: offline sofort, Senden erst nach 2 Sekunden und dann einmal, „Alles synchron“ nur nach einer dieser Ansagen (Details in [sync/ui.md](sync/ui.md)).
- **Profil-Pop-up und Einstellungen:** Auf dem Handy öffnet der Avatar im Kopf der Startseite das schlanke Profil-Pop-up (Kopf mit Avatar, Name und E-Mail, „Einstellungen“, „Abmelden“; in der Listenansicht gibt es weiterhin keinen Profilzugang), auf dem Desktop die Profilzeile unten in der Seitenleiste. Die Einstellungen liegen auf eigenen Routen (`/settings`, `/settings/general`, `/settings/account`). Auf dem Handy bleiben sie eine eigene Seite: `/settings` zeigt die gruppierte Bereichsliste mit „Schließen“ und App-Version, jede Bereichsseite hat einen grünen Kopf mit „Zurück“ auf `/settings`. „Schließen“ und „Zurück“ legen keinen neuen Verlaufseintrag an.

## Desktop

Ab `48rem` Breite gilt ein eigenes Layout, nicht das gestreckte Smartphone-Layout:

- **Start und Listenansicht** teilen einen Rahmen mit grüner Seitenleiste links (`start-desktop-*`, `StartApp` mit `layout="desktop"`). Rechts der Inhalt: auf der Startseite die Haushalt-Karten, in der Liste der Haushaltsname groß mit Haushalt-Popover, daneben höchstens 4 Avatare der Mitglieder (danach „+n“), rechts die Sync-Wolke, darunter die Chips umbrechend statt scrollend. Den Weg zur Startseite hält die Seitenleiste, der Kopf hat keinen Zurück-Link.
- **Haushalt-Karten der Startseite** (`start-1-standard`, `start-desktop-hell`): Die Listen-Chips zeigen die offenen Artikel als Zahl (aus den lokalen Stores, ohne Zahl solange sie unbekannt ist; „0“ wird gezeigt). Darunter steht eine Zeile mit der letzten Aktivität des Haushalts (Avatar, Satz, kurze relative Zeit); ohne Eintrag (lädt noch, Fehler, offline nach einem Neuladen, ruhiger Haushalt) entfällt sie ohne Platzhalter. Die Zeile ist hervorgehoben (heller Hintergrund, oranger Ring wie bei einem geänderten Artikel), wenn ein anderes Mitglied sie vor weniger als 5 Minuten ausgelöst hat; eigene Einträge leuchten nie. Das Layout für große Bildschirme (`StartGross`) ist in #230 offen.
- **Seitenleiste** nach dem Entwurf der Kontextspalte (`KontextDesktop`), für alle Desktop-Breiten ab `48rem`: eine schwebende Karte (16 px Abstand, Radius 28 px, 260 bis 300 px breit) mit Logo; der aktuelle Haushalt mit seinen offenen Artikeln und darunter seine Listen mit Icon, Name und offenen Artikeln, die aktuelle hervorgehoben, die angepinnte (siehe unten) mit Pin; die anderen Haushalte mit ihren offenen Artikeln; „Haushalt gründen“; Profil unten („Das bist du“). Die Zahlen kommen aus den lokalen Stores, die alle Haushalte vorladen.
- **Artikel anlegen und bearbeiten** zwischen `48rem` und `80rem` als Dialog (beim Bearbeiten mit denselben Verschiebe-Chips wie in der Kontextspalte), ab `80rem` in der Kontextspalte (siehe [Große Bildschirme](#große-bildschirme)).
- **Verwalten** als Fenster über der Liste, aus der man kommt, im selben Rahmen wie die Einstellungen (siehe unten): weißer Kopf mit „Haushalt verwalten“, darunter der Haushaltsname, rechts „Schließen“; zweispaltig, links Name und Mitglieder, rechts Einladung und Austreten/Löschen (`verwalten-desktop-*`). Das Fenster ist so hoch wie sein Inhalt, höchstens der Bildschirm, darüber scrollt der Inhalt. Bei Direktlink oder Neuladen liegt die Liste des Haushalts dahinter (die zuletzt geöffnete). Austreten, Löschen oder Entfernen schließt das Fenster auf die Startseite (ein Hinweis, auch wenn Liste und Fenster den Haushalt beide verlieren), der Haushalt bleibt nicht im Verlauf; das gilt auch für die Seite auf dem Handy.
- **Einstellungen** als Fenster über der Seite, von der man kommt, abgedunkelt wie die Dialoge (`profil-einst-desktop-*`): links die feste Bereichs-Navigation mit App-Version im Fuß, rechts der scrollbare Bereichsinhalt, feste Höhe, auf das Fenster begrenzt. Für beide Fenster (Einstellungen und Verwalten, `RouteWindow`) gilt: „Schließen“, Escape (nur auf dem Fenster selbst, nicht aus einem Dialog darin), Klick neben das Fenster und Browser-Zurück kehren dorthin zurück, die Seite dahinter bleibt dieselbe (Zustand und Scrollposition), der Fokus geht zurück, wo er vorher war; Dialoge öffnen sich über dem Fenster. Bereichswechsel legen keinen neuen Verlaufseintrag an. Verschwindet die Seite dahinter, während das Fenster offen ist (Liste gelöscht; beim Einstellungsfenster auch Haushalt entfernt), bleibt das Fenster offen, die Seite dahinter wechselt zum Nachfolger, und „Schließen“ sowie Browser-Zurück führen dorthin. Bei Direktlink oder Neuladen liegt die Startseite dahinter; `/settings` leitet auf dem Desktop weiter auf `/settings/general`.
- **Konto löschen** (`profil-loeschen-*`, `profil-login-geloescht-*`): In „Konto“ der Einstellungen steht unter dem Profil ein roter Kasten ohne Schatten mit Titel, Satz und Button „Konto löschen …“ (offline gesperrt, mit Hinweis). Der Button öffnet einen Dialog (Desktop 30 rem zentriert, Handy Bottom Sheet), auf dem Desktop über dem Einstellungsfenster; Escape schließt nur ihn. Reihenfolge: Hinweis „Inzwischen hat sich etwas geändert“ (hellblau mit gelbem Sync-Icon, nur nach einem Konflikt), roter Kasten „Das passiert beim Löschen“, „Wer übernimmt deine Haushalte?“ (je Haushalt eine Karte mit Vorauswahl und „Ändern“ zur Radioliste, Marke „Vorschlag“, nach einem Konflikt „Geändert“), „Wird gelöscht“, „Du verlässt“, Hinweis auf ungesendete Änderungen, Bestätigungsfeld (grüner Rand bei richtigem Wort), „Abbrechen“ und „Endgültig löschen“ (erst nach der Bestätigung aktiv). Weitere Zustände: Laden, Ladefehler mit „Nochmal“, kein Haushalt (kürzere Folgen), Senden (nicht schließbar), Fehler, Offline. Danach zeigt die Anmeldeseite eine Pille „Dein Konto wurde gelöscht.“ über „Anmelden“ Komponenten: `components/account-deletion/`.
- **Einladung** mit Kopf und Karte nebeneinander (`markt2-einladung-desktop-*`).
- **Login** nach `login-desktop-*`.

## Große Bildschirme

Ab `80rem` (1280 px) bekommt die Listenansicht eine Kontextspalte neben der Liste. Vorlage ist Claude Design, Seite „2 · Markt bunt“, Abschnitt „3d · Kontextspalte mit zwei Karten“ (Artboards `markt2-kontext-*`, Quellkomponente `KontextDesktop`); sie ersetzt den Entwurf `markt2-gross-*` und das Panel aus `markt2-desktop-*`. Entscheidungen und Alternativen: [ADR 0008](adr/0008-grosse-bildschirme.md).

### Breakpoints

| Breite | Layout |
| --- | --- |
| unter `48rem` | Smartphone |
| `48rem` bis unter `80rem` | Desktop mit Seitenleiste; Formular als Dialog, keine Kontextspalte |
| ab `80rem` | Kontextspalte; Listenspalte bis 820 px, Kontextspalte 440 px |
| ab `137.5rem` (2200 px) | Listenspalte bis 860 px, Kontextspalte 480 px; alles um 1.1 größer |

- Die Vergrößerung ab `137.5rem` läuft über `html { font-size: 110% }`, nicht über `zoom` wie im Design. Feste Breiten stehen deshalb in `rem`; Konturen und Schatten in `px` bleiben gleich.
- Unter `80rem` stapelt das Design die Karten unter die Liste. Das übernehmen wir nicht: Dort bleibt es beim Dialog.
- Media Queries können keine Variablen lesen ([ADR 0003](adr/0003-eigenes-css-mit-tokens.md)); `80rem` steht als `CONTEXT_COLUMN_QUERY` in `components/list/contextColumn.ts` und wird im CSS mit Verweis darauf wiederholt; `137.5rem` gibt es nur im CSS (`base.css`, `ListView.vue`).

### Aufbau

- **Kopf** über Liste und Kontextspalte: Haushaltsname (40 px) mit Haushalt-Popover, daneben die Avatare der Mitglieder (höchstens 4, danach „+n“), rechts die Sync-Wolke.
- **Listenspalte:** Chips umbrechend mit „Archiv (n)“ und einem runden, gestrichelten Button „Neue Liste“ am Ende; Quick-Add mit Hinweis „Enter ↵“ im Feld, Autovervollständigungs-Popover aus früheren Einkäufen (`ItemSuggestions`, bis zu 5 Vorschläge ab 1 Zeichen, der für die Rangfolge entscheidende Teil des Namens fett hervorgehoben, auf dem Desktop eine Fußzeile mit Tastenhinweisen, auf dem Handy oberhalb der Leiste gestapelt mit der Quick-Add-Vorschau und höchstens bis knapp unter den Listenkopf bzw. den sichtbaren Bereich bei offener Tastatur, auf dem Desktop und im kompakten Feld unterhalb im Top Layer (Popover-API, ohne sie `position: fixed`), so breit wie das Feld und nach oben geklappt, wenn unten keine drei Zeilen Platz haben; im Artikel-Formular nur im Neu-Modus unter dem Namensfeld, ebenfalls im Top Layer über Dialog, Sheet und Karte (der Toast-Stapel ist selbst ein Popover und zeigt sich nach dem Öffnen neu, damit Toasts darüber bleiben); bereits offene Listenartikel dezent mit „Auf der Liste“ markiert und durch eine Linie abgetrennt; Vergessen-Button `×` nur online und für synchronisierte Einträge) und einem runden Button daneben, der die Erstellen-Karte öffnet (`aria-pressed`, solange sie offen ist); Artikelzeilen mit Chevron, leichtem Anheben beim Hover, der bearbeitete Artikel mit hellem Hintergrund und orangem Ring; darunter „Erledigt“.
- **Kontextspalte:** zentriert neben der Liste (Abstand 32 px), `sticky` (`top: 24px`, Höhe `min(812px, 100vh - 190px)`, mindestens 560 px), mit zwei Karten untereinander.

### Karten

Immer ist genau eine Karte offen. Sie nimmt die restliche Höhe ein und scrollt innen. Die andere klappt zu einer Leiste von 76 px zusammen (Icon, Titel, eine Zeile Zusammenfassung, Chevron); ein Klick darauf öffnet sie. Auf- und Zuklappen sind animiert, nicht bei `prefers-reduced-motion`. Die Leiste trägt `aria-expanded`, der Fokus geht in die geöffnete Karte.

- **Überblick** mit ARIA-Tabs „Aktivität“ | „Zweite Liste“ (`role="tablist"`, automatische Aktivierung per ←/→, Home und End; bei nur einer aktiven Liste ist „Zweite Liste“ per `aria-disabled` gesperrt, bleibt fokussierbar und nennt den Grund).
  - *Aktivität:* „Zuletzt im Haushalt“, nach lokalen Tagen gruppiert („Heute“, „Gestern“, älter mit Wochentag und Datum); je Eintrag Avatar (`?` bei gelöschtem Konto), Text („Mehmet hat Butter abgehakt“, eigene Einträge als „Du hast …“, gelöschter Account als „Gelöschtes Konto“), Listen-Chip mit Icon (falls die Liste bekannt ist) und Zeit (unter 1 Stunde kurz relativ wie „vor 4 Min.“, sonst `HH:MM`). Leer-Text ohne Einträge, Ende-Zeile nach 30 Tagen. Zugeklappt: der neueste Eintrag mit Zeit (oder Lade-, Leer-, Fehler-/Offline-Hinweis).
  - *Zweite Liste:* Chips der anderen aktiven Listen im Tab-Inhalt (scrollen mit), Kopf mit Icon, Name und „3 offen“, eigenes Quick-Add, kompakte Zeilen (Haken, Name, Notiz, Menge). Zugeklappt: „Bäcker · 3 offen · zuletzt Zimtschnecken“.
- **Erstellen/Bearbeiten** mit dem Formular (`ItemForm`).
  - *Neu:* Kopf „Neuer Artikel“, Marke „Neu in Supermarkt“. Zugeklappt: „Neuer Artikel · In Supermarkt · mit Menge, Einheit und Notiz“.
  - *Bearbeiten:* Kopf mit dem Artikelnamen, Marke „In Supermarkt“; ein Kasten „Eingetragen von Sophie · heute, 09:12“ und „Zuletzt geändert von Mehmet · vor 4 Min.“ (ein früheres Mitglied heißt „einem ehemaligen Mitglied“, ein gelöschter Account „einem gelöschten Konto“; die zweite Zeile fehlt, solange niemand den Artikel nach dem Anlegen geändert hat; Zeiten: „heute, 09:12“, „gestern, 09:12“, älter „3. Dez., 09:12“); Chips „In andere Liste verschieben“; „Löschen“ und „Speichern“; der Link „Stattdessen neuen Artikel anlegen“. Zugeklappt: „Tomaten bearbeiten · Noch nicht gespeichert · in Supermarkt“; ohne geänderte Eingabe steht dort nur „In Supermarkt“.

### Verhalten

- Ab `80rem` gibt es den Überblick immer. Nach dem Laden ist er offen, die Formular-Karte eine Leiste („Neuer Artikel“, „In Supermarkt · mit Menge, Einheit und Notiz“). Der gewählte Tab wird pro Gerät und Haushalt gemerkt, Standard ist „Aktivität“. Hat der Haushalt nur eine aktive Liste, ist „Zweite Liste“ gesperrt und die Karte zeigt „Aktivität“; ein gemerkter Tab bleibt erhalten.
- Die Aktivität lädt ab `80rem`, sobald der Tab „Aktivität“ gewählt ist (auch bei zugeklappter Karte für die Leiste), lädt beim Scrollen nach und lädt nach `ready` die neueste Seite neu; sie ist nicht offline gespeichert und zeigt ohne Verbindung und Daten einen Offline-Hinweis.
- In „Zweite Liste“ zeigen die Zeilen nur offene Artikel. Nur der Haken ist ein Button und hakt ab (über die Outbox wie in der Listenspalte, ohne Rückgängig-Toast: der Artikel liegt in „Erledigt“ der Liste); bearbeitet wird von hier aus nichts. Beim Öffnen der Überblick-Karte geht der Fokus im Tab „Aktivität“ auf den gewählten Tab, in „Zweite Liste“ ins Quick-Add der angepinnten Liste.
- Die angepinnte Liste wird pro Gerät und Haushalt gemerkt, nicht synchronisiert. Ohne gemerkten Pin ist die erste andere aktive Liste angepinnt. Wird die angepinnte Liste die aktuelle, wird die bisher aktuelle angepinnt (Vor und Zurück tauscht beide), sonst die erste andere; eine archivierte oder gelöschte Liste wird vergessen, aber erst, wenn die Listen geladen sind. Die angepinnte Liste lädt ihre Artikel selbst, falls sie nicht vorgeladen sind (Start ohne Netz). Den Pin in der Seitenleiste (`aria-label` „angepinnt“) gibt es nur ab `80rem` im Tab „Zweite Liste“.
- Der Button am Quick-Add öffnet die Erstellen-Karte, ein Klick auf einen Artikel die Bearbeiten-Karte. Der Button ist gedrückt (`aria-pressed`), solange die Erstellen-Karte offen ist und keinen Artikel bearbeitet. Ist sie schon offen und das Quick-Add leer, setzt ein weiterer Klick nur den Fokus ins Namensfeld, statt die Eingabe zu verwerfen.
- Artikelzeilen: Ab `80rem` ist die Checkbox links ein eigener Button und hakt den Artikel ab, ein Klick auf den Rest der Zeile öffnet die Bearbeiten-Karte. Zwischen `48rem` und `80rem` bleibt es wie auf dem Smartphone: Klick auf die Zeile hakt ab, der Stift bearbeitet. Der bearbeitete Artikel trägt keine Marke „Wird bearbeitet“, sondern heller Hintergrund und oranger Ring; der Text steht nur im Label für Screenreader.
- Nach „Hinzufügen“ bleibt die Erstellen-Karte offen und leer, der Fokus geht zurück ins Namensfeld.
- Nach „Speichern“, „Löschen“, „Abbrechen“, Esc und dem Verschieben öffnet der Überblick. „Löschen“ zeigt den bekannten „Rückgängig“-Toast.
- Verschieben speichert die Werte im Formular mit.
- Ein Listenwechsel beim Bearbeiten schaltet auf „Neuer Artikel“ mit leerem Formular. Ein Klick auf einen anderen Artikel übernimmt dessen Werte; ungespeicherte Eingaben gehen ohne Rückfrage verloren.
- Die Aktivität sehen alle Mitglieder, auch Einträge aus archivierten Listen; sie reicht 30 Tage zurück.

## Rezepte (vorläufig) und Editor

Rezepte ([#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285), [ADR 0016](adr/0016-rezepte-neben-den-haushalten.md)) sind bis zum Release nur auf Development und Staging sichtbar. Den Ausschlag gibt `features.recipes` in `GET /me`: Das Backend setzt es mit derselben Funktion (`recipesEnabled`), mit der es die Rezept-Routen registriert. Ohne das Feld (Produktion, ein auf dem Gerät gespeichertes älteres Profil) fehlen Karte und Eintrag, und die Routen mit `meta.requiresRecipes` leiten auf die Startseite um. Offline gilt das gespeicherte Profil.

- **Eingang:** eine schlichte Karte „Rezepte“ („Deine Rezepte und Entwürfe“, Pfeil) unter den Haushalten der Startseite, in einem eigenen Abschnitt mit der Überschrift „Rezepte“ nur für Screenreader (die Karte nennt sich selbst), auf dem Desktop so breit wie eine Haushaltskarte; in der Seitenleiste der Eintrag „Rezepte“ unter „Start“ (Icon `chefHat`). „Start“ ist dann nur auf der Startseite der aktuelle Eintrag, auf den Rezept-Seiten „Rezepte“. Welcher Eintrag aktuell ist, sagt die Seite über den Prop `section` von `AppFrame`, nicht die Route: Hinter dem Einstellungsfenster ist die Route die der Einstellungen.
- **Liste** (`/recipes`, vorläufig bis zur Sammlung aus A4b): Kopf „Rezepte“ (Handy grün mit Zurück zur Startseite, Desktop schlicht), darunter die eigenen Rezepte und Entwürfe dieses Geräts, neueste Änderung zuerst. Je Zeile der Name (der des Entwurfs vor dem des Rezepts, sonst „Ohne Namen“), die Marke „Entwurf“ und „für 4 Portionen · 12 Zutaten“. Leer: „Noch keine Rezepte“. Darunter immer „Hier stehen vorerst nur Rezepte, die du auf diesem Gerät geschrieben oder geöffnet hast.“ Die Liste liest nur den Speicher des Geräts, hat also keinen Netzfehler; oben „Neues Rezept“; offline sagt sie „Neue Rezepte schreiben geht, speichern erst mit Verbindung.“
- **Öffnen:** Ein nie gespeicherter Entwurf öffnet den Editor (`/recipes/:id/edit`), alles andere die Lese-Seite (`/recipes/:id`). Die Lese-Seite fehlt noch, bis dahin führt ihre Route zur Liste; ebenso der Editor für ein gespeichertes Rezept (Bearbeiten kommt mit PR 5 des Editor-Plans).
- **Editor, Ansicht „Schritte“** (Boards `rezepte-weg3b-a1`–`a3`, `c3`, `c4`, `d1`, `d4`; `components/recipe-editor/`): `/recipes/new` legt einen Entwurf an und öffnet stattdessen `/recipes/:id/edit` (kein Verlaufseintrag für `/new`; Neuladen öffnet denselben Entwurf, sobald etwas darin steht, ein unberührter ist noch nicht gespeichert und führt zur Liste). Grüner Kopf mit X, „Neues Rezept“ und Statuszeile („Noch nichts gespeichert“, „Entwurf gesichert · 18:46“, offline „Offline · Entwurf bleibt auf diesem Gerät“). Darunter die Karte Name (Pflicht, höchstens 100 Zeichen) mit Portionen (`BaseStepper`, 1 bis 100), die zur Zeile mit Stift zuklappt, sobald ein weiterer Schritt offen ist; die übrigen Schritte als Zeilen („Schritt 2 öffnen“: Nummer in Farbe, erste Zeile des Texts, „4 Zutaten“); der offene Schritt mit Nummer, ↑ ↓ und Löschen (ab zwei Schritten; nach ↑/↓ bleibt der Fokus am Pfeil, eine Live-Region sagt „Jetzt Schritt 1“), Text (höchstens 2000 Zeichen), „Dafür brauchst du · n“, Zutatenzeilen (Menge oder „Menge?“, Name, Notiz, „optional“, ×) und dem Feld für eine Zutat als Zeile: Enter oder + legt sie an (angesagt, der Fokus bleibt im Feld), mehrere eingefügte Zeilen legen alle an, eine Zeile ohne Zutat, zu lang oder über 100 Zutaten bleibt mit Hinweis im Feld. Ein Tipp auf eine Zutat legt ihre Zeile zum Korrigieren ins Feld (Zeile hervorgehoben, + wird ✓, Escape bricht ab); die korrigierte Zutat bleibt an ihrem Platz. Unter dem Feld „Mehrere Zeilen einfügen“ (Board `a5`): ein Blatt mit Textfeld (der Fokus startet dort), „4 Zutaten erkannt.“ und „An Schritt 2 legen“ als einzigem Weg; Listenzeichen vorn („- “, „• “, „1. “, „2) “) fallen weg, Überschriften und leere Zeilen auch. Passt eine Zeile nicht, kommt keine dazu und das Blatt nennt sie („Zeile 17: Der Name …“), die Zählung bleibt daneben stehen; ohne eine Zutat sagt es „In keiner Zeile steht eine Zutat.“ Der Text bleibt beim Schließen stehen, bis seine Zutaten angelegt sind. Eine getippte Zeile geht mit, bevor ein anderer Schritt, „Zum Schluss“ oder eine Korrektur öffnet; nennt sie keine Zutat, bleibt man mit dem Hinweis im Schritt. Löschen eines Schritts zeigt den Toast „Schritt 3 gelöscht“ mit „Rückgängig“ (Schritt samt Text und Zutaten zurück an seinen Platz), solange die Ansicht „Schritte“ offen ist. Unten „Das war der letzte Schritt“ und die Leiste mit dem Zettel („Zettel · 8“, Board `a4`: ein Blatt mit dem Zutaten-Zettel aus `slipOf`, nach dem ersten Schritt gruppiert, gleiche Zutaten mit gleicher Einheit zusammengezählt mit „· auch Schritt 3“, „ändern ›“ öffnet den Schritt; die Mengen stehen in einer Spalte so breit wie die breiteste, bei schmalem Zettel oder großer Schrift fließen Menge und Name als Text) und „Nächster Schritt“ (legt am Ende einen neuen an; bei einem leeren Schritt unter mehreren „Zum Schluss“, ebenso im 50. Schritt mit dem Hinweis „Mehr als 50 Schritte hat ein Rezept nicht.“). „Zum Schluss“ entfernt leere Schritte ohne Zutaten; die Ansicht dort ist vorläufig (Name, „für 4 Portionen · 3 Schritte“, „Schritte“ zurück, der Zettel und der Satz, dass Speichern mit dem nächsten Update kommt) und wird mit PR 4 ersetzt. Bis PR 6 stehen die Handy-Ansichten auf allen Breiten in einer Spalte (40 rem) neben der Seitenleiste.
- **Offline** zeigt der Editor oben die dunkle Karte „Du bist offline“; schreiben geht weiter. **Dunkel** nur über die Tokens (Schrittfarben `--color-accent-*`, Felder `--color-field`, Zettel `--color-paper`, `--color-paper-line`, `--color-tape`).
- **Verlassen** (X, Browser-Zurück, Seitenleiste; alles über den Leave-Guard der Route): Ohne Eingabe (Name, Schritttext, Zutat oder eine getippte Zeile; die Portionen zählen nicht) schließt der Editor ohne Frage und verwirft den Entwurf; das gilt auch, wenn der Editor ohne den Guard abgebaut wird (z. B. aus den Einstellungen zu einer anderen Seite). Sonst das Blatt „Noch nicht gespeichert“: „Als Entwurf behalten“, „Weiterschreiben“ (auch Schließen des Blatts), „Entwurf verwerfen“; Behalten nach Browser-Zurück geht zurück, sonst ersetzt das Ziel den Verlaufseintrag des Editors. Ein Fenster über dem Editor (Einstellungen auf dem Desktop) ist kein Verlassen. Neuladen und Tab schließen fragen nicht: Der Entwurf ist schon auf dem Gerät.
- **Weiterschreiben:** Ein Entwurf öffnet an der Stelle, an der man war (Ansicht, Schritt, getippte Zeile). Die Zeile einer laufenden Korrektur wird nicht gespeichert (die Zutat steht ja noch in der Liste). Ist er älter als 10 Minuten und wurde in „Schritte“ verlassen, steht oben der lila Hinweis „Entwurf von gestern, 18:51 · Du warst bei Schritt 4. Alles ist noch da.“

## Name und Wortmarke

Die App heißt **Tuolino**, Entwurf auf Seite „9 · Name“ im Design-Canvas. Das Logo (`BrandLogo`) sind zwei Preisschilder nach Variante „9b · Zitrone & Beere (umgedreht)“: vorne ein Zitronen-Schild (`#F4F06B`) mit Beeren-Schrift (`#C2185B`), dahinter schräg ein Beeren-Schild, beide mit Loch, Tinten-Rand und hartem Schatten. Der Punkt des „i“ ist in allen Größen ein heller Lila-Kreis (`#DCCBFF`). Die drei Farben stehen als `--color-logo-*` in `tokens.css`. Browser-interne Namen (IndexedDB `mitbringsel`, `localStorage`-Keys `mitbringsel.*`, Web Locks / `BroadcastChannel` `mitbringsel-outbox*`) bleiben **bewusst** unverändert, weil ein Umbenennen ohne Client-Migration gespeicherte Offline-Daten und ausstehende Outbox-Einträge verwerfen würde; auch künftige Browser-Keys nutzen aus Konsistenzgründen weiterhin das `mitbringsel.`-Präfix. Infra- und Deployment-Namen (Dev-/Staging-Postgres, Container-Images, Staging-Domain, Repo) folgen im separaten Infra-Issue (#277).

## App-Icons (PWA)

Das App-Icon ist selbst das Preisschild (Variante „B · Das Icon ist das Etikett“ im Artboard „Preisschild · Tuolino · App-Icon“): die ganze Kachel Sonnengelb (`#FFD23F`) mit Tinten-Rand (`#16181D`), oben links ein grünes Loch (`#1F7A3A`) und ein leicht gedrehtes **T** (als SVG-Pfad, unabhängig von Systemschriften).

- `frontend/public/icon.svg`: abgerundete Kachel für Browser-Favicon und Standard-PNGs (`pwa-192x192.png`, `pwa-512x512.png`, `favicon.ico`).
- `frontend/public/icon-maskable.svg`: vollflächiges `#FFD23F` ohne Transparenz und ohne Rand, Loch und T innerhalb der zentralen 80 %-Safe-Zone für `pwa-512x512-maskable.png` und `apple-touch-icon.png` (180 × 180).

Neu erzeugen der Rasterdateien nach Änderungen an den SVGs (ohne neue Node-Dependency, mit `rsvg-convert` und ImageMagick `magick`):

```bash
rsvg-convert -w 192 -h 192 frontend/public/icon.svg -o frontend/public/pwa-192x192.png
rsvg-convert -w 512 -h 512 frontend/public/icon.svg -o frontend/public/pwa-512x512.png
rsvg-convert -w 512 -h 512 frontend/public/icon-maskable.svg -o frontend/public/pwa-512x512-maskable.png
rsvg-convert -w 180 -h 180 frontend/public/icon-maskable.svg -o frontend/public/apple-touch-icon.png
rsvg-convert -w 32 -h 32 frontend/public/icon.svg -o /tmp/favicon-32.png && magick /tmp/favicon-32.png frontend/public/favicon.ico && rm /tmp/favicon-32.png
```

Danach in `frontend/index.html` den Parameter `?v=` an den Icon-Links hochzählen: Browser halten Favicons in einem eigenen Cache und laden sie sonst nicht neu.

Alternativ lassen sich die PNGs auch mit `google-chrome-stable --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=W,H --screenshot=<ziel>.png file://<pfad>.svg` erzeugen (für transparente Ecken zusätzlich `--default-background-color=00000000`).

## Installierte App (iOS und iPadOS)

- Die App zeichnet bis an die Oberkante unter die Statusleiste (`viewport-fit=cover` und `apple-mobile-web-app-status-bar-style=black-translucent` in `frontend/index.html`). Jedes Element, das ganz oben am Rand sitzt (grüne Kopfleisten, Seitenleiste, Bottom Sheet), rechnet deshalb `env(safe-area-inset-top)` in seinen Abstand oben ein; unten am Rand entsprechend `env(safe-area-inset-bottom)` (Home-Indikator). Links und rechts hält `body` den Abstand zur Notch im Querformat.
- Meta-Tags übernimmt iOS beim Installieren: Nach Änderungen an ihnen die App neu zum Home-Bildschirm hinzufügen.
- Tastatur am Handy: iOS verkleinert mit der Tastatur nur den sichtbaren Bereich, nicht `100dvh`, und schiebt sonst die ganze Seite hoch, um das Feld zu zeigen. Solange das Quick-Add-Feld der Listenansicht den Fokus hat, setzt `useKeyboardInset` deshalb die Tastaturhöhe als `--keyboard-inset` auf `<html>`; die Quick-Add-Leiste, die Seitenhöhe und die Toasts rechnen sie ein, und die Scroll-Position von vor dem Fokus wird wiederhergestellt. Android verkleinert das Layout selbst (`interactive-widget=resizes-content` im Viewport-Tag).
- In der installierten App federt das Layout nicht (`overscroll-behavior: none` unter `display-mode: standalone` in `base.css`); im Browser-Tab bleibt Pull-to-Refresh.

## Anforderungen an das Design

- Mobile first, Touch-Ziele mindestens 44 × 44 px, Artikel mit einer Hand im Supermarkt abhakbar
- Hell- und Dunkelmodus, Umschaltung nach System oder manuell
- Gut lesbar bei Sonnenlicht und schnellem Drüberschauen
- Sichtbarer Sync-Status, aber unaufdringlich
- Platz für längere deutsche Wörter ("Frühstücksflocken", "Spülmaschinentabs")

## Startprompt für Claude Design

```
Gestalte eine mobile-first Web-App für geteilte Einkaufslisten in WGs.
Screens: Listenansicht mit Artikeln (Name, optional Menge, Einheit, Notiz,
abhakbar, Avatar von wer es hinzugefügt hat), Artikel hinzufügen als
Bottom Sheet, Gruppen- und Listenübersicht, Einstellungen.
Zeige jeden Screen im Hell- und Dunkelmodus und auch als Desktop-Variante.
Ein dezenter Sync-Status (online, offline, synchronisiert) soll sichtbar sein.
Mach mir 3 deutlich unterschiedliche Stilrichtungen zur Auswahl.
```
