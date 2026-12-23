# 0018: Bilder für Rezepte

Status: akzeptiert

Was davon schon gebaut ist, steht in der [Roadmap](../roadmap.md) (Phase 9, A19 und A20).

## Kontext

Ein Rezept soll ein freiwilliges Bild bekommen, zu sehen in Kachel, Rezeptansicht und Editor ([#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285)). Ohne Bild bleibt die Farbfläche. Es sind die ersten Binärdaten der App. Bisher schreibt das Backend nichts auf die Platte: Sein Container ist schreibgeschützt und hat kein `/tmp`. Der Dump der Datenbank ist die einzige Sicherung ([ADR 0010](0010-offsite-backups-und-alerting.md)), und fremde Rezepte liegen nicht auf dem Gerät ([ADR 0016](0016-rezepte-neben-den-haushalten.md), N4).

Vom Owner entschieden:

| Thema | Entscheidung | Datum |
| --- | --- | --- |
| Reihenfolge, öffentliche Rezepte | Bilder kommen als eigener Block in Phase A; in Phase B auch an öffentlichen Rezepten, Melden und Ausblenden decken sie ab | 2026-12-17 |
| Speicherort | Dateien in einem eigenen Docker-Volume, in der Datenbank nur die Angaben dazu | 2026-12-23 |
| Offline | zuerst nur die Farbfläche, auch bei eigenen Rezepten | 2026-12-23 |
| Bild offline auswählen | ja, es liegt beim Entwurf auf dem Gerät und geht beim Speichern mit hoch | 2026-12-23 |
| „Kopieren und anpassen“ | Die Kopie bekommt eine eigene Kopie des Bildes; für öffentliche Rezepte in Phase B neu entscheiden | 2026-12-23 |
| Browser-Cache | bei jedem Bild nachfragen, beim Abmelden leeren | 2026-12-23 |
| Metadaten im Foto | Die App entfernt sie vor dem Senden, das Backend bleibt streng und lehnt ab, was noch welche hat (Punkte 3 und 4) | 2026-12-23 |
| Zwei Geräte ändern dasselbe Bild | Der Server lehnt die zweite Änderung ab, und die App fragt nach (Punkt 8) | 2026-12-23 |

Alles Weitere hat dieser ADR vorgeschlagen; der Owner hat ihn am 2026-12-23 angenommen.

## Entscheidung

### Bild und Ausschnitt

1. **Das Gerät verkleinert, das Backend prüft.** Aus dem Foto entstehen zwei JPEGs: groß (längste Seite höchstens 1600 px, Ziel unter 400 KB) und Vorschau (höchstens 640 px). Das Original verlässt das Gerät nie. Es braucht keine neue Dependency.
2. **Ausschnitt als drei Zahlen:** `focusX` und `focusY` (0 bis 1, Mitte 0,5) und `zoom` (1 bis 4). Das Bild bleibt ganz. Jeder Rahmen (Kachel, Kopf, Editor) füllt sich selbst: Bei `zoom` 1 passt das Bild gerade so, dass nichts frei bleibt, der Punkt rückt so nah an die Mitte, wie es die Ränder erlauben.
3. **Was das Backend verlangt,** sonst `400 RECIPE_IMAGE_INVALID`:
   - beide Dateien JPEG, je höchstens 1 MiB, Maße wie oben und bei beiden dasselbe Seitenverhältnis (auf 1 px gerundet), sonst passte der Ausschnitt nicht zu beiden.
   - Zuerst die Maße (`jpeg.DecodeConfig`), dann ganz dekodieren. Der Kopf allein genügt nicht: Eine halbe Datei besteht `DecodeConfig`. Ganz dekodieren dauert bei 1600 × 1600 px etwa 20 ms.
   - keine Metadaten: erlaubt sind nur die Abschnitte, die zum Bild gehören, dazu JFIF, Adobe und das Farbprofil. EXIF und XMP (APP1), IPTC (APP13), Kommentare und Bytes hinter dem Bildende führen zur Ablehnung, denn auch darin kann ein Ort stehen.
4. **Der Client entfernt die Metadaten-Abschnitte vor dem Senden selbst.** Das Neu-Kodieren im Canvas entfernt zwar Ort und Kameradaten, aber Safari schreibt danach einen eigenen EXIF-Block (Farbraum, Maße) und einen leeren IPTC-Block in jedes JPEG [1][2]. Ohne diesen Schritt lehnte das Backend jedes Foto vom iPhone ab. Es sind nur Abschnitte im Dateikopf, das Bild wird nicht noch einmal kodiert.

### Routen

| Route | Inhalt | Limit |
| --- | --- | --- |
| `PUT /recipes/{recipeId}/image` | `multipart/form-data` mit drei Teilen in dieser Reihenfolge: `meta` (JSON: `id`, `baseSeq`, Ausschnitt), `large`, `preview` | 10 pro Minute und Nutzer |
| `PUT /recipes/{recipeId}/image/crop` | JSON: `imageId`, `baseSeq`, Ausschnitt | wie Rezepte schreiben |
| `DELETE /recipes/{recipeId}/image?baseSeq=…` | | wie Rezepte schreiben |
| `GET /recipes/{recipeId}/images/{imageId}/{size}` | `size` ist `large` oder `preview`; Antwort `image/jpeg` | keins, wie beim Lesen von Rezepten |

- **Schreiben** darf nur der Autor, mit denselben Antworten wie beim Rezept: nicht lesbar `404 RECIPE_NOT_FOUND`, lesbar, aber fremd `403`. Alle drei antworten mit `image` und `imageSeq`, wie sie jetzt gespeichert sind.
- **Lesen** darf, wer das Rezept lesen darf: dieselbe Funktion `recipe_readable`. Alles andere (nicht lesbar, altes Bild, Datei fehlt) ist einheitlich `404 RECIPE_IMAGE_NOT_FOUND` und verrät so nichts.
- **Kein Zwischenspeichern auf der Platte:** Das Backend liest die Teile mit `r.MultipartReader()` in den Speicher. `ParseMultipartForm` legt große Teile in `/tmp` ab und scheitert im Container. Der ganze Body ist höchstens 2 MiB plus 64 KiB groß und muss nach 60 Sekunden da sein (`http.ResponseController`), weil der Server sonst keine Frist für Bodys hat.

### Wiederholen und zwei Geräte

5. **Die Bild-ID kommt vom Client** (UUIDv7, beim Auswählen vergeben), wie bei Artikeln und Rezepten. Sie gilt nur innerhalb des Rezepts. Den Namen der Datei vergibt der Server (`file_id`); eine fremde ID kann deshalb nie eine fremde Datei treffen, und eine Datei wird nie überschrieben.
6. **Das Bild hat eine eigene Nummer, `imageSeq`** (aus `change_seq`, 0 = nie ein Bild). Jede Änderung am Bild vergibt eine neue, auch das Entfernen. **Die Zeile des Rezepts bleibt unberührt:** `serverSeq` und `updatedAt` ändern sich nicht. Das Speichern des Rezepts prüft also weiter nur den Text. Sonst käme „Anderswo geändert“, obwohl nur ein Bild dazukam, sogar auf demselben Gerät, wenn die Antwort auf den Upload verloren ging. Auch wiederholtes Anlegen erkennt der Client an `createdAt = updatedAt`.
7. **Abgleich:** `Recipe` und `RecipeSummary` tragen beide `image` und `imageSeq`. Der Client übernimmt das Bild aus der Sammlung, wenn ihre `imageSeq` höher ist, ohne das Rezept neu zu laden. Eine ältere Antwort bringt so kein altes Bild zurück.
8. **Zwei Geräte:** Jede Änderung nennt in `baseSeq` die `imageSeq`, von der sie ausging. Passt sie nicht mehr, ändert der Server nichts und antwortet `409 RECIPE_IMAGE_OUTDATED`. Der Client lädt neu und fragt. Ein Bild kann tagelang auf „Erneut versuchen“ warten und soll dann kein neueres still ersetzen.
9. **Wiederholen ist harmlos:** Gilt das Gewünschte schon (dieselbe Bild-ID, derselbe Ausschnitt, kein Bild mehr), ist die Antwort ein Erfolg mit dem heutigen Stand, ohne Blick auf `baseSeq`. Ein verspäteter erster Versuch, dessen Bild schon ersetzt wurde, bekommt dagegen `409`.

### Tabelle

`recipe_images`, höchstens eine Zeile pro Rezept (Migration `00017`, nur hinzufügend; Spalten im [Datenmodell](../data-model.md#bilder-für-rezepte)). Entfernen löscht die Zeile nicht, sondern leert sie: Ohne die Nummer wüsste ein Client nicht, ob „kein Bild“ neuer ist als sein Bild. Geschrieben wird mit einer Anweisung (`INSERT … ON CONFLICT DO UPDATE … WHERE seq = baseSeq`). Von zwei gleichzeitigen Uploads gewinnt so genau einer, Speichern des Textes und Upload warten nicht aufeinander, und ein Upload in ein gerade gelöschtes Rezept scheitert am Fremdschlüssel (`404`).

In der Antwort ist `image` `null` oder `{ id, width, height, focusX, focusY, zoom }`, in `Recipe` und in der Sammlung gleich. Die Adresse baut der Client aus den IDs. `RecipeContent` bekommt kein Feld für das Bild.

### Dateien

10. **Ablage:** `<file_id>-large.jpg` und `<file_id>-preview.jpg` in einem flachen Ordner. `IMAGE_DIR` nennt ihn (in den Containern `/data/images`), außerhalb der Entwicklung ist die Variable Pflicht. Kann das Backend dort nicht schreiben, startet es nicht; `deploy.sh` rollt dann zurück.
11. **Schreiben:** erst die Dateien (als `.tmp` anlegen, `fsync`, umbenennen), dann die Zeile. Nie andersherum, sonst zeigte die Datenbank auf eine Datei, die es nicht gibt.
12. **Löschen darf nur der Aufräum-Job.** Er läuft beim Start und stündlich und entfernt Dateien, die älter als eine Stunde sind und zu keiner Zeile gehören, auch liegengebliebene `.tmp`. Einzige Ausnahme: Scheitert das Schreiben, entfernt der Upload seine eigene halbe `.tmp`-Datei sofort, denn zu ihr gibt es nie eine Zeile. Die Regel deckt alles ab: Bild ersetzt oder entfernt, Rezept oder Konto gelöscht, abgebrochener Upload, Rollback, Restore. Lesbar ist ein Bild sofort nicht mehr, die Datei verschwindet spätestens nach zwei Stunden.

### Volume und Rechte

Mit den echten Images ausprobiert (Docker 29, Dezember 2026):

- **Besitzer:** Ein neues Volume gehört `root`, und das Backend (UID 65532) darf nicht hineinschreiben. Liegt `/data/images` dagegen schon im Image und gehört `nonroot`, übernimmt Docker den Besitzer. Das gilt auch, wenn `backup-offsite` das Volume zuerst einbindet, aber nur, solange es leer ist. Das Dockerfile legt den Ordner deshalb im Build an (`COPY --chown`; distroless hat kein `mkdir`).
- **Lesen für die Sicherung:** `backup-offsite` läuft als `BACKUP_USER` und bindet das Volume nur lesend ein. Es braucht Dateien mit `0644`. `os.CreateTemp` legt sie mit `0600` an, dann bricht `restic` mit einem Fehler ab. Also `os.OpenFile` mit `O_EXCL` und `0644`. An den Ordner der Docker-Volumes kommt auf dem Host ohnehin nur `root`.

### Cache im Browser

- **Bilder** kommen mit `Cache-Control: private, no-cache` und einem `ETag` aus `file_id` und Größe. Nach jedem Laden der Seite fragt der Browser nach, bevor er ein Bild zeigt; das Backend prüft Sitzung und Leseregel und antwortet meist `304` ohne Inhalt. Innerhalb einer geöffneten Seite darf er ein schon geladenes Bild ohne neue Anfrage wieder zeigen (gemessen mit Chrome 159). Wird der Zugriff entzogen, ist das Bild dort also so lange zu sehen wie der Text des Rezepts, längstens bis zum Neuladen. Dazu `X-Content-Type-Options: nosniff`. Ein `404` trägt `no-store`; Chrome und Firefox verwerfen damit auch ihr gespeichertes Bild (ausprobiert).
- **Beim Abmelden und beim Löschen des Kontos** schickt das Backend `Clear-Site-Data: "cache"`. Das leert den HTTP-Cache, nicht IndexedDB und nicht die App-Shell des Service Workers (ausprobiert mit Chrome 159 und Firefox 162). `"storage"` darf nicht dabeistehen, es löschte beides.
- **Unterstützung** [3]: Safari ab 17, Firefox ab 138, Chrome nur teilweise und mit dem Hinweis, dass es sekundenlang hängen kann. Am Desktop waren es mit 400 Bildern höchstens 30 ms. Schritt 4 misst es auf Android: Das Abmelden bricht im Client nach 15 Sekunden ab, und dann blieben die Daten auf dem Gerät. Dauert es dort merklich, bekommt das Leeren eine eigene Anfrage, auf die das Abmelden nicht wartet.
- **Ohne Unterstützung** bleiben Bilder im Browser-Cache, bis er sie verdrängt. Die App zeigt sie nicht: Sie zeigt nur Bilder von Rezepten, die der angemeldete Nutzer lesen darf, und nach dem Laden der Seite fragt der Browser vor jedem Bild beim Backend nach. Lesen könnte sie nur, wer an die Dateien des Browsers kommt. Dasselbe gilt, wenn eine Sitzung nur abläuft.

### Auf dem Gerät

- **Nur eigene, noch nicht gesendete Änderungen am Bild** liegen in IndexedDB, in einem neuen Object Store, ein Eintrag pro Rezept: neues Bild (beide verkleinerten Dateien), neuer Ausschnitt oder Entfernen, dazu `baseSeq`. Ist die Änderung gesendet, verschwindet der Eintrag. N4 bleibt damit gewahrt: Ein fremdes Bild wird nie gespeichert. Beim Kopieren eines fremden Rezepts merkt sich der Entwurf nur, dass er dessen Bild will.
- **Senden:** erst das Rezept, dann das Bild. Scheitert das Bild, bleibt das Rezept gespeichert, und die Änderung wartet auf „Erneut versuchen“. Von allein wird nichts gesendet, wie bei Entwürfen. Die Outbox bleibt außen vor.
- **Verloren gehen darf es nicht still:** Die Nachfrage beim Abmelden zählt wartende Bilder mit. Abmelden, ein anderer Nutzer und das Löschen des Kontos leeren den Store wie alle anderen.

### Kopieren (Schritt 8)

`POST /recipes` bekommt ein freiwilliges `copyImage`. Nur dann dupliziert das Backend die Dateien und den Ausschnitt des Originals (`copiedFromId`), wenn der Nutzer es lesen darf, mit eigener Bild-ID und eigenem `file_id`. Ist das Bild weg, entsteht das Rezept ohne Bild. Das Feld statt eines Automatismus, weil der Nutzer das Bild im Entwurf entfernen kann und Phase B es für öffentliche Rezepte ablehnen können muss.

### Phase B nicht verbauen

Die Leseregel deckt öffentliche und ausgeblendete Rezepte schon ab, und jedes Bild läuft über sie; es gibt keine Adresse, die ohne Prüfung funktioniert. Eine Meldung kann die Bild-ID festhalten, auch wenn das Bild danach wechselt. Ein Betreiber kann ein Bild allein entfernen, indem er die Zeile leert. Rechte an kopierten Fotos entscheidet Phase B.

### Verworfene Alternativen

- **Bilder in PostgreSQL:** einfacher, aber jeder der 14 Dumps enthielte alle Bilder.
- **S3-Bucket für Nutzdaten:** neue Dependency, neue Zugangsdaten.
- **Metadaten im Backend entfernen statt ablehnen:** ginge auch ohne Dependency, und kein Foto scheiterte daran. Das Backend schriebe dann aber fremde Dateien um, und ein Fehler im Client fiele nie auf.
- **Vorschau im Backend rechnen:** Die Standardbibliothek verkleinert keine Bilder.
- **Bild als Feld in `RecipeContent`,** wie es ein Kommentar in `api/openapi.yaml` vorsah: Dann müsste das Bild vor dem Rezept hochgeladen sein. Beschlossen ist die andere Reihenfolge.
- **`serverSeq` auch bei Bildern erhöhen:** falsche Konflikte, siehe Punkt 6. Eine zweite Nummer nur für den Text löste das auch. Nach einem Rollback pflegte sie das alte Backend aber nicht, und danach könnte ein Gerät eine neuere Fassung still überschreiben.
- **Letzter Upload gewinnt:** Ein altes, wartendes Bild ersetzte ein neueres.
- **Zwei Uploads, einer je Datei:** Es gäbe halbe Bilder.
- **Dateien sofort beim Löschen entfernen:** bräuchte Code an jeder Stelle, und der Aufräum-Job wäre für Abstürze trotzdem nötig.
- **`no-store` statt Nachfragen:** Jede Kachel würde jedes Mal ganz geladen.

## Konsequenzen

- **Rollback auf die Version davor:** Das alte Backend kennt Tabelle und Volume nicht und läuft weiter; Bilder fehlen, bis die neue Version wieder da ist. Löscht es ein Rezept, geht die Zeile per `ON DELETE CASCADE` mit, die Dateien räumt später der Job weg. `docker compose up --remove-orphans` lässt Volumes stehen.
- **Rollback der App:** Der neue Object Store hebt die Version der Datenbank auf dem Gerät. Eine ältere App läuft danach nur online, wie heute schon beschrieben ([Offline](../sync/offline.md)).
- **Alter Client:** Er zeigt die Farbfläche. Speichert er ein Rezept, bleibt das Bild, weil `RecipeContent` es nicht enthält.
- **Sicherung:** Dump und Bilder entstehen nicht im selben Moment, nach einem Restore können Bilder fehlen. Die Zeile bleibt dann, gezeigt wird die Farbfläche. Einzelheiten im Nachtrag zu [ADR 0010](0010-offsite-backups-und-alerting.md).
- **Restore nur mit gestopptem Backend:** Startet es mit leerer Datenbank neben gefülltem Volume, löscht der Aufräum-Job alle Bilder.
- **Plattenplatz:** Ein Nutzer belegt im schlimmsten Fall 400 MiB (200 Rezepte zu 2 MiB), üblich ist unter 100 MB. Die Datenbank liegt auf derselben Platte und stünde mit still, wenn sie voll ist. Davor warnt `backup-offsite` in Production (Nachtrag #551 in [ADR 0010](0010-offsite-backups-und-alerting.md)).
- **Viele kleine Anfragen:** Eine Sammlung mit 200 Kacheln fragt für jedes sichtbare Bild nach. Die Kacheln laden Bilder deshalb erst, wenn sie in die Nähe kommen (`loading="lazy"`).
- **Vertrag:** Für die Dateien im Multipart-Body braucht `api/openapi.yaml` `x-go-type: "[]byte"`, sonst verlangt der erzeugte Code das Modul `github.com/oapi-codegen/runtime`.
- **Nach dem Hochladen** zeigt auch das eigene Gerät das Bild offline nicht mehr ([#552](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/552)).
- **Datenschutz:** Fotos sind neue personenbezogene Daten und gehören in die Datenschutzerklärung ([#97](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/97)). Kopien anderer behalten ihr Bild, auch wenn der Autor Rezept oder Konto löscht ([ADR 0012](0012-kontoloeschung.md)).

**Nachtrag (Umsetzung von Schritt 4):** Beim Bauen kam dazu, was oben noch nicht stand.

- **Speicher:** Ein übliches JPEG mit 1600 × 1600 px braucht dekodiert 4 bis 8 MB, ein progressives 19 bis 38 MB, im schlimmsten Fall (CMYK) 62 MB. Das Backend prüft deshalb immer nur ein Bild auf einmal, weitere warten. 30 Uploads gleichzeitig brauchten so höchstens 155 MB, mit üblichen Bildern 71 MB.
- **Durchgänge (Scans):** Ein progressives JPEG darf höchstens 32 haben, jedes andere höchstens 4. Ein Durchgang kostet nur wenige Bytes in der Datei, aber bei jedem geht das Backend das ganze Bild durch: progressiv rund 5 ms, sonst rund 50 ms, weil Go dann jedes Mal alle Pixel neu rechnet. Ohne Grenze beschäftigte eine Datei von 1 MiB das Backend minutenlang.
  - **Reicht das?** Progressive Dateien von libjpeg und ImageMagick haben 10 bis 18 Durchgänge. In den anderen steht nach dem JPEG-Standard jeder Farbkanal in genau einem, es gibt höchstens vier. Canvas in Chrome 159 und Firefox 162, Go, libjpeg, ImageMagick, ffmpeg und libvips schreiben einen einzigen (ausprobiert). Safari zeigt erst das iPhone.
  - **Schlimmster Fall:** Beide Dateien voll ausgereizt brauchen auf einem Entwickler-PC 0,25 bis 0,3 s, progressiv wie nicht progressiv; ein übliches Bild braucht 25 ms. Mit 32 Durchgängen für alle waren es 1,3 bis 1,6 s, und zehn solche Uploads eines Nutzers hielten alle anderen über 10 s auf.
- **Vorschaubild im JFIF-Abschnitt:** wird abgelehnt, es könnte das unbeschnittene Original zeigen.
- **`ETag`:** ein Hash aus `file_id` und Größe, weil `file_id` nie an Clients geht.
- **Aufräum-Job:** Er löscht auch dann nichts, wenn die Datenbank gar keinen Nutzer kennt. Ein Start mit leerer Datenbank neben gefülltem Volume (oben unter „Restore“) kostet also keine Bilder mehr. Die Reihenfolge der Anleitung gilt trotzdem. Löscht der letzte Nutzer sein Konto, bleiben seine Dateien deshalb liegen, bis es wieder einen Nutzer gibt, und der Job meldet stündlich einen Fehler.
- **Ersetzte Bilder** belegen bis zu zwei Stunden weiter Platz, zusätzlich zu den 400 MiB oben ([#557](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/557)).

**Nachtrag (Umsetzung von Schritt 6):**

- **Nur das Bild geändert** (Punkt 6): Der Client ersetzt dann auch den Text nicht. Sonst bekäme das Rezept beim Speichern doch eine neue `serverSeq`, und ein Entwurf auf einem anderen Gerät fragte wegen eines Bildes. Statt zu ersetzen, lädt er das Rezept. Er lässt das Ersetzen nur aus, wenn der Entwurf wörtlich dasselbe sagt wie seine Ausgangsfassung und das Gerät diese noch hat, im Zweifel ersetzt er.
- **Hier nur das Bild, anderswo der Text geändert:** Beides gilt, ohne Frage. Der Client übernimmt den neuen Text und sendet das Bild, den Ausschnitt oder das Entfernen. Vorher kam die Frage nach dem Text, und beide Antworten waren falsch: Die eine setzte den Text des anderen Geräts zurück, obwohl ihn hier niemand geändert hatte, die andere warf das Foto weg.
  - Zum Text gehört alles außer dem Bild, also auch Sichtbarkeit, Dauer und Einordnung. Sobald hier ein Wort davon anders ist, fragt die App wie bisher; ebenso im Zweifel, wenn das Gerät die Ausgangsfassung nicht mehr hat.
  - Wurde auch das Bild anderswo geändert, folgt danach die Frage zwischen den beiden Bildern (Punkt 8). Ein anderswo gelöschtes Rezept bleibt gelöscht.
- **Volles Gerät:** Kann das Gerät ein Foto nicht speichern, bleibt es im geöffneten Tab und lässt sich senden; nach dem Neuladen ist es weg. Die App weiß das (`onlyInThisTab`) und sagt es ab Schritt 7.

**Nachtrag (Sperre bei wenig Platz, [#557](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/557)):** Sind auf der Platte von `IMAGE_DIR` weniger als 5 GiB frei, lehnt das Backend neue Bilder mit `507 RECIPE_IMAGE_NO_SPACE` ab. So bleibt der Datenbank Platz, auch wenn viele Konten zugleich hochladen.

- **Alles andere geht weiter:** Bilder ansehen, Ausschnitt ändern, entfernen. Auch ein wiederholtes Hochladen, dessen Bild schon gespeichert ist, bleibt ein Erfolg. Das Foto wartet auf dem Gerät wie nach jedem `5xx`, „Erneut versuchen“ geht. Eine App, die den Code nicht kennt, macht dasselbe und sagt nur „Etwas ist schiefgelaufen.“
- **Einstellen:** `IMAGE_MIN_FREE_GIB`, ohne Angabe 5, in der Entwicklung 0 (aus).
- **Lässt sich der Platz nicht lesen,** nimmt das Backend Bilder an und meldet einen Fehler im Log. Die Sperre ist nur Vorsorge, und „kein Platz“ wäre geraten. Ist die Platte wirklich kaputt, scheitert gleich danach das Schreiben.
- **Verworfen:** ein zweites Limit pro Stunde oder Tag (hilft nicht gegen viele Konten zugleich) und den Aufräum-Job öfter laufen lassen (eine Datei muss eine Stunde alt sein, sonst träfe er laufende Uploads).

**Nachtrag (Umsetzung von Schritt 8):** Was `copyImage` enthält und wann es greift.

- **Inhalt:** die ID des neuen Bildes (vom Client, wie beim Hochladen, Punkt 5), die ID des Bildes, das der Nutzer am Original gesehen hat, und der Ausschnitt. Der Ausschnitt kommt vom Client, weil man ihn schon im Entwurf ändern kann; so braucht es keine zweite Anfrage.
- **Ersetzt zählt wie entfernt:** Hat das Original inzwischen ein anderes Bild, entsteht die Kopie ohne Bild. Sonst bekäme der Nutzer eins, das er nie gesehen hat, mit dem Ausschnitt des alten.
- **Ablauf:** Das Backend kopiert die Dateien vor der Transaktion und legt die Zeile zusammen mit dem Rezept an. Dieselbe Anweisung prüft noch einmal, ob der Nutzer das Original lesen darf und ob es noch dieses Bild hat. Sie sperrt keine fremde Zeile. Dateien ohne Zeile findet der Aufräum-Job.
- **Das Rezept geht vor:** Fehlt eine Datei, ist die Platte fast voll oder scheitert das Kopieren, entsteht es ohne Bild. Die Antwort hat dann `image` `null` und `imageSeq` 0, daran erkennt es die App und sagt es. Den Grund nennt die Antwort nicht.
- **Limit:** Ein Anlegen mit `copyImage` zählt wie ein Upload (zusammen 10 pro Minute). Darüber hinaus antwortet das Backend mit `429` und legt nichts an, denn das Bild käme sonst nie mehr mit, nur weil jemand schnell war. Der Entwurf bleibt auf dem Gerät.
- **Wiederholen** kopiert nichts noch einmal: Das Rezept ist schon da, die Antwort ist sein jetziger Stand.
- **Bis zum Speichern** lädt der Editor das Bild vom Original. Ist es dort weg, zeigt er nach dem nächsten Laden die Farbfläche.

## Auf einem echten iPhone zu prüfen

- **HEIC:** Safari wandelt Fotos nur um, wenn `accept` die Formate einschränkt [4]. Geplant ist `accept="image/jpeg,image/png,image/webp"`. Kann ein Browser eine Datei nicht lesen, sagt das der Editor.
- **Hochformat:** `<img>` und Canvas beachten die Drehung aus dem EXIF. `createImageBitmap` tat das in Safari bei Dateien nicht [5], deshalb der Weg über `<img>`.
- **48 Megapixel:** Der Canvas ist nur 1600 px groß und damit weit unter der Grenze von iOS (67 Megapixel, vor 2024 knapp 17 [6]). Ob der Speicher zum Dekodieren des Originals reicht, zeigt erst das Gerät.
- **Metadaten:** ob nach dem Entfernen wirklich nichts übrig ist, was das Backend ablehnt.
- **Cache:** ob Safari nach dem Abmelden wieder ganz lädt.

Quellen (Dezember 2026): [1] [openGym #1322](https://github.com/DuarteSantos8/openGym/pull/1322) und [2] [inspect-flow #862](https://github.com/speko-tw/inspect-flow/issues/862), Berichte anderer Projekte, bei Apple nicht dokumentiert; [3] [MDN, Clear-Site-Data](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Clear-Site-Data) mit den Browser-Daten 8.1.14; [4] [WebKit 267277](https://bugs.webkit.org/show_bug.cgi?id=267277); [5] [WebKit 242137](https://bugs.webkit.org/show_bug.cgi?id=242137); [6] [WebKit 271002](https://bugs.webkit.org/show_bug.cgi?id=271002).
