# 0020: Kategorien aus dem Namen, Zuordnungen in der Historie

Status: akzeptiert

## Kontext

Eine Einkaufsliste soll sich nach den Bereichen im Laden gruppieren lassen ([#139](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/139)). Die gemeinsame Reihenfolge von Hand ([ADR 0014](0014-sortieren-fractional-indexing.md)) bleibt, und offline muss alles gehen.

Eine Wortliste allein reicht nicht: In den Messungen blieb etwa jeder siebte bis fünfte erfundene Artikel unbekannt (siehe „Konsequenzen“). Der Haushalt muss sie also ergänzen können.

Das Konzept, das Design und der Bauplan mit diesem ADR sind am 22.12.2026 vom Owner freigegeben.

## Entscheidung

1. **Gruppieren ist nur eine Ansicht,** pro Gerät und Liste (`localStorage`), am Anfang aus. Sie ändert keine Daten. Die Reihenfolge von Hand gilt in jeder Gruppe weiter.
2. **Elf feste Kategorien in fester Reihenfolge:** Obst & Gemüse (`produce`), Brot & Backwaren (`bakery`), Fleisch, Wurst & Fisch (`meat`), Kühlregal (`chilled`), Vorrat (`pantry`), Süßes & Snacks (`snacks`), Getränke (`drinks`), Drogerie (`drugstore`), Haushalt & Tier (`household`), Tiefkühl (`frozen`), Sonstiges (`other`). Tiefkühl steht spät, damit nichts auftaut.
3. **Die Kategorie steht nicht am Artikel.** Das Gerät berechnet sie aus dem Namen: zuerst die Zuordnung des Haushalts, sonst die Wortliste, sonst „Sonstiges“.
4. **Zuordnungen von Hand** stehen in `item_history` (`category`, `category_clock`) und gelten für den Namen im ganzen Haushalt. „Sonstiges“ ist eine normale Zuordnung. `category = NULL` mit Uhr heißt „wieder automatisch“.
5. **Es gewinnt die spätere Uhr** (HLC, [ADR 0004](0004-lww-pro-feld.md)). Bei gleicher Uhr bleibt der gespeicherte Stand.
6. **Geschrieben wird über die Outbox** ([ADR 0006](0006-offline-phase-6.md)) mit `setCategory`, nach Name statt nach ID: Offline angelegte Vorschläge haben noch keine Server-ID.
7. **„Rückgängig“ ist eine neue Änderung** mit neuer Uhr, kein zurückgehaltener Eintrag.
8. **Ein Live-Ereignis** verteilt die Zuordnung. Die Aktivität bekommt keinen Eintrag, wie beim Umsortieren.
9. Kennt ein **älteres Backend** die Route nicht (`404 NOT_FOUND`), wird die Zuordnung mit einer Meldung verworfen.
10. **Die Wortliste** liegt im Frontend (`services/itemCategory`), Deutsch und Englisch gelten immer beide. Im Zweifel sagt sie nichts: Ein Artikel in der falschen Gruppe ist schlimmer als einer in „Sonstiges“. „Unbekannt“ (`null`) und „Sonstiges“ (`other`) sind deshalb verschiedene Antworten.

Verworfene Alternativen:

- **Feld am Artikel:** veraltet beim Umbenennen, bessere Wortlisten wirken nicht rückwirkend, mehr Code in Merge und Rezept-Stapel.
- **Einmal sortieren statt Ansicht:** überschreibt die Reihenfolge aller.
- **Eigene Tabelle:** derselbe Schlüssel und dieselbe Löschregel wie `item_history`, also doppelt.
- **„Rückgängig“ durch Zurückhalten wie beim Löschen:** Alles dahinter in der Outbox wartet mit, auch das Abhaken. Beim Zuordnen vieler Artikel stünde die Outbox lange still.
- **Bei fehlender Route warten wie `addBatch`:** Eine Kategorie ist schnell neu gewählt. Dafür soll keine Einkaufsliste blockieren.

## Konsequenzen

- **Gebaut wird in kleinen Schritten.** Zuerst Wortliste, Namen und Symbole, dann Backend, Outbox, Formular und Ansicht. Sichtbar wird es erst mit dem Schalter, wenn der Haushalt auch zuordnen kann.
- **Zwei App-Versionen können kurz verschieden gruppieren,** weil ihre Wortlisten sich unterscheiden. Daten ändern sich dadurch nicht.
- **Treffer der Wortliste,** gemessen am 22.12.2026 an 225 erfundenen Artikeln, die vor dem Überarbeiten der Liste notiert waren: 84 % richtig, 14 % unbekannt, 2 % falsch (Deutsch 82/16/2, Englisch 88/9/3). Artikel und Liste stammen vom selben Autor, echte Einkaufszettel können schlechter abschneiden. Die Messung des Konzepts mit einer früheren Liste ergab 76/21/3.
- **Jedes neue Wort kann andere Namen einfangen** („Reis“ steckt in „Preis“). Die Artikel der Messung sind deshalb ein Test, der bei jeder Änderung der Liste mitläuft.
- **„Vergessen“** löscht Zuordnung und Uhr. Ein alter Outbox-Eintrag kann sie danach neu anlegen. Andere Geräte sehen ein „Vergessen“ erst beim nächsten `ready`, wie heute ([ADR 0013](0013-artikel-autovervollstaendigung.md)), oder wenn der Name danach neu zugeordnet wird: Die neue Zeile hat eine größere ID (UUIDv7), und auf den Geräten gilt sie auch mit älterer Uhr.
- **Die Vorschläge** können mehr als 500 Einträge enthalten: die 500 zuletzt benutzten und alle mit Zuordnung.
- ADR 0013 und 0014 bekommen je einen Nachtrag, sobald der Teil gebaut ist, der sie betrifft.
