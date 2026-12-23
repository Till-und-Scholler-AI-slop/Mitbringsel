# Live-Sync, Offline und Konfliktauflösung

Artikel werden lokal sofort geändert, in der Outbox gespeichert und per REST synchronisiert; der WebSocket verteilt Änderungen aller Gruppenmitglieder live.

## Wo steht was

Diese Datei beschreibt die Grundlagen: Prinzipien, Konfliktauflösung und die Abläufe. Die Details stehen in eigenen Dateien; lies nur die, die deine Aufgabe betrifft.

| Datei | Inhalt |
| --- | --- |
| [WebSocket-Protokoll](sync/protocol.md) | Nachrichten, Ping und Pong, Reihenfolge und Zustellung, Schließcodes |
| [Server-Seite](sync/server.md) | Hub, wann die Services Ereignisse senden, Authentifizierung, Limits und Fristen der Verbindung |
| [Client: Verbindung](sync/client-connection.md) | WebSocket im Frontend: Status, Backoff, Fristen, Session-Prüfung, Handler-Registry, Grenze ab dem 11. Tab |
| [Client: Artikel-Store](sync/client-items.md) | Reihenfolge, Tombstones, ausstehende Änderungen, Laden, Entfernen, Bearbeiten |
| [Client: Listen und Gruppen](sync/client-lists-groups.md) | Listen- und Gruppen-Store, Vorladen nach `ready` |
| [Client: Rezepte](sync/client-recipes.md) | Eigene Rezepte und Entwürfe, Speichern mit `baseSeq`, Abgleich |
| [Offline](sync/offline.md) | Speicher auf dem Gerät (IndexedDB), Outbox, PWA und Service Worker |
| [Oberfläche](sync/ui.md) | Sync-Wolke, Offline-Hinweise, „Gerade geändert“ |

## Überblick

Entscheidungen und Alternativen: [ADR 0005](adr/0005-live-sync-phase-5.md) und [ADR 0006](adr/0006-offline-phase-6.md).

Jede Änderung an einem Artikel wird zuerst lokal angewendet, in einer Warteschlange (Outbox) in IndexedDB gespeichert und dann als REST-Aufruf an den Server geschickt. Der Server entscheidet per Last Write Wins und verteilt das Ergebnis per WebSocket an alle verbundenen Gruppenmitglieder. Der WebSocket bleibt eine Einbahnstraße vom Server zu den Clients.

```
Client A (Vue)                 Go-Server                         Client B (Vue)
┌───────────────────┐          ┌────────────────────┐            ┌───────────────────┐
│ Store + IndexedDB │          │ item.Service (LWW) │            │ Store + IndexedDB │
│        │          │──REST───▶│         │          │            │        ▲          │
│ Outbox            │◀─Antwort─│ WebSocket-Hub      │──Ereignis─▶│ WebSocket         │
└───────────────────┘          └─────────┬──────────┘            └───────────────────┘
                                         │ LWW + serverSeq
                                         ▼
                                    PostgreSQL
```

Die Antwort auf den REST-Aufruf trägt den gespeicherten Artikel; die Änderung verlässt die Outbox. Alle Verbindungen der Gruppe erhalten das Ereignis (`itemChanged`). Offline bleiben Änderungen in der Outbox, bis die Verbindung zurück ist.

- **REST schreibt, der WebSocket verteilt.** Alle Änderungen laufen über REST. Bei Artikeln wendet der Server LWW gegen die mitgeschickte HLC an (oder stempelt sie selbst, falls sie fehlt), vergibt `serverSeq` und sendet das Ergebnis nach dem Commit als Ereignis an die Mitglieder der Gruppe.
- **Kein `subscribe`:** Beim Verbinden trägt der Server die Verbindung in alle Gruppen des Nutzers ein und sendet `ready`. Nach jedem `ready` lädt der Client per REST neu: Gruppen, Listen und Artikel aller Haushalte (siehe [Vorladen](sync/client-lists-groups.md)). So gleicht sich eine Verbindung nach einer Unterbrechung ohne `sync` wieder an.
- **Best Effort:** Ein langsamer oder getrennter Client verpasst Ereignisse. Die Datenbank ist die Wahrheit, REST holt alles nach.
- **Reihenfolge über `serverSeq`:** Ereignisse können vertauscht ankommen. Der Client wendet Artikel- und Listen-Ereignisse nur an, wenn die `serverSeq` größer ist als die gespeicherte.
- **Ereignisse tragen den Stand:** `itemChanged` und `listChanged` enthalten das ganze Objekt. `groupChanged` ist nur ein Hinweis, `GET /groups` neu zu laden, weil `Group` die Rolle des jeweiligen Nutzers enthält. Es kommt, wenn sich Name, Mitglieder oder Rollen eines Haushalts ändern, und in jedem Haushalt eines Nutzers, der seinen Anzeigenamen setzt oder zurücksetzt (`actorId` ist dann dieser Nutzer, [ADR 0015](adr/0015-eigener-anzeigename.md)). Mit der eigenen `actorId` lädt das Frontend zusätzlich `/me` neu, damit die anderen Geräte des Nutzers den neuen Namen zeigen. Kommen mehrere solche Ereignisse kurz hintereinander (eins pro Haushalt), bündelt das Frontend die Anfragen: Läuft schon eine, folgt ihr höchstens eine weitere (`coalesce` in `stores/storeHelpers.ts`). Jedes Ereignis nennt die `actorId`, damit die UI „gerade geändert“ von anderen erkennt.
- **Löschen:** Listen werden hart gelöscht (`listDeleted`), Artikel als Tombstone (`itemDeleted`, bei „Abgehakte entfernen“ gesammelt als `itemsDeleted`).
- **Typen:** Alle Nachrichten stehen als Schemas in `api/openapi.yaml` (`ClientMessage`, `ServerMessage`); Go- und TypeScript-Typen werden daraus erzeugt.

## Grundprinzipien

- **Offline-first für Artikel:** Die UI liest immer aus dem lokalen Zustand (Pinia, gespiegelt in IndexedDB). Das Netzwerk ist nur der Transport.
- **IDs vom Client:** Neue Artikel bekommen eine UUIDv7 auf dem Client. So kann man offline Artikel anlegen und später ohne ID-Konflikte synchronisieren.
- **Optimistische Updates:** Die Änderung ist sofort in der UI sichtbar. Lehnt der Server sie ab, wird sie zurückgerollt und der Nutzer bekommt einen Hinweis.
- **Wiederholen ist harmlos:** Geht eine Antwort verloren, sendet die Outbox dieselbe Änderung noch einmal. Ein zweites Anlegen mit derselben ID in derselben Liste gibt den gespeicherten Artikel zurück (ebenso, wenn der Artikel inzwischen in eine andere Liste desselben Haushalts verschoben wurde und nicht gelöscht ist), eine Änderung mit derselben HLC gewinnt nicht gegen die gespeicherte, ein zweites Löschen trifft nur den Tombstone. Kommt ein ganzer Stapel („Auf die Liste“, `addItemsBatch`) noch einmal, erkennt ihn der Server an seinen neuen IDs oder an seiner Uhr und ändert nichts; dafür braucht jeder Stapel eine eigene Uhr und beim erneuten Senden dieselbe ([ADR 0017](adr/0017-auf-die-liste.md)). Eine eigene `opId` braucht es deshalb nicht.

## Konfliktauflösung: Last Write Wins pro Feld

Status: entschieden (siehe [ADR 0004](adr/0004-lww-pro-feld.md)).

- **Regel:** LWW pro Feld statt pro Artikel. Hakt Person A einen Artikel ab, während Person B die Menge ändert, bleiben beide Änderungen erhalten. Nur wenn beide dasselbe Feld ändern, gewinnt die spätere Änderung.
- **Zeitstempel:** Jede Änderung trägt einen Zeitstempel einer Hybrid Logical Clock (HLC). Er kommt vom Client (Feld `clock` bei `createItem` und `updateItem`); fehlt er, stempelt der Server selbst. Nur bei `addItemsBatch` ist er Pflicht, ein Zeitstempel gilt dort für den ganzen Stapel. Der Client übernimmt die Uhren jedes Artikels, den er empfängt, damit seine nächste Änderung neuer ist als alles, was er gesehen hat. Die HLC kombiniert Uhrzeit und Zähler und bleibt auch bei leicht abweichenden Geräteuhren konsistent. Für Zeitstempel, die mehr als 5 Minuten in der Zukunft liegen, gilt eine eigene Regel (siehe unten).
- **HLC-Format:** Eine HLC stempelt die Änderung eines einzelnen Feldes, sie identifiziert nicht den Artikel. Sie ist ein Text fester Breite, `<Zeit>-<Zähler>-<Knoten>`, z.B. `0000019a2b3c4d5e-0001-3f2a9c`: Millisekunden seit 1970 (16 Hex-Ziffern, klein), Zähler (4 Hex-Ziffern, klein) und Knoten-ID (1 bis 64 Zeichen aus `A-Z a-z 0-9 _ -`). Im Frontend würfelt jeder Tab beim Laden eine eigene, zufällige Knoten-ID; der Server nutzt `srv-…` für Änderungen ohne Uhr. Wegen der festen Breite ist der Textvergleich (`<`, `>`) schon der HLC-Vergleich, in Go wie in TypeScript. Umsetzung: `backend/internal/item/hlc.go` und `frontend/src/services/sync/hlc.ts`, mit gemeinsamen Testfällen in `api/testdata/hlc.json`.
- **Felder mit Uhr:** `name`, `quantity`, `unit`, `note`, `checked`, `listId` und `sortKey`. Verschieben ist eine Änderung von `listId` und nur innerhalb des Haushalts möglich; Artikel von vor dem Verschieben haben noch keine Uhr dafür, ihr erstes Verschieben gewinnt. Umsortieren ist eine Änderung von `sortKey`; auch hier gewinnt das erste Umsortieren eines Artikels von vor dem Sortieren. `checked_by` und `checked_at` gehören zur Uhr von `checked`. `updated_by` und `updated_at` haben keine eigene Uhr; der Server setzt sie auf Akteur und Serverzeit, sobald mindestens ein Feld einer Änderung gewinnt (auch `checked`), und beim Anlegen auf `created_by` und `created_at`. Die Uhren stehen in `items.field_clocks`, `Merge` (`backend/internal/item/merge.go`) entscheidet, welche Felder einer Änderung gewinnen.
- **Gleiche Änderung zweimal:** Eine gleiche HLC gewinnt nicht gegen die gespeicherte; eine erneut gesendete Änderung ändert also nichts. Ausnahme: Uhren, die zu weit vorgehen (nächster Punkt).
- **Uhren, die mehr als 5 Minuten vorgehen (Server, [#564](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/564)):** Der Server **vergleicht die Uhr, wie sie gesendet wurde, und speichert eine begrenzte.** Begrenzt heißt: die Serverzeit mit Zähler und Knoten des Geräts. Ist sie nicht größer als die gespeicherte Uhr, bekommt die Änderung die gespeicherte Zeit mit Zähler + 1 (bei vollem Zähler die nächste Millisekunde), aber nie mehr als gesendet.
  - **Was das zusichert:** Die Uhr eines Feldes wächst immer. Eine Uhr weit in der Zukunft wird nie gespeichert. Wer einen Stand gesehen hat und ihn dann ändert, gewinnt, auch gegen die eigene frühere Änderung. Dafür muss die gespeicherte Uhr höchstens so groß sein wie die gesendete.
  - **Was es kostet:** Kennt ein so weit vorgehendes Gerät eine fremde Änderung nicht, gewinnt trotzdem die zuletzt eingetroffene. Kommt seine Änderung nach einer verlorenen Antwort noch einmal an, kann sie eine Änderung dazwischen überschreiben; ein Rezept-Stapel nicht, den erkennt der Server.
  - **Eine Regel für alles:** `Accept` (`backend/internal/item/merge.go`), für Artikel über `Merge`, für Kategorien direkt. Auch ein neuer Schreibweg nimmt `Accept` und übergibt die gesendete Uhr, nicht eine schon begrenzte.
- **Reihenfolge der Artikel ([ADR 0014](adr/0014-sortieren-fractional-indexing.md)):** Eine Liste ist nach `(sortKey, id)` geordnet, beides byteweise verglichen. `sortKey` ist ein Schlüssel aus Fractional Indexing (Base62, höchstens 128 Zeichen, Ganzzahlteil höchstens 5 Zeichen): Zwischen zwei Schlüsseln passt immer ein weiterer, ein Verschieben ändert nur den Schlüssel des verschobenen Artikels. Abhaken ändert ihn nicht. Schickt ein Client beim Anlegen keinen Schlüssel, hängt der Server den Artikel ans Ende (hinter den größten Schlüssel der Liste, abgehakte mitgezählt, Tombstones nicht); ebenso bei einem Verschieben in eine andere Liste ohne `sortKey`, aber nur, wenn das Verschieben gewinnt und kein neueres Umsortieren gespeichert ist. Ist am Ende kein Platz mehr, antwortet der Server `409 LIST_ORDER_FULL`. Den `sortKey` eines Verschiebens in eine andere Liste, das den Merge verliert, verwirft der Server. Umsortieren schreibt keinen Aktivitätseintrag. Umsetzung: `backend/internal/fracindex` und `frontend/src/services/sortKey.ts`, mit gemeinsamen Testfällen in `api/testdata/sortkey.json`; wie der Client sortiert, steht in [Client: Artikel-Store](sync/client-items.md).
- **Archivierte Listen:** Artikel in einer archivierten Liste bleiben änderbar, damit Offline-Änderungen aus der Zeit vor dem Archivieren nicht verloren gehen; sie lassen sich auch aus ihr herausverschieben. Das Verschieben in eine archivierte Liste ist `409 LIST_ARCHIVED`.
- **Löschen gewinnt:** Gelöschte Artikel werden als Tombstone (`deleted_at`) markiert und nicht wiederbelebt, auch wenn später eine Offline-Bearbeitung eintrifft. Tombstones werden nach 30 Tagen endgültig entfernt.
- **Gleichstand:** Bei identischem Zeitstempel entscheidet der lexikografische Vergleich der Client-IDs, damit alle Geräte zum selben Ergebnis kommen.
- **Nachgehende Geräteuhren ([#516](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/516)):** Der Client übernimmt jede Uhr, die er sieht, auch wenn sie seiner Geräteuhr weit voraus ist; dann geht meist das Gerät nach. So gewinnt, wer einen Stand gesehen hat und ihn danach ändert, egal wie weit sein Gerät nachgeht. Vor Uhren weit in der Zukunft schützt allein die Grenze des Servers. **Jeder neue Schreibweg auf dem Server muss die gesendete Uhr deshalb durch diese Grenze schicken, bevor er sie speichert** (`backend/internal/item/merge.go`). Was bleibt, steht als bekannte Grenze in [ADR 0006](adr/0006-offline-phase-6.md) (Nachtrag #516).

## Synchronisationsablauf

1. Nutzer ändert einen Artikel. Der Client stempelt die Änderung mit seiner HLC, zeigt sie sofort an, speichert sie in IndexedDB und legt sie in die Outbox.
2. Die Outbox sendet ihre Änderungen der Reihe nach als REST-Aufrufe, immer eine zur Zeit. Nur ein Tab sendet (`navigator.locks`).
3. Der Server prüft Session und Gruppenmitgliedschaft, wendet LWW in einer Transaktion an und vergibt eine neue `serverSeq`.
4. Die Antwort trägt den gespeicherten Artikel. Der Client übernimmt ihn, die Änderung verlässt die Outbox. Alle Verbindungen der Gruppe bekommen das Ereignis (`itemChanged`); die anderen Clients übernehmen es, wenn dessen `serverSeq` größer ist als die gespeicherte.
5. Netzfehler, 5xx, 408, 429 und ein 4xx ohne Fehlercode der API (die Antwort kommt dann nicht vom Backend) wiederholt die Outbox mit Backoff. Bei 401 hält sie an und behält alles. Jedes andere 4xx (etwa 400, 403, 404, 409) verwirft die Änderung (einzige Ausnahme: ein Rezept-Stapel, dessen Route der Server nicht kennt, siehe [Offline](sync/offline.md)), der Artikel zeigt wieder den Stand des Servers, und ein Toast nennt den Grund.

## Wiederverbinden nach Offline-Phase

1. Der Client baut den WebSocket neu auf (exponentielles Backoff, maximal 30 Sekunden).
2. Nach `ready` stößt der Client die Outbox an (sie sendet auch ohne Socket per Retry-Backoff) und lädt Gruppen, Listen und Artikel vollständig neu, die Artikel mit einer Anfrage pro Haushalt (`GET /groups/{groupId}/items`). Die Antwort nennt außerdem in `listIds` die aktiven Listen, die sie vollständig abdeckt, auch leere; so unterscheidet der Client „leer“ von „nicht abgedeckt“. Ein verschobener Artikel steht nur unter seiner neuen Liste. Senden und Laden dürfen gleichzeitig laufen: Felder mit ausstehenden Änderungen liegen über dem geladenen Stand, bis die Antwort des Servers kommt. Ein geladener Aktivitäts-Feed lädt nach `ready` ebenfalls die neueste Seite per `GET /groups/{groupId}/activity` neu, statt verpasste `activityCreated`-Ereignisse nachzuspielen.

Einen Abgleich ab einer `serverSeq` (Delta) gibt es bewusst nicht: `serverSeq` folgt nicht der Reihenfolge der Commits, ein Delta könnte Änderungen dauerhaft übersehen (siehe [ADR 0006](adr/0006-offline-phase-6.md)).

## Abgrenzung erstes Release

Artikel sind voll offline-fähig. Gruppen, Einladungen und Listen werden zunächst online über REST verwaltet. Ihre Änderungen werden aber per WebSocket als Ereignis an alle Mitglieder verteilt (`listChanged`, `groupChanged` …), damit neue Listen sofort bei allen erscheinen.