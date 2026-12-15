# 0011: Profil-Einstellungen: lokal zuerst, `PATCH /me` nachgesendet

Status: akzeptiert

## Kontext

Sprache (`locale`) und Farbschema (`theme`) sollen geräteübergreifend im Nutzerprofil gespeichert werden, im Frontend aber sofort und auch offline wirken (#251, #99). Gleichzeitig legt die Datenbank beim ersten Login Server-Defaults an (`locale = 'de'`, `theme = 'system'`), während neue oder bestehende Nutzer vor der Anmeldung oft bereits eine lokale Wahl getroffen haben (z. B. Browser-Sprache oder Umschalter auf der Login-Seite). Ohne Unterscheidung zwischen „Server-Default“ und „vom Nutzer gespeichert“ würden die Defaults beim ersten Abgleich mit `GET /me` die lokale Wahl überschreiben.

## Entscheidung

- **Additives Flag `users.preferences_set`:** Die Spalte `preferences_set boolean NOT NULL DEFAULT false` (Migration `00010`) markiert, ob ein Nutzer Sprache oder Theme jemals aktiv gespeichert hat. `GET /me` und `PATCH /me` liefern das Pflichtfeld `preferencesSet`.
- **`PATCH /me` mit Teil-Updates:** `UpdateMeRequest` nimmt `locale` und/oder `theme` (mindestens ein Feld, sonst `400 INVALID_REQUEST`). Das Backend aktualisiert nur die übergebenen Felder (`COALESCE`) und setzt `preferences_set = true`. Der Anzeigename gehört nicht dazu, er hat eine eigene Unterressource ([ADR 0015](0015-eigener-anzeigename.md)).
- **Lokal zuerst und Vorrangregeln:** Das Frontend wendet Änderungen sofort lokal an und speichert ausstehende Änderungen pro Feld (jeweils letzter Wert) mit `userId` in `localStorage`. Nach einer echten `/me`-Antwort gewinnt das Server-Profil, außer:
  1. `preferencesSet == false`: Der Client übernimmt die Server-Defaults nicht, sondern sendet seine lokalen Werte per `PATCH /me`.
  2. Es steht bereits eine lokale Änderung für denselben Nutzer aus: Der lokale Wert gilt und wird nachgesendet.
- **Nachsenden und LWW:** Ausstehende Änderungen werden beim nächsten Socket-`ready` sowie bei `5xx` über einen einzelnen Retry-Timer (30 s) nachgesendet. Am Server gilt Last Write Wins ohne Live-Push an andere Geräte.
- **Login-Seite nur lokal:** Änderungen vor dem Login schreiben nur den lokalen Wert und keine ausstehende Profil-Änderung; nach Anmeldung als bestehender Nutzer (`preferencesSet == true`) gewinnt dessen gespeichertes Profil.
- **Mehrere Tabs und lokale Schlüssel:** Andere Tabs übernehmen Änderungen an `mitbringsel.locale` / `mitbringsel.theme` über das `storage`-Event ohne erneutes Senden. `mitbringsel.preferences.pending` gehört in `clearUserLocalKeys()`, während `mitbringsel.locale` und `mitbringsel.theme` als Geräte-Einstellungen erhalten bleiben.

Verworfene Alternativen:

- **Nullable Spalten (`locale`/`theme` ohne Default):** Nicht rückwärtskompatibel für laufende ältere Backend-Instanzen während eines Rollouts oder Rollbacks.
- **Lokale Werte beim OAuth-Login mitschicken:** Erfordert zusätzliches Cookie-Plumbing durch den OAuth-Flow, und bestehende Nutzer würden zurückgesetzt.
- **Nur im Frontend abbilden:** Erkennt neue Nutzer nicht und kann lokale Defaults nicht von gespeicherten Profilwerten unterscheiden.

## Konsequenzen

- Migration `00010` ist rein additiv und rollback-sicher: Ältere Backend-Versionen ignorieren die neue Spalte, weil sqlc Spaltenlisten explizit expandiert.
- Das erste Gerät, mit dem sich ein bestehender Nutzer nach dem Release anmeldet, schreibt seine lokalen Werte ins Profil (`preferences_set = true`); weitere Geräte übernehmen sie beim nächsten `GET /me`.
- Die eigene `PATCH /me`-Antwort gleicht nicht ab (#260); bei fast gleichzeitigen Änderungen in mehreren Tabs gilt am Server die zuletzt angekommene, auf dem Gerät die zuletzt gewählte, bis zum nächsten `GET /me`.
- Ein `goose down` mit anschließendem `up` setzt alle Nutzer auf `preferences_set = false` zurück, sodass beim nächsten Login lokale Werte die gespeicherten Profile überschreiben würden; Deployments rollen jedoch ohnehin nur die Images zurück, nicht die Datenbank.
