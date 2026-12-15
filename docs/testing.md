# Tests und Seed-Daten

Getestet wird, was kaputtgehen darf, ohne dass man es sofort merkt: Sync- und Konfliktlogik, Berechtigungen und die Outbox. Ziel ist Aussagekraft, keine Abdeckungsquote.

## Was getestet wird

| Bereich | Testart | Beispiele |
| --- | --- | --- |
| LWW-Merge (Go) und HLC (Go und TypeScript) | Unit, tabellengetrieben | Gleichzeitige Änderungen an verschiedenen und gleichen Feldern, Gleichstand, Löschen gewinnt, Uhr in der Zukunft; gültige und ungültige HLCs und ihre Reihenfolge stehen in `api/testdata/hlc.json`, beide Testsuiten lesen sie |
| Sortierschlüssel (Fractional Indexing, Go und TypeScript) | Unit, tabellengetrieben, Property-Test | Gültige und ungültige Schlüssel, `KeyBetween` mit den Fällen von rocicorp, Fehler, Wachstum beim Anhängen; die Fälle stehen in `api/testdata/sortkey.json`, beide Testsuiten lesen sie (`fracindex_test.go`, `sortKey.spec.ts`, [ADR 0014](adr/0014-sortieren-fractional-indexing.md)). 1000 zufällige Einfügungen mit festem Seed bleiben geordnet; der Backfill der Migration ergibt genau die Kette von `KeyBetween` |
| Gemeinsame Reihenfolge (Frontend) | Unit mit Vitest | `compareOrder` (ID bei Gleichstand, Platzhalter am Ende), `endKey` mit abgehakten Artikeln, `keysForMove` (hoch, runter, Anfang, Ende, gleiche Position, Gleichstands-Reparatur, Überlauf); im Artikel-Store `reorder`, Neu-Einsortieren bei Ereignissen, End-Schlüssel bei Create und Move, Ablehnung meldet `reorder`; alte gespeicherte Artikel ohne `sortKey` in `localData`; Griff und Tastatur: `sortDrag.keyboardTarget` (Mitte, Ränder, ein Artikel), `useSortKeyboard` (Pfeiltasten am Griff, Ansage, Rand, Fokus zurück), `ItemRow` (Griff nur bei offenen sortierbaren Zeilen) und `ListItems` (Pfeiltaste ändert Reihenfolge und Outbox, Live-Region); Ziehen: `sortDrag` (Begrenzung, Zielplatz bei unterschiedlichen Zeilenhöhen, Ausweichen, Lücke, Mitscroll-Tempo, außerhalb, Zielplatz nach Änderungen anderer Geräte), `useSortDrag` (langes Drücken nur mit dem Finger, Griff sofort, Scroll-Sperre nur angehoben, Ablegen, geschluckter Klick, Abbruch per Escape, `pointercancel` und außerhalb, eingefrorene Reihenfolge, reduzierte Bewegung, Mitscrollen), `ItemRow` (angehoben, Hinweis) und `ListItems` (Ziehen am Griff ändert Reihenfolge und Outbox) |
| Services | Unit mit Fake-Repositories | Nicht-Mitglied darf nicht lesen oder schreiben, Rechte von Owner, Admin und Member, abgelaufene Einladung |
| Repositories und Migrationen | Integration gegen echtes Postgres (`testcontainers-go`) | Queries, Constraints, `server_seq`, wiederholte Änderungen ändern nichts |
| WebSocket-Hub | Unit und Integration | Unit (`realtime`): Räume, langsamer Client, Limit, Rennen beim Verbinden; Integration mit zwei Clients ab Schritt 3. Phase 5: zwei Clients, Änderung von A kommt bei B an; Entfernen aus der Gruppe; langsamer Client. Phase 6: Wiederverbinden mit Outbox und Neuladen |
| HTTP-Handler | `httptest` | Statuscodes, Fehlerformat, Validierung |
| Eigener Anzeigename (Go) | Unit, `testcontainers-go` und `httptest` | `normalizeDisplayName` tabellengetrieben (Trimmen, Whitespace, 40/41 Zeichen, Emoji zählt einfach, ZWSP/BOM/Bidi/Steuerzeichen und Füllzeichen wie U+3164 abgelehnt, ZWJ-Emoji, Variation Selectors und ZWNJ erlaubt, NEL wird Leerzeichen, nur kombinierende Zeichen oder Braille-Leerzeichen abgelehnt); Service ruft den Publisher nur nach Erfolg; Repository: Backfill der Migration 00013, Login mit und ohne Namen behält den eigenen Namen und pflegt `google_name`, Zurücksetzen, NFC aus der Datenbank, Nutzer ohne `google_name`; Handler: `200` mit `displayNameSet`, `DISPLAY_NAME_INVALID`, `INVALID_REQUEST`, `401`, CSRF; `groupChanged` pro Haushalt mit dem Nutzer als `actorId` ([ADR 0015](adr/0015-eigener-anzeigename.md)) |
| Outbox und Sync-Service (Frontend) | Unit mit Vitest, IndexedDB-Fake | Reihenfolge, erneutes Senden, Rollback bei Ablehnung, nur ein sendender Tab |
| Artikel-Store mit Outbox | Vitest mit `fakeOutbox.ts`, 12 Integrationstests mit echter Outbox | sofort sichtbar, Antwort ersetzt, Ablehnung rollt zurück und meldet, Tabs, Neuladen, HLC, Abgehakte und Einzelartikel entfernen mit Hold/Tab-zu/Rückgängig, Wiederverbinden (`ready`, Retry-Delay, 401-Pause, paralleles Vorladen), `pendingCount` und `isPending` |
| Aktivitäts-Store | Vitest mit Fake-Service und Fake-Ereignissen | Duplikate, Sortierung (auch bei gleichem Zeitstempel), Neuladen nach `ready` (Überschneidung und Lücke), Nachladen, Aufräumen |
| Lokale Daten (Frontend) | Unit mit Vitest, `fake-indexeddb` | Lesen und Schreiben, Daten eines anderen Nutzers werden gelöscht und nie gelesen, ohne IndexedDB läuft die App weiter |
| Stores und Basis-Komponenten | Vitest + Vue Test Utils | Props, Events, Zustände von `BaseButton`, `BaseInput`, `BaseSyncIndicator` (alle 4 Sync-Zustände und aria-Labels), `ItemRow` (Uhr-Symbol bei ausstehenden Artikeln) |
| Kern-Szenarien | E2E mit Playwright | Zwei Browser-Kontexte bearbeiten dieselbe Liste; ein Kontext geht offline, ändert und kommt zurück |

## Regeln

- Tests prüfen Verhalten, nicht Implementierungsdetails.
- Komponenten-, View- und Composable-Tests nutzen `createFakeStores` aus `frontend/src/test/stores.ts`, statt `vi.mock('@/stores/...')` zu wiederholen.
- Neue Sync- oder Berechtigungslogik kommt nie ohne Test. Bei einem Bugfix schreibt der Agent zuerst einen Test, der den Fehler zeigt.
- Go-Tests sind tabellengetrieben, wo es passt, und laufen mit `-race`.

## Seed-Daten

Dummy-Daten lohnen sich hier besonders, weil man Live-Sync nur mit mehreren Nutzern und vollen Listen realistisch ausprobieren kann.

- Ein Seed-Befehl (`make seed`) befüllt die lokale Datenbank reproduzierbar: 3 Nutzer, 2 Gruppen (eine WG mit 2 Mitgliedern, eine mit 3), 4 aktive Listen mit 40 Artikeln und eine archivierte Liste mit 4 Artikeln. Die Artikel haben gemischte Mengen, Einheiten, Notizen und abgehakte Einträge. Der Code liegt in `backend/db/seed/`, der Einstieg in `backend/cmd/seed/`; geschrieben wird nur über die Services, nie mit eigenem SQL, damit die Daten dieselben Regeln erfüllen wie echte.
- Die Seed-Nutzer sind `anna@example.com` (Anna Schäfer), `ben@example.com` (Benedikt „Ben“ Müller-Lüdenscheidt) und `chloe@example.com` (Chloé O'Brien). Nach dem Lauf gibt `make seed` die Login-Adressen aus, z.B. `http://localhost:5173/?devUser=anna%40example.com`.
- Zusammen mit dem Dev-Login (siehe [Authentifizierung](auth.md)) kann man sich als verschiedene Seed-Nutzer in zwei Browserfenstern anmelden und Sync direkt testen. Annas Fenster ist das normale, Bens ein privates Fenster mit dessen Adresse.
- Gruppen: „WG Kaiserstraße 12“ (Anna Owner, Ben Mitglied) und „Familie Müller-Lüdenscheidt“ (Ben Owner, Chloé Admin, Anna Mitglied). Die archivierte Liste „Grillparty Sommer“ gehört zur WG.
- `make seed` lässt sich beliebig oft wiederholen. Die Nutzer bleiben bestehen (gleiche IDs, Sessions bleiben gültig), alle Gruppen, deren Owner ein Seed-Nutzer ist, werden samt Listen, Artikeln und Mitgliedern gelöscht und neu angelegt. Fremde Nutzer und Gruppen bleiben unberührt. Wer als Seed-Nutzer von Hand eine eigene Gruppe angelegt hat, verliert sie also auch.
- Seed-Daten sind deutsch und englisch gemischt, mit Umlauten und langen Namen, damit Layout- und Encoding-Probleme früh auffallen.
- Tests verwenden eigene, kleine Fixtures pro Test statt der Seed-Daten, damit sie unabhängig bleiben.
- Seed-Daten laufen nie auf Staging oder Production. Dafür gibt es zwei Sperren, die vor dem Verbinden prüfen: `APP_ENV` muss `development` sein, und der Host in `DATABASE_URL` muss lokal sein (`localhost`, `127.0.0.1`, `::1` oder ein Unix-Socket-Pfad; bei mehreren Hosts jeder einzelne). Eine Option zum Übergehen gibt es bewusst nicht. Der Seed-Befehl ist außerdem nicht im Docker-Image enthalten (siehe [Deployment](deployment.md)).
