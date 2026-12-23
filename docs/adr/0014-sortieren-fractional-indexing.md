# 0014: Sortieren per Drag & Drop: gemeinsame Reihenfolge mit Fractional Indexing

Status: akzeptiert

## Kontext

Artikel stehen bisher in der Reihenfolge, in der sie angelegt wurden (`created_at, id`). Der Haushalt möchte sie per Drag & Drop umsortieren, zum Beispiel nach dem Weg durch den Laden (#140). Die Reihenfolge soll für alle gleich sein und auch offline funktionieren.

Geschrieben wird über die Outbox per REST, ein Eintrag pro Artikel, und pro Feld gilt Last Write Wins mit HLC ([ADR 0004](0004-lww-pro-feld.md), [ADR 0006](0006-offline-phase-6.md)). Eine Sortierung muss in dieses Modell passen: Ein Verschieben darf nur den verschobenen Artikel ändern, und gleichzeitige Verschiebungen dürfen sich nicht gegenseitig zerstören.

## Entscheidung

1. Es gibt **eine gemeinsame Reihenfolge pro Liste** für den ganzen Haushalt, keine persönliche.
2. **Fractional Indexing:** Jeder Artikel bekommt einen Text-Schlüssel `sortKey` (Spalte `sort_key`). Zwischen zwei Schlüsseln passt immer ein dritter, ein Verschieben ändert also nur den Schlüssel des verschobenen Artikels.
   - `sortKey` ist ein **eigenes LWW-Feld** mit eigener HLC in `field_clocks`, genau wie `listId` ([ADR 0008](0008-grosse-bildschirme.md)). Gleichzeitige Verschiebungen desselben Artikels entscheidet die neuere Uhr; ein gleichzeitiges Abhaken oder Umbenennen bleibt erhalten.
   - Die Ordnung ist `(sortKey, id)`, byteweise verglichen. Gleiche Schlüssel entscheidet die ID.
3. **Neue Artikel** und Artikel, die **aus einer anderen Liste hereinkommen**, landen am Ende, hinter dem größten Schlüssel der Liste. Dabei zählen offene und abgehakte Artikel, gelöschte nicht.
4. **Abhaken ändert den Schlüssel nicht.** Wer einen Artikel zurückhakt, findet ihn an seinem alten Platz.
5. **Keine neue Dependency:** Der Algorithmus wird in Go und im Frontend in TypeScript selbst geschrieben, nach dem öffentlich beschriebenen Verfahren von David Greenspan, wie es rocicorp `fractional-indexing` (CC0) umsetzt: Base62, ASCII-sortiert, ein Kopfzeichen bestimmt die Länge des Ganzzahlteils, ein optionaler Bruchteil schafft Platz zwischen Nachbarn. Gemeinsame Testvektoren liegen in `api/testdata/sortkey.json`. Zwei Abweichungen von rocicorp: Grenzen in falscher Reihenfolge sind ein Fehler (statt sie zu tauschen), und die kleinste Ganzzahl allein wird nie geliefert, weil sie kein gültiger Schlüssel ist.
6. Ein Verschieben erzeugt **keinen Aktivitätseintrag**: Umsortieren ist Pflege der Liste, keine Nachricht an den Haushalt. Andere Geräte erfahren es über das normale `itemChanged`.
7. Ein Umsortieren setzt `updated_by`/`updated_at` nach der bestehenden Regel („mindestens ein Feld gewinnt“), ohne Sonderfall.
8. **Kein Rebalancing.** Ein Schlüssel ist höchstens 128 Zeichen lang. Der Server nimmt nur Schlüssel an, deren Ganzzahlteil höchstens 5 Zeichen hat (Kopf `W`–`Z` oder `a`–`d`, sonst `ITEM_SORT_KEY_INVALID`). Ein Schlüssel nahe der größten Ganzzahl würde das Anhängen in den Bruchteil zwingen, der nach einigen hundert Artikeln voll ist; 5 Zeichen reichen für rund 15 Millionen Anhänge. Kann der Server trotzdem nicht anhängen, antwortet er `409 LIST_ORDER_FULL` statt mit einem Serverfehler.
9. Den Schlüssel beim Anlegen erzeugt der Client. Schickt er keinen (ältere Clients, alte Outbox-Einträge), hängt der Server ans Ende an. Ebenso bei einem Verschieben in eine andere Liste ohne `sortKey`: Der Server vergibt den Schlüssel am Ende der Zielliste, aber nur, wenn das Verschieben selbst gewinnt.
10. Erledigte Artikel nutzen dieselbe Ordnung `(sortKey, id)`.

Verworfene Alternativen:

- **Ganzzahlige Positionen:** Ein Verschieben ändert die Position vieler Artikel (n Updates pro Move), offline entstehen Massenkonflikte.
- **Verkettete Liste (`prevId`):** Drei Updates pro Move, und gleichzeitige Moves können Zyklen oder verwaiste Artikel erzeugen.
- **Float-Positionen:** Nach etwa 50 Halbierungen in derselben Lücke ist die Genauigkeit erschöpft, und Go und JavaScript runden und formatieren unterschiedlich.
- **Array der IDs an der Liste:** Eine Person überschreibt die Reihenfolge der anderen komplett, und es passt nicht zur Outbox mit einem Eintrag pro Artikel.

## Konsequenzen

- Die Spalte `sort_key` hat `COLLATE "C"`, damit Postgres byteweise sortiert wie Go und TypeScript. Ein `CHECK` erlaubt nur `[0-9A-Za-z]` und 2 bis 128 Zeichen. Die Migration füllt bestehende Artikel in der bisherigen Reihenfolge (`created_at, id`) mit genau den Schlüsseln, die fortlaufendes Anhängen ab `a0` ergibt (`a0`…`az`, `b00`…`bzz`, `c000`…). Diese Artikel haben noch keine Uhr für `sortKey`; das erste Umsortieren gewinnt, wie bei `listId`.
- Fügt man immer wieder in dieselbe Lücke ein, wächst der Schlüssel um etwa ein Zeichen pro sechs Einfügungen. 128 Zeichen reichen für rund 700 Einfügungen in dieselbe Lücke; danach meldet der Algorithmus einen Fehler (`ErrKeyTooLong`). Im Alltag einer Einkaufsliste ist das unerreichbar, ein Rebalancing lohnt den Aufwand nicht.
- Zwei Personen, die gleichzeitig verschiedene Artikel in dieselbe Lücke ziehen, erzeugen denselben Schlüssel. Beide Artikel bleiben, die ID entscheidet ihre Reihenfolge. Dasselbe gilt für zwei gleichzeitige Creates ohne Schlüssel.
- Rollback: Die Spalte hat den Default `a0`, damit ein älteres Backend weiter Artikel anlegen kann. Das hat Folgen, die wir für das kurze Rollback-Fenster hinnehmen:
  - Artikel, die ein altes Backend anlegt, stehen oben in der Liste. Mehrere davon haben alle `a0`; untereinander ordnet sie die zufällige UUID, nicht die Reihenfolge des Anlegens.
  - Ein altes Backend hängt beim Verschieben nicht an: Der Artikel behält den Schlüssel aus der alten Liste und landet irgendwo in der Zielliste.
  - Ein altes Backend setzt beim Verschieben nur die Uhr von `listId`. Kommt danach ein Verschieben mit eigenem `sortKey` und älterer Uhr, verliert es `listId`; den Schlüssel verwirft der Server dann auch, sonst stünde der Artikel mit einem Schlüssel aus der Zielliste irgendwo in seiner Liste.
  - Die Down-Migration entfernt neben der Spalte auch die `sortKey`-Uhren aus `field_clocks`, damit ein späteres Up nicht frische Schlüssel mit Uhren alter Umsortierungen verbindet.

**Nachtrag [#139](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/139) (Kategorien, [ADR 0020](0020-kategorien-aus-dem-namen.md)):** In der gruppierten Ansicht lässt sich ein Artikel in seiner Gruppe sortieren. Eine Gruppe ist ein Ausschnitt der einen gemeinsamen Reihenfolge, einen eigenen Schlüssel je Gruppe gibt es nicht. Beispiel: Die Liste ist Milch, Brot, Joghurt, Nudeln, Butter, und Kühlregal zeigt Milch, Joghurt, Butter.

- **Die Nachbarn kommen nur aus der Gruppe.** Der Artikel steht danach direkt hinter dem Nachbarn darüber, ganz oben in der Gruppe direkt vor dem darunter. Butter an der Spitze ergibt Butter, Milch, Brot, Joghurt, Nudeln; Milch am Ende ergibt Brot, Joghurt, Nudeln, Butter, Milch. Alle anderen Artikel behalten ihre Reihenfolge.
- **Verglichen wird der Platz in der Gruppe.** Wer Butter anhebt und am selben Platz loslässt, schreibt nichts. Sonst stünde sie bei den anderen plötzlich vor den Nudeln.
- Ziehen und Pfeiltasten rechnen in beiden Ansichten mit derselben Funktion (`moveInGroup`); die flache Liste ist eine Gruppe mit allen offenen Artikeln.
- **Ziehen in eine andere Gruppe** sind zwei Änderungen, die nacheinander in die Outbox gehen: zuerst die Kategorie des Namens, dann der `sortKey` des Artikels. In der alten Gruppe hätte der neue Platz keinen Sinn. Kommt nur die erste an, steht der Artikel in der neuen Gruppe an der Stelle seines alten Schlüssels. Lehnt der Server die Kategorie ab (praktisch nur ein älteres Backend), steht der Artikel wieder in der alten Gruppe, behält aber den neuen Schlüssel; „Rückgängig“ gibt ihm den alten zurück.
  - Für den Platz gilt dieselbe Regel, die Nachbarn kommen aus der Zielgruppe. Steht der Artikel dort schon richtig, bleibt sein Schlüssel.
  - Artikel mit demselben Namen wechseln mit, behalten aber ihren Schlüssel. Ganz oben losgelassen, steht der gezogene Artikel auch vor ihnen.
  - Ist beim Loslassen von der Zielgruppe nichts mehr da, wird nur die Kategorie geschrieben. Ist nur ein Nachbar weg, zählt der andere.
  - „Rückgängig“ schreibt die alten Schlüssel zurück (`undo` von `reorder`), aber nur für Artikel, die noch in der Liste sind und noch den Schlüssel dieses Zugs haben. Hat jemand anders den Artikel inzwischen verschoben, bleibt sein Platz. Kategorie und Platz werden getrennt geprüft.
