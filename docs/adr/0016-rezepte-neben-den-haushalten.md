# 0016: Rezepte neben den Haushalten

Status: akzeptiert

Kurzfassung von Konzept v3 zu [#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285); die lange Form steht im Issue. Die Schritte stehen in der [Roadmap](../roadmap.md) (Phase 9).

## Kontext

Bisher hängt alles an einem Haushalt (im Code: Gruppe): Listen, Artikel, Aktivität, Vorschläge. Rezepte passen nicht in dieses Schema. Ein Rezept gehört einer Person, sie nimmt es mit, wenn sie einen Haushalt verlässt, und will es in allen ihren Haushalten zeigen, später auch öffentlich. Aus einem Rezept sollen Zutaten mit wenigen Tipps auf eine Einkaufsliste kommen.

Randbedingungen:

- Migrationen müssen hinzufügend sein: Ein Rollback betrifft nur das Image, nie die Datenbank (`docs/conventions.md`).
- Abgleich ab einer Nummer (`server_seq`) taugt nicht, weil die Nummern nicht in Commit-Reihenfolge kommen ([ADR 0006](0006-offline-phase-6.md)).
- Die Oberfläche ist noch nicht fertig entschieden (Erstellung, Bereich, Ansicht). Server und API dürfen deshalb von keinem Entwurf abhängen.

## Entscheidung

### Vom Owner entschieden

| Thema | Entscheidung | Datum |
| --- | --- | --- |
| Einordnung | Rezepte stehen **neben** den Haushalten, nicht in einem Haushalt | 2026-12-15 |
| Sichtbarkeit (E1) | pro Rezept `private`, `households` (alle, die **jetzt** einen Haushalt mit dem Autor teilen) oder `public` | 2026-12-15 |
| Besitz (E2, E3) | Das Rezept gehört dem Autor; nur er bearbeitet und löscht es | 2026-12-15 |
| Reihenfolge (E14) | Rezepte kommen vor den Anlass-Listen (#144) | 2026-12-15 |
| Sync (E4) | Schreiben nur online, Lesen auch offline | 2026-12-15 |
| Einheiten (E5) | eigene `IngredientUnit` als Obermenge von `Unit` | 2026-12-15 |
| Transport (E6) | Batch-Endpunkt und Outbox-Typ `addBatch` für „Auf die Liste“ (Details: ADR 0017) | 2026-12-15 |
| Zusammenführen (E7), Historie (E8) | gleiche oder umrechenbare Einheit wird addiert; die Historie zählt mit, überschreibt aber die Menge nicht | 2026-12-15 |
| Speicherform (E11) | Zutaten als eigene Tabelle, Schritte als `text[]` | 2026-12-15 |
| N1 Einstieg | Karte in der heutigen `StartView`, nicht auf #230 warten | 2026-12-15 |
| N2 Konto löschen | alle Rezepte des Nutzers werden gelöscht, auch öffentliche | 2026-12-15 |
| N3 Vorauswahl | neue Rezepte starten mit „Meine Haushalte“ | 2026-12-15 |
| N4 Gerät | nur die **eigenen** Rezepte liegen auf dem Gerät; alles andere braucht Netz | 2026-12-15 |
| N5 Live-Events | keine für Rezepte; Abgleich an festen Punkten | 2026-12-15 |
| N6 Übernehmen | Merken und Kopieren; eine Kopie darf wieder öffentlich werden, mit Herkunftszeile | 2026-12-15 |
| N7–N12 (Phase B) | ein Anzeigename, Bewertung als Schnitt (Phase C), Melden mit Automatik ab 3 Meldungen, Katalog nur mit Login, Suche per `tsvector`, Sprache am Rezept | 2026-12-15 |
| N13 | „Meine Haushalte“ heißt immer alle Haushalte | 2026-12-15 |
| Name am Rezept | aktueller Anzeigename per JOIN, kein Schnappschuss ([ADR 0015](0015-eigener-anzeigename.md), R4) | 2026-12-16 |
| Sync-Anzeige | nur die Listenseite zeigt sie, der Rezepte-Bereich nicht (#318) | 2026-12-17 |
| 1a Bilder | erst der Kern, dann Bilder als eigener Block in Phase A; auch an öffentlichen Rezepten, Melden und Ausblenden decken sie ab | 2026-12-17 |
| 1b Einordnung | Menüart, Ernährung, Schwierigkeit, Saison, Küche und der große Filter kommen in Phase A | 2026-12-17 |
| 1c Zeiten | **eine** freiwillige Dauer; keine Ruhezeit, keine Kalorien | 2026-12-17 |
| 2a Erstellung | Weg 3 „In Koch-Reihenfolge“ (am 2026-12-17 Favorit, dann endgültig) | 2026-12-18 |
| An17 „Aus Rezept“ | zeigt am Artikel nur den Rezeptnamen; am Artikel steht nur `recipe_id`, keine Portionen ([ADR 0017](0017-auf-die-liste.md)) | 2026-12-22 |

### Annahmen, bestätigt

Diese Punkte legen Datenmodell oder API fest und waren zuerst Annahmen. Der Owner hat das ADR am 2026-12-29 so angenommen, wie es gebaut ist ([#445](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/445)); An3 und An5 hatte er schon am 2026-12-18 entschieden, ebenso die Folge von An7, dass eine gewählte ID verrät, ob es sie schon gibt ([#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285)).

- **An1:** Kein Zusatz zum Titel und keine eigene Farbe am Rezept. Die Farbfläche ohne Bild ergibt sich aus der Rezept-ID und wird nicht gespeichert.
- **An2:** Die Einordnung steht als Spalten mit festen Werten in `recipes`, keine eigene Tabelle.
- **An3:** Die Wertelisten der Einordnung sind die vom Canvas (Filter-Sheet), siehe [Datenmodell](../data-model.md#rezepte).
- **An4:** „Vegan“ schließt „Vegetarisch“ ein; der Server ergänzt `vegetarian` beim Speichern.
- **An5:** Eine Zutat kann an einem Schritt hängen (`step`), damit Weg 3 seine Zuordnung speichern kann.
- **An6:** Der Server verlangt keine Zutat; „mindestens eine Zutat“ prüft nur der Editor. Pflicht sind auf dem Server Titel, Portionen und Sichtbarkeit; eintippen muss man davon nur den Titel, die anderen beiden sind im Editor vorbelegt.
- **An7:** Der Client darf beim Anlegen die ID wählen (wie bei Artikeln), damit doppeltes Tippen auf „Speichern“ kein zweites Rezept erzeugt.
- **An8:** Die Sammlung kommt vollständig in einer Antwort, ohne Paging.
- **An9:** `hidden_at` gibt es schon in Phase A (immer leer), weil die Leseregel es schon kennt.

### Was daraus folgt

- **Rezept als Dokument:** Jeder Editor liefert am Ende dasselbe `RecipeContent` (Titel, Portionen, Sichtbarkeit, Zutaten, Schritte, freiwillige Felder). Der Server prüft es und legt das Rezept damit an oder ersetzt es ganz. Kein LWW pro Feld wie bei Artikeln: Es schreibt nur der Autor.
- **Konflikt:** Beim Ersetzen schickt der Client die `serverSeq`, auf der er aufbaut (`baseSeq`). Hat inzwischen ein anderes eigenes Gerät gespeichert, antwortet der Server `409 RECIPE_OUTDATED` und ändert nichts.
- **Leseregel an einer Stelle:** Eine SQL-Funktion `recipe_readable` entscheidet, wer ein Rezept lesen darf; jede Query ruft sie auf (Vorbild `item_history_key`, [ADR 0013](0013-artikel-autovervollstaendigung.md)). Nicht lesbar sieht aus wie nicht vorhanden (`404 RECIPE_NOT_FOUND`). Schreiben darf nur der Autor; ein lesbares fremdes Rezept ergibt `403`.
- **Endpunkte Phase A:** `GET /me/recipes` (Sammlung: eigene, gemerkte und die der Mitbewohner, als kleine Einträge mit dem Grund, warum sie dabei sind), `GET /recipes?ids=…` (bis 50 ganze Rezepte), `POST /recipes`, `GET`/`PUT`/`DELETE /recipes/{recipeId}`, `PUT`/`DELETE /recipes/{recipeId}/save` (Merken). Kopieren ist `POST /recipes` mit `copiedFromId`.
- **Öffentlich erst in Phase B:** Den Wert `public` gibt es im Schema von Anfang an; der Service lehnt ihn ab (`403 RECIPE_PUBLIC_DISABLED`), bis ein Schalter in Phase B ihn freigibt.
- **Abgleich ohne Live-Events:** Nach jedem `ready` und beim Öffnen des Rezepte-Bereichs (höchstens einmal pro Minute) holt der Client die Sammlung und vergleicht seine eigenen Rezepte einzeln über `serverSeq`; nach `groupChanged` und `groupRemoved` lädt er sie neu. Kein Delta ab einer Nummer.
- **Auf dem Gerät:** Eigene Rezepte liegen ganz in IndexedDB (neuer Store `recipes`). Rezepte der Mitbewohner und gemerkte liegen nur im Arbeitsspeicher. Ein Entwurf im Editor wartet lokal, bis wieder Netz da ist.
  - Nachtrag [#382](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/pull/382) (Rezepte-Bereich): Die Sammlung (`collection` im Rezept-Store) liegt nur im Speicher, nie in IndexedDB. Offline zeigen „Haushalte“ und „Gemerkt“ nur, dass sie Netz brauchen.
  - Nachtrag [#527](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/527) („Aus Rezept“ am Artikel): Von Rezepten der anderen und gemerkten liegen zusätzlich **die Namen** auf dem Gerät, nichts vom Inhalt. Sonst stünde nach einem Neustart ohne Netz, also oft im Laden, am Artikel nur „Ein Rezept“. Gespeichert sind nur Namen, die der letzte gelungene Abgleich genannt hat; Logout und ein anderer Nutzer löschen sie ([Client: Rezepte](../sync/client-recipes.md)).
- **Einordnung im Code:** `course`, `diets`, `difficulty`, `seasons`, `cuisine`, in der Oberfläche „Einordnen“. Das Wort „Kategorien“ bleibt den Artikel-Kategorien (#139).
- **Grenzen:** höchstens 200 eigene Rezepte und 500 Merk-Einträge pro Nutzer, 100 Zutaten und 50 Schritte pro Rezept.
- **Spätere ADRs:** 0017 „Auf die Liste“ (Batch, `items.recipe_id`, Aktivität `recipeAdded`), 0018 Bilder, 0019 öffentlicher Katalog. Dazu Nachträge zu [ADR 0012](0012-kontoloeschung.md) (Konto löschen, Schritt A5) und [ADR 0010](0010-offsite-backups-und-alerting.md) (Bilder in der Sicherung, Schritt A19).

Verworfene Alternativen:

- **Rezepte in einem Haushalt, wie Listen:** Wer einen Haushalt verlässt, verlöre seine Rezepte, und ein Rezept müsste für jeden Haushalt kopiert werden. Vom Owner verworfen.
- **Einordnung als eigene Tabelle (`recipe_tags`):** lohnt erst, wenn Nutzer eigene Werte anlegen dürfen; das ist nicht geplant und bräuchte bei öffentlichen Rezepten Moderation. Spalten lassen sich ohne JOIN lesen und filtern.
- **Alle sichtbaren Rezepte aufs Gerät (Konzept v2):** mehr Speicher und Abgleich für Rezepte, die man selten offline braucht. Vom Owner zugunsten von N4 verworfen; mehr aufs Gerät zu legen ist später ein reiner Client-PR.
- **Rezepte über die Outbox und LWW pro Feld:** viel Aufwand, obwohl nur eine Person schreibt. Ein ganzes Dokument mit `baseSeq` reicht.
- **Live-Events für Rezepte:** Rezepte gehören keinem Haushalt, der WebSocket verteilt aber pro Haushalt. Ein Abgleich an festen Punkten reicht für Inhalte, die sich selten ändern.
- **Name des Autors als Schnappschuss am Rezept:** widerspricht [ADR 0015](0015-eigener-anzeigename.md); ein geänderter Name wäre an alten Rezepten falsch.

## Konsequenzen

- **Migration nur hinzufügend:** `00014_recipes.sql` legt drei Tabellen (`recipes`, `recipe_ingredients`, `recipe_saves`) und die Funktion `recipe_readable` an. Ein älteres Backend läuft damit weiter.
- **Haushalt verlassen ändert keine Zeile,** nur das Ergebnis der Leseregel. Merk-Einträge auf nicht mehr lesbare Rezepte bleiben unsichtbar liegen, Kopien bleiben.
- **Offline:** Das Rezept eines Mitbewohners geht ohne Netz nicht auf die Liste, und Merken hilft offline nicht (Folge von N4).
- **Änderungen anderer kommen verzögert:** Ohne Live-Events sieht man ein geändertes Rezept eines Mitbewohners erst beim nächsten Abgleich.
- **Neue Werte der Einordnung** kosten eine kleine Migration, die den `CHECK` ersetzt, und einen neuen Enum-Wert im Vertrag.
- **Sammlung ohne Paging:** bei 50 eigenen, 150 fremden und 30 gemerkten Rezepten etwa 90 KB je Abgleich. Paging lässt sich als freiwilliger Parameter nachrüsten.
- **Die Oberfläche bleibt frei:** Ein anderer Editor-Weg, eine andere Bereichs-Variante oder Ansicht ändert weder Schema noch API; das Feld `step` bleibt dann leer.
- **Konto löschen** entfernt per `ON DELETE CASCADE` alle Rezepte des Nutzers samt Zutaten und Merk-Einträgen; Kopien anderer verlieren nur ihren Verweis (`copied_from_id` wird `NULL`).
- **Neue Fehlercodes** (`RECIPE_*`, `TOO_MANY_RECIPES`, `TOO_MANY_RECIPE_SAVES`) brauchen Texte in `de.json` und `en.json`.
