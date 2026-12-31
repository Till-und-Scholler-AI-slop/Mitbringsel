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
| N4 Gerät | nur die **eigenen** Rezepte liegen auf dem Gerät; alles andere braucht Netz. Geändert am 2026-12-30: auch gemerkte, ohne Bilder ([Nachtrag #652](#nachtrag-652-gemerkte-rezepte-ohne-netz)) | 2026-12-15 |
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

## Nachtrag #652: Gemerkte Rezepte ohne Netz

Status: vorgeschlagen

Der Owner hat am 2026-12-30 entschieden: „Merken“ heißt auch, dass das Rezept ohne Netz da ist, ohne seine Bilder ([#652](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/652)). Das ändert N4. **Wie** das geht, ist ein Vorschlag; offene Punkte stehen [am Ende](#offen-für-den-owner). Bis zur Umsetzung gilt der Text oben.

### Vorschlag

1. **Was auf dem Gerät liegt:** von jedem gemerkten, lesbaren Rezept der ganze Text, dazu wann es gemerkt wurde. Vom Bild nur die Angaben (ID, Maße, Ausschnitt), keine Datei: Eine offline begonnene Kopie braucht sie, damit der Server das Bild beim Speichern mitkopiert ([ADR 0018](0018-bilder-fuer-rezepte.md)). `copiedFrom` wird nicht gespeichert, weil darin der Name einer dritten Person steht und die Ansicht ihn bei fremden Rezepten nicht zeigt. Nicht gemerkte Rezepte der Haushalte brauchen weiter Netz.
2. **Der Server bleibt die einzige Stelle, die entscheidet, wer lesen darf.** `GET /me/recipes` nennt alle Rezepte, die der Nutzer jetzt sehen darf. Was dort nicht mehr als gemerkt steht, löscht das Gerät. Das Gerät erfährt den Grund nicht: Gelöscht, privat gestellt und „kein gemeinsamer Haushalt mehr“ sehen gleich aus, wie bei `404`.
3. **Teil des vorhandenen Abgleichs**, nach den eigenen Rezepten: Er läuft nach jedem `ready`, beim Öffnen des Bereichs, nach Haushalts-Events und nach „Merken“. Zuerst löscht er, dann lädt er Fehlendes und Geändertes. Neu geladen wird bei einer **anderen** `serverSeq`, nicht nur bei einer höheren, denn an der Kopie ändert hier niemand etwas. Name und Avatar des Autors, die Angaben zum Bild und der Zeitpunkt des Merkens kommen bei jedem Abgleich aus der Sammlung. So bleibt kein alter Name liegen wie bei eigenen Kopien ([#454](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/454)).
4. **Laden in kleinen Paketen:** nacheinander, je 20 Rezepte, das zuletzt gemerkte zuerst, jedes Paket gleich gespeichert. Scheitert eines, macht der nächste Abgleich dort weiter. Der Abgleich der eigenen Rezepte gilt trotzdem als gelungen.
5. **Eigener Object Store** `savedRecipes`, ein Eintrag pro Rezept; die Datenbank auf dem Gerät steigt von Version 8 auf 9. Was fehlt oder zu viel ist, entscheidet der Stand **auf dem Gerät**, nicht der im Speicher des Tabs, in einer Transaktion. Damit kommen sich zwei Tabs nicht in die Quere, und eine spät geöffnete Datenbank holt der nächste Abgleich nach (die Lücke aus [#637](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/637) entsteht hier nicht).

### Was mit der Kopie geschieht

| Fall | Auf diesem Gerät | Auf anderen Geräten |
| --- | --- | --- |
| Autor löscht das Rezept oder sein Konto | weg beim nächsten Abgleich | ebenso |
| Autor stellt es auf „Privat“ | weg beim nächsten Abgleich; der Merk-Eintrag bleibt auf dem Server, und das Rezept kommt zurück, wenn es wieder lesbar ist | ebenso |
| Autor ändert es | neue Fassung beim nächsten Abgleich oder Öffnen | ebenso |
| Autor verlässt den letzten gemeinsamen Haushalt | `groupChanged` stößt den Abgleich an, danach weg | ebenso |
| Nutzer verlässt einen Haushalt oder wird entfernt | bei `groupRemoved` alle Kopien sofort weg, noch vor dem Abgleich; der lädt die weiter lesbaren neu | mit Verbindung ebenso, sonst beim nächsten Abgleich |
| Nutzer merkt es nicht mehr | sofort weg | beim nächsten Abgleich |
| Öffnen ergibt `404` | sofort weg | beim nächsten Abgleich |
| Abmelden, eigenes Konto löschen, anderer Nutzer meldet sich an | sofort weg, mit allem anderen; keine Nachfrage, denn es geht nichts verloren | unberührt; nach dem Löschen des Kontos wie heute bei allen Daten |
| Sitzung läuft ab | bleibt unsichtbar liegen, wie alle Daten heute | unberührt |
| Gerät ist wochenlang ohne Netz | bleibt lesbar, bis es wieder Verbindung hat | – |

Bei `groupRemoved` löscht der Client schon heute die Namen fremder Rezepte sofort. Er könnte auch selbst ausrechnen, welche Kopien bleiben dürfen, dann stünde die Leseregel aber ein zweites Mal im Client. Alles zu löschen kostet einmal Nachladen, und Haushalte verlässt man selten.

**Was der Autor erwarten darf:** Löscht er ein Rezept oder nimmt es zurück, verschwindet es auf jedem anderen Gerät, sobald die App dort wieder mit dem Server abgleicht. Vorher nicht: Ein Gerät ohne Netz oder mit geschlossener App kann das nicht erfahren. Ohne Live-Events (N5) kann es auch auf einem verbundenen Gerät bis zum nächsten Abgleich dauern. Technisch verhindern lässt sich das Behalten ohnehin nicht, denn wer lesen darf, darf auch kopieren (N6).

Damit stimmen zwei Texte der App nicht mehr ganz: Beim Löschen eines Rezepts steht „Auch weg für alle in …, auch wenn sie es gemerkt haben“, beim Löschen des Kontos etwas Ähnliches ([ADR 0012](0012-kontoloeschung.md)). Beide sollen sagen, dass das auf Geräten ohne Verbindung erst mit der nächsten Verbindung gilt.

### Zahl und Größe

Der Server erlaubt 500 lesbare Merk-Einträge; eine eigene Grenze auf dem Gerät braucht es nicht. Gerechnet mit erzeugten Rezepten, als JSON ohne Kompression:

| Rezept | eines | 30 gemerkte | Paket mit 20 | 500 gemerkte |
| --- | --- | --- | --- | --- |
| üblich (12 Zutaten, 6 Schritte) | 3,5 KiB | 0,1 MiB | 70 KiB | 1,7 MiB |
| lang (25 Zutaten, 12 Schritte) | 10 KiB | 0,3 MiB | 200 KiB | 4,8 MiB |
| an jeder Grenze | 154 KiB | 4,5 MiB | 3 MiB | 75 MiB |

Die letzte Zeile ist nur theoretisch, erklärt aber die Pakete zu 20: Ein Paket mit 50 solchen Rezepten wäre 7,5 MiB groß, und der Client bricht nach 15 Sekunden ab. Nach dem Update lädt jedes Gerät die schon gemerkten Rezepte einmal.

**Der Browser darf den Speicher leeren.** Safari löscht nach sieben Tagen Nutzung ohne Interaktion mit der Seite alles, was Skripte gespeichert haben; eine Web-App auf dem Home-Bildschirm zählt ihre Tage selbst ([WebKit, 2020](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)). Auch bei knappem Platz darf ein Browser löschen, solange die Seite nicht um dauerhaften Speicher gebeten hat ([WebKit, 2023](https://webkit.org/blog/14403/updates-to-storage-policy/), [Storage Standard](https://storage.spec.whatwg.org/#storage-pressure)). Das gilt heute schon für eigene Rezepte und Listen. „Ohne Netz da“ ist also der Normalfall, keine Garantie. Dauerhaften Speicher anzufragen ist ein eigenes Thema ([#671](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/671)).

### Was der Nutzer sieht

- **Öffnen:** Die Kopie steht sofort da, auch mit langsamem Netz; die frische Fassung ersetzt sie. Statt des Bildes steht offline die Farbfläche, statt des Avatars stehen die Initialen.
- **Portionen, Mengen am Schritt, „Auf die Liste“:** wie bei einem eigenen Rezept; die Zutaten warten in der Outbox. Darf der Nutzer das Rezept beim Senden nicht mehr lesen, legt der Server die Artikel trotzdem an, nur ohne Verweis ([ADR 0017](0017-auf-die-liste.md), Punkt 7).
- **„Kopieren und anpassen“:** geht offline, und der Editor führt danach zum Original zurück, wenn es auf dem Gerät liegt.
- **Bereich „Gemerkt“:** offline die Kacheln der Rezepte auf dem Gerät mit Farbfläche; Suchen, Sortieren und Filtern gehen. Die Karte „Gemerktes braucht Netz“ bleibt nur, wenn nichts Gemerktes auf dem Gerät liegt. „Haushalte“ braucht weiter Netz. Merken und Entmerken gehen weiter nur online.
- **Rezept ist beim Zurückkommen weg:** Es fehlt in „Gemerkt“, ohne Meldung. Ist es gerade offen, bleibt es bis zum Verlassen der Seite stehen, mit dem Hinweis, dass es nicht mehr geteilt ist; auf dem Gerät ist es da schon gelöscht. Heute verschwindet ein online geöffnetes fremdes Rezept auch nicht vom Bildschirm.
- **Nie geladenes Rezept:** weiter „Dieses Rezept ist nicht auf diesem Gerät. Mit Verbindung lädt es.“ Das trifft Rezepte, die nicht gemerkt sind, und selten ein gemerktes, dessen Paket noch fehlte. Wer online auf „Merken“ tippt, hat die geöffnete Fassung sofort auf dem Gerät.

### #453

[#453](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/453) (leere Seite nach „Zurück“ zu einem fremden Rezept ohne Netz) löst sich damit nur für gemerkte Rezepte. Für die übrigen reicht ein kleiner Zusatz an derselben Stelle: Der Store hält die zuletzt geöffneten fremden Rezepte (Vorschlag: 10) nur im Speicher des Tabs. Sie gehen bei `404`, `groupRemoved`, Abmelden und wenn die Sammlung sie nicht mehr nennt. Nach einem Neuladen ohne Netz sind sie weg.

### Was sich ändert

- **API-Vertrag, Server und PostgreSQL:** nichts. `GET /me/recipes` und `GET /recipes?ids=…` reichen. Es gibt keine inkompatible Änderung.
- **Gerät:** Version 9 mit dem neuen Object Store. Vorhandene Daten bleiben. Wie bei jeder neuen Version kommt ein noch offener alter Tab nicht mehr an die Datenbank, und nach einem Rollback der App läuft die ältere Version nur online ([Offline](../sync/offline.md)). So lange räumt auch niemand die Kopien auf; Abmelden löscht sie trotzdem.
- **Datenschutzerklärung ([#97](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/97)):** Texte und Namen anderer liegen auf dem Gerät. Rechtlich geprüft ist das hier nicht.
- **Öffentliche Rezepte (Phase B):** Der Abgleich gilt unverändert, auch für ausgeblendete. ADR 0019 muss prüfen, ob die Verzögerung nach dem Melden reicht. Die Regel aus #453 muss dann neu gefasst werden, weil die Sammlung nicht jedes lesbare Rezept nennt.

### Verworfen

- **Gemerkte in den Store `recipes` legen:** spart die neue Version, aber der Code hält alles darin für eigene Rezepte („Meine“, Bearbeiten, Löschen).
- **Eigener Abgleich nur für Gemerktes:** eine zweite Anfrage für dasselbe Ergebnis und eine zweite Stelle, die über Löschen entscheidet.
- **Liste der entfernten Rezepte oder Delta ab einer Nummer:** Die Sammlung ist ohnehin vollständig, und ein Delta ist nicht sicher ([ADR 0006](0006-offline-phase-6.md)).
- **Live-Event „nicht mehr lesbar“:** widerspricht N5 und erreicht ein Gerät ohne Netz auch nicht.
- **Alle Rezepte der Haushalte aufs Gerät:** mehr fremde Texte, die niemand ausgewählt hat. Entschieden sind nur die gemerkten.
- **Antworten der API im Service Worker speichern:** verstößt gegen [ADR 0006](0006-offline-phase-6.md), und das Löschen wäre schwerer zu steuern.

### Offen für den Owner

1. **Gerät lange ohne Netz:** Kopien ohne Frist behalten (Empfehlung) oder nach 30 Tagen ohne Abgleich löschen? Eine Frist wirkt nur, wenn jemand die App öffnet, und nach der Uhr des Geräts. Listen und Artikel haben auch keine.
2. **Offenes Rezept, das inzwischen weg ist:** bis zum Verlassen stehen lassen, mit Hinweis (Empfehlung), oder sofort durch „Dieses Rezept gibt es nicht mehr“ ersetzen?
3. **Texte beim Löschen** von Rezept und Konto um den Hinweis auf Geräte ohne Verbindung ergänzen (Empfehlung) oder lassen?
4. **#453** gleich ganz lösen, mit den zuletzt geöffneten Rezepten im Speicher (Empfehlung), oder nur für gemerkte?
