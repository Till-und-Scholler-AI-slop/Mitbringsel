# 0017: „Auf die Liste“: Zutaten eines Rezepts in einem Stapel

Status: akzeptiert

## Kontext

Aus einem Rezept sollen Zutaten in einem Schritt auf eine Einkaufsliste kommen ([#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285), Schritt A12, [#455](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/455)). Steht eine Zutat schon offen auf der Liste, wird addiert statt doppelt eingetragen.

Artikel werden bisher einzeln geschrieben: ein Eintrag in der Outbox, ein REST-Aufruf, ein Ereignis, ein Aktivitätseintrag ([ADR 0006](0006-offline-phase-6.md)). Für ein Rezept mit 20 Zutaten wären das 20 Einträge im Verlauf, und bei einer Störung stünde nur ein Teil auf der Liste. Dazu kommt eine technische Grenze: Pro Live-Verbindung warten höchstens 64 Nachrichten, danach trennt der Hub sie als „zu langsam“. Ein Rezept hat bis zu 100 Zutaten.

Schon entschieden ([ADR 0016](0016-rezepte-neben-den-haushalten.md)): Batch-Endpunkt und Outbox-Typ `addBatch` (E6), Addieren bei gleicher oder umrechenbarer Einheit (E7), die Historie zählt mit, überschreibt aber keine Menge (E8). Am 22.12.2026 hat der Owner An17 bestätigt: „Aus Rezept“ am Artikel zeigt nur den Rezeptnamen, keine Portionen; `recipe_id` ist die einzige neue Spalte am Artikel. Am selben Tag hat er diesen ADR freigegeben und zwei Fragen entschieden: Der Rezeptname steht nur im Verlauf, wenn alle im Haushalt das Rezept lesen dürfen (Punkt 9), und ein Artikel, der schon auf der Liste stand, behält seine Herkunft (Punkt 6). Ebenfalls am 22.12.2026 hat er den Plan zum Zusammenführen freigegeben ([#461](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/461)): Die Notiz eines erhöhten Artikels sagt, wie viel davon für das Rezept ist („200 g für Lasagne“). Daraus folgen die Ergänzungen in den Punkten 2, 4 und 8.

## Entscheidung

1. **Ein Endpunkt, eine Transaktion:** `POST /lists/{listId}/items/batch` (`addItemsBatch`) nimmt `recipeId`, `clock`, `creates` (neue Artikel) und `updates` (neue Gesamtmenge für vorhandene Artikel). Es wird alles gespeichert oder nichts. Ungültige Angaben lehnen den ganzen Stapel ab; was sich auf der Liste inzwischen geändert hat, ist dagegen kein Fehler (Punkt 4).
2. **Der Client rechnet, der Server entscheidet:** Skalieren, Umrechnen und Zusammenführen geschieht im Client. `updates` trägt deshalb die fertige Summe, und LWW entscheidet wie bei jeder Änderung ([ADR 0004](0004-lww-pro-feld.md)). Ein `clock` gilt für den ganzen Stapel und ist hier Pflicht. Menge und Einheit gewinnen nur zusammen, sonst entstünde aus „700 g“ und „kg“ die Menge „700 kg“. Ein `update` darf auch eine neue Notiz tragen, mit `from` (die Notiz, die der Client gesehen hat) und `to` (die ganze neue Notiz). Sie folgt der Menge: Der Server schreibt sie nur, wenn Menge und Einheit gewinnen, die Uhr der Notiz gewinnt und die gespeicherte Notiz noch `from` ist. Das geht über LWW hinaus, weil der Nutzer die Notiz nicht selbst bearbeitet hat: Eine Notiz, die er nie gesehen hat, darf dabei nicht verschwinden.
3. **Wiederholen ist harmlos, ohne neue Tabelle:** Alle neuen IDs kommen vom Client. Kennt der Server schon eine davon, war der Stapel schon da, denn er wird nur ganz gespeichert. Dann ändert er nichts und antwortet mit dem heutigen Stand. Besteht ein Stapel nur aus `updates`, schützt die Uhr: Eine gleiche HLC gewinnt nicht. Eine Ausnahme braucht eine eigene Regel: Geht die Uhr eines Geräts mehr als 5 Minuten vor, ersetzt der Server sie durch seine Zeit, und beim zweiten Mal wäre sie neuer als die gespeicherte. Dann gilt ein `update` als schon gespeichert, wenn Zähler und Knoten der Uhr sowie Menge und Einheit gleich sind.
4. **Keine Zutat geht still verloren:** Jedes `update` bringt einen Ersatz (`fallback`) mit: einen neuen Artikel mit eigener ID und nur der Menge aus dem Rezept. Ist der vorhandene Artikel inzwischen gelöscht, abgehakt, verschoben oder unbekannt, legt der Server den Ersatz an. „Löschen gewinnt“ bleibt gültig: Der gelöschte Artikel wird nicht wiederbelebt. Hat jemand die Menge später geändert, gewinnt dessen Änderung, und es gibt keinen Ersatz. Der `fallback` trägt keinen Rezeptanteil in der Notiz: Alles an ihm kommt aus dem Rezept, das sagt schon `recipeId`.
5. **Antwort:** `items` (alle genannten Artikel, die es noch gibt, mit heutigem Stand) und `deleted` (die genannten, die gelöscht sind, mit `serverSeq`). Damit braucht der Client nach dem Senden nichts nachzuladen.
6. **Herkunft:** `items.recipe_id` (nullable, `ON DELETE SET NULL`) wird nur beim Anlegen gesetzt und hat keine Uhr. Ein zusammengeführter Artikel behält seine Herkunft. Verschieben, Umbenennen und Archivieren ändern sie nicht.
7. **Wer darf das Rezept als Quelle nennen:** Der Server prüft beim Schreiben mit `recipe_readable`, ob der Nutzer das Rezept **jetzt** lesen darf. Wenn nicht (gelöscht, Haushalt verlassen, offline gesammelt), legt er die Artikel trotzdem an, nur ohne Verweis.
8. **Der Name reist nicht am Artikel:** `Item` trägt nur `recipeId`. Ein Live-Ereignis geht mit demselben Inhalt an den ganzen Haushalt, ein Name darin stünde also auch bei Mitgliedern, die das Rezept nicht lesen dürfen. Der Client löst den Namen über seine Rezepte auf und zeigt sonst „Aus einem Rezept“. Ausnahme: In die Notiz eines erhöhten Artikels schreibt der Client den Namen, wenn nach seinem Stand alle im Haushalt das Rezept lesen dürfen, sonst „für ein Rezept“. Der Server prüft das nicht, denn eine Notiz ist freier Text.
9. **Ein Aktivitätseintrag:** Die neue Art `recipeAdded` steht für den ganzen Stapel, mit `count` (angelegte und erhöhte Artikel), `recipeId` und `recipeName`. Den Namen liest der Server aus der Datenbank, nie aus der Anfrage. Er steht nur dann im Eintrag, wenn **alle** Mitglieder des Haushalts das Rezept lesen dürfen.
10. **Ein Live-Ereignis:** `itemsChanged` trägt alle geänderten Artikel in einer Nachricht, wie `itemsDeleted` beim Entfernen.
11. **Historie:** Jeder angelegte oder erhöhte Artikel zählt einmal, seine Menge wird nicht gemerkt.
12. **Reihenfolge:** Der Client schickt `sortKey` in der Reihenfolge des Rezepts. Artikel ohne Schlüssel hängt der Server in der Reihenfolge der Anfrage an ([ADR 0014](0014-sortieren-fractional-indexing.md)).
13. **Grenzen:** 1 bis 100 Einträge pro Stapel (`creates` und `updates` zusammen, so viele wie ein Rezept Zutaten hat), 512 KiB pro Anfrage, 30 Stapel pro Minute und Nutzer. Eine Obergrenze für Artikel pro Liste gibt es weiterhin nicht.
14. **Archivierte Listen** nehmen einen Stapel an, wie heute einzelne Artikel. Eine gelöschte oder nicht mehr zugängliche Liste ist `404 LIST_NOT_FOUND`; es gibt keinen neuen Fehlercode.

Verworfene Alternativen:

- **Viele einzelne `createItem`:** halb übernommene Rezepte, bis zu 100 Einträge im Verlauf und Verbindungen, die der Hub trennt.
- **Teilweiser Erfolg mit einem Ergebnis pro Zeile:** Der Client müsste halbe Rezepte erklären und Reste neu senden. Die normalen Überschneidungen löst der `fallback`.
- **Zusammenführen auf dem Server:** Der Nutzer soll im Sheet vorher sehen, was passiert („+200 g → 700 g“), auch offline. Die Regeln stünden sonst in Go und TypeScript.
- **Zuwachs („+200 g“) statt Summe senden:** träfe bei gleichzeitigen Änderungen die richtige Summe, passt aber nicht zu LWW und verlangt das Umrechnen auch in Go. Mit E7 verworfen.
- **Nur eine `fallbackId` (Konzept v2):** Der Server kennt weder den Namen der Zutat noch ihre Einzelmenge, nur die neue Summe.
- **Eigene Stapel-ID mit Tabelle für erledigte Stapel:** würde nichts erkennen, was IDs und Uhr nicht schon erkennen (wie `opId` in ADR 0006).
- **Viele `itemChanged` statt eines neuen Typs:** überläuft den Sendepuffer (64).
- **`recipeName` am Artikel:** verrät private Titel, siehe Punkt 8.
- **Den Anteil des Rezepts als Daten speichern** (eigene Tabelle statt Text in der Notiz): Jeder läse ihn in seiner Sprache, und der Name erschiene nur bei denen, die ihn lesen dürfen. Dafür bräuchte es eine Migration, ein Feld an jedem Artikel und eigene Regeln für Konflikte, Verschieben und Löschen. Für diesen Hinweis lohnt das nicht; nachrüsten ginge mit einer rein hinzufügenden Migration.
- **Notiz mit reinem LWW:** Eine Notiz, die jemand anders inzwischen geschrieben hat, wäre weg, obwohl der Nutzer sie nie anfassen wollte.
- **Der Server hängt den Anteil an die Notiz an:** Dieselbe Regel stünde in Go und TypeScript, weil der Client das Ergebnis auch offline zeigen muss.
- **`servings` in der Anfrage (Konzept v2, v3):** Nach der Entscheidung zu An17 liest es niemand.

## Konsequenzen

- **Migration `00015`** fügt nur hinzu: die Spalte mit Teilindex und die Art `recipeAdded` in **beiden** Prüfregeln von `activity_entries` (`activity_entries_kind_check` und `activity_entries_names_check`). Ein älteres Backend läuft damit weiter und zeigt die Einträge an.
- **Ältere Clients** kennen `itemsChanged` nicht und verwerfen es. Ihnen fehlen die Artikel bis zum nächsten `ready`, spätestens nach etwa einer Stunde (Lebensdauer einer Verbindung). Deshalb lernt der Client das Ereignis schon mit A12, lange bevor A14 den ersten Stapel sendet. Die Aktivität zeigen ältere Clients als „hat etwas geändert“.
- **Rezept gelöscht** (auch mit dem Konto des Autors): `recipe_id` wird `NULL`, die Artikel bleiben. Dafür gibt es kein Ereignis und keine neue `serverSeq`; bis zum nächsten Laden zeigt ein Client einen Verweis, der `404 RECIPE_NOT_FOUND` ergibt. Ein Name im Verlauf bleibt dort höchstens 30 Tage.
- **Wird ein Rezept später privat,** bleibt der Name in alten Einträgen stehen. Umgekehrt ergänzt der Server ihn nicht nachträglich.
- **Text in der Notiz:** Steht der Rezeptname in einer Notiz, bleibt er dort ohne Frist, auch wenn das Rezept später privat oder gelöscht wird (im Verlauf höchstens 30 Tage). Jeder im Haushalt kann die Notiz ändern. Der Text steht in der Sprache dessen, der das Rezept auf die Liste gesetzt hat, und veraltet, wenn jemand danach die Menge ändert.
- **Gleichzeitige Mengenänderung:** Eine Seite gewinnt. Wer offline auf „700 g“ erhöht, kann eine ältere Änderung eines anderen überschreiben, die er noch nicht gesehen hat.
- **Zwei Rezepte im selben Moment** können gleiche `sortKey` bekommen; die Artikel stehen dann abwechselnd (ADR 0014 nimmt das hin).
- **Feste Sperrreihenfolge** im Stapel: Liste, Rezept, vorhandene Artikel nach ID, dann die Historie nach Schlüssel in einer Anweisung. So blockieren sich zwei Stapel oder ein Stapel und das Löschen der Liste oder desselben Rezepts nicht gegenseitig. Wird gleichzeitig ein **anderes** Rezept gelöscht, aus dem Artikel im Stapel stammen, kann PostgreSQL eine Seite abbrechen, weil das Löschen diese Artikel in einer anderen Reihenfolge sperren kann. Trifft es den Stapel, sendet die Outbox ihn erneut.
