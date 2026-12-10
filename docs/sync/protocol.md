# Sync: WebSocket-Protokoll

Teil der Sync-Dokumentation. Grundprinzipien, Konfliktauflösung (LWW pro Feld) und die Abläufe stehen in [Live-Sync](../sync.md).

Alle Nachrichten sind JSON mit einheitlichem Umschlag: `{ "type": "...", "payload": { ... } }`. Es gibt kein `id`-Feld; `ping`, `pong` und `ready` haben keine `payload`. Die Formen stehen in `api/openapi.yaml` (`ClientMessage` und `ServerMessage`, jeweils mit `type` als Unterscheidungsmerkmal).

| Richtung | Typ | Inhalt | Ab |
| --- | --- | --- | --- |
| Client → Server | `ping` | Verbindung am Leben halten (alle 25 Sekunden) | Phase 5 |
| Server → Client | `ready` | Verbindung steht, alle Gruppen des Nutzers sind eingetragen; der Client lädt per REST neu | Phase 5 |
| Server → Client | `pong` | Antwort auf `ping` | Phase 5 |
| Server → Client | `itemChanged` | Artikel angelegt oder geändert: `groupId`, `actorId`, ganzer Artikel mit `serverSeq` | Phase 5 |
| Server → Client | `itemDeleted` | Artikel gelöscht: `groupId`, `listId`, `itemId`, `serverSeq`, `actorId` | Phase 5 |
| Server → Client | `itemsDeleted` | Mehrere Artikel gelöscht („Abgehakte entfernen“): `groupId`, `listId`, `actorId`, je Artikel `itemId` und `serverSeq` | Phase 5 |
| Server → Client | `listChanged` | Liste angelegt, umbenannt, archiviert oder wieder aktiviert: `actorId`, ganze Liste mit `serverSeq` | Phase 5 |
| Server → Client | `listDeleted` | Liste gelöscht: `groupId`, `listId`, `actorId` | Phase 5 |
| Server → Client | `groupChanged` | Name, Mitglieder oder Rollen geändert; Hinweis, `GET /groups` neu zu laden | Phase 5 |
| Server → Client | `groupRemoved` | Gruppe gelöscht oder Nutzer entfernt (`reason`: `deleted`, `removed`) | Phase 5 |
| Server → Client | `activityCreated` | Neuer Aktivitätseintrag im Haushalt: `entry` (`ActivityEntry` wie `GET /groups/{groupId}/activity`), ohne `serverSeq` | Phase 7 |
| Server → Client | `error` | Fehlercode (`ErrorCode`) | Phase 5 |

Auch mit Phase 6 kommen keine neuen Nachrichten dazu: Der Client schreibt per REST (siehe [ADR 0006](../adr/0006-offline-phase-6.md)).

## Ping und Pong

Browser können keine WebSocket-Protokoll-Pings senden. Der Client schickt deshalb alle 25 Sekunden eine `ping`-Nachricht, der Server antwortet mit `pong` und trennt eine Verbindung nach 60 Sekunden Stille. Das hält auch Traefik offen.

## Reihenfolge und Zustellung

- Der Server sendet nach dem Commit, aber ohne globale Ordnung. Zwei Ereignisse zum selben Artikel können vertauscht ankommen; der Client wendet ein Ereignis nur an, wenn dessen `serverSeq` größer ist als die gespeicherte.
- Auch die Verbindungen des Absenders bekommen das Ereignis (Broadcast an den ganzen Raum). Die REST-Antwort trägt dieselbe `serverSeq`; der Tab, der die Änderung gemacht hat, verwirft das Ereignis, weil dessen `serverSeq` nicht größer ist als die gespeicherte.
- Zwei gleichzeitige Löschvorgänge können beide einen lebenden Artikel sehen und `itemDeleted` zweimal mit derselben `serverSeq` senden. Der zweite wird aus demselben Grund verworfen.
- Die Zustellung ist Best Effort. Wer ein Ereignis verpasst (Verbindung weg, zu langsam), holt es mit dem Neuladen nach dem nächsten `ready` nach.
- **Aktivität (`activityCreated`):** Der Server sendet `activityCreated` nach dem Commit direkt hinter dem zugehörigen Artikel-Ereignis (`itemChanged`, `itemDeleted` oder `itemsDeleted`). Bei kombinierten Änderungen (`PATCH`) folgen die Einträge in fester Reihenfolge: `changed` → `checked`/`unchecked` → `moved`. Einträge tragen kein `serverSeq` (sie sind unveränderlich) und werden auch von den Verbindungen des Akteurs direkt übernommen, weil die REST-Antworten der Artikel-Endpunkte keinen `ActivityEntry` enthalten. Bei parallelen Transaktionen gibt es keine globale Sendereihenfolge; der Client dedupliziert anhand von `entry.id` und sortiert nach `(createdAt DESC, id DESC)`. Nach einem Wiederverbinden (`ready`) lädt der Client die neueste Seite per `GET /groups/{groupId}/activity` neu, statt verpasste Ereignisse nachzuspielen.
- Mitgliedschaften bestimmen, wer Ereignisse bekommt: Wer in eine Gruppe aufgenommen wird, wechselt mit seinen Verbindungen in deren Raum; wer sie verlässt, bekommt `groupRemoved` und verlässt den Raum.
- Die Reihenfolge beim Hub ist je Fall festgelegt, und die Raumwechsel laufen immer, auch wenn eine Nachricht nicht kodiert werden kann:
  - **Aufnehmen** (Gruppe anlegen, Einladung annehmen): erst `JoinGroup`, dann `groupChanged` an den Raum. Die neuen Verbindungen bekommen den Hinweis also selbst und laden die Gruppen neu.
  - **Entfernen:** erst `LeaveGroup`, dann `groupRemoved` (`removed`) an alle Verbindungen des Entfernten (`SendToUser`, auch an solche, die noch laden), dann `groupChanged` an die übrigen Mitglieder. Der Entfernte bekommt `groupChanged` nicht; die `actorId` von `groupChanged` ist der Entfernende (beim Austreten der Austretende selbst).
  - **Löschen:** erst `groupRemoved` (`deleted`) an den Raum, dann `RemoveGroup`. Andersherum würde niemand benachrichtigt.
- Der Client verwirft Ereignisse zu Gruppen oder Listen, die er nicht kennt (nach `groupRemoved` oder `listDeleted`, oder bevor er sie geladen hat), statt sie anzulegen. `groupRemoved` kann auch vor `ready` eintreffen, weil es auch Verbindungen erreicht, die noch laden; der Client behandelt es wie sonst.
- Zwei Rennen nehmen wir bewusst hin, weil die Datenbank stimmt und das nächste `ready` es korrigiert: Wird eine Einladung fast gleichzeitig mit dem Löschen der Gruppe angenommen, kann die Verbindung in einen Raum geraten, den es nicht mehr gibt, und bleibt dort bis zum Trennen ohne Ereignisse. Wird jemand entfernt und im selben Moment wieder aufgenommen, kann `LeaveGroup` nach `JoinGroup` laufen, und er fehlt im Raum, bis er sich neu verbindet.

## Schließcodes

Der Server schließt, wenn er einen Grund hat, mit einem Close-Frame. Das Frontend verbindet sich in allen Fällen neu (mit Backoff) und lädt nach `ready` per REST nach; der Code sagt nur, warum.

| Code | Grund (Text im Frame) | Anlass |
| --- | --- | --- |
| 1001 | `server shutting down` | Server wird heruntergefahren (`Hub.Close`) |
| 1001 | `connection lifetime reached` | Verbindung ist eine Stunde alt |
| 1003 | `text messages only` | Binärnachricht |
| 1008 | `invalid message` | Kein JSON, kein Umschlag `{type, payload}` oder `type` leer |
| 1009 | (von der Bibliothek) | Nachricht größer als 4 KiB |
| 1011 | `internal error` | Gruppen konnten nicht geladen werden oder ein Handler ist gescheitert |
| 1013 | `too slow` | Sendepuffer voll, siehe Hub |
| 1006 (kein Frame) | | 60 Sekunden Stille, Schreib-Timeout oder Netzabbruch: Der Browser meldet 1006, weil kein Close-Frame ankommt |
