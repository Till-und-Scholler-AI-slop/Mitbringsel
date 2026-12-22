# 0013: Artikel-Autovervollständigung aus der Haushalts-Historie

Status: akzeptiert

## Kontext

Beim Einkaufen wiederholen sich viele Artikel regelmäßig („Hafermilch“, „Eier“, „Brot“), oft mit derselben Menge und Einheit. Bisher muss jeder Artikel erneut komplett eingetippt werden (#141). Gesucht ist eine schnelle, offline-fähige Autovervollständigung pro Haushalt, die ohne neue Infrastruktur oder unnötige Abhängigkeiten auskommt und die bestehenden Datenschutz- und Löschregeln ([ADR 0012](0012-kontoloeschung.md)) einhält.

## Entscheidung

- **Eigene Tabelle `item_history` pro Haushalt:** Speichert `(group_id, normalized_name)` eindeutig mit `display_name`, `last_quantity`, `last_unit`, `use_count` und `last_used_at` (Primärschlüssel `id uuid DEFAULT uuidv7()`). Es gibt keinen Personenbezug (`user_id` entfällt).
- **Normalisierung in PostgreSQL 18:** Der Normalisierungsschlüssel entsteht ausschließlich in der Datenbank über die `IMMUTABLE`-SQL-Funktion `item_history_key(text)` (Whitespace zusammenfassen, Trimmen, Unicode-NFC und Locale-unabhängiges Unicode-Lowercasing mit `COLLATE pg_c_utf8`). Backfill und alle Queries rufen diese eine Funktion auf, damit die Schlüsselberechnung nie auseinanderläuft. Das Backend braucht keine neue Go-Dependency (`golang.org/x/text`). Diakritika (`ä`, `ö`, `ü`, `é`) bleiben im Schlüssel erhalten; fehlertolerantes Matching (Diakritika, `ß` ↔ `ss`, Präfix/Wortanfang/Substring) und Ranking laufen clientseitig.
- **Schreiben in derselben Transaktion wie Artikeländerungen:**
  - `item.Service.Create` ruft in `InTx` einen Upsert auf (`ON CONFLICT (group_id, normalized_name) DO UPDATE`), erhöht `use_count` und aktualisiert `display_name` und `last_used_at`. `last_quantity` und `last_unit` werden nur überschrieben, wenn der neue Artikel eine Menge hat (`quantity IS NOT NULL`), damit ein schnelles Hinzufügen ohne Menge die gemerkte Menge nicht löscht; auch beim ersten Einfügen bleibt `last_unit` `NULL`, wenn `last_quantity` `NULL` ist. Idempotente Retries (`ErrIDTaken`) laufen vor dem Upsert heraus und zählen nicht doppelt.
  - `item.Service.Update` zieht `(last_quantity, last_unit)` für den aktuellen Artikelnamen in derselben Transaktion nach, wenn `quantity` oder `unit` den LWW-Merge gewinnen **und** die resultierende Menge nicht `NULL` ist, ohne `use_count` zu erhöhen. Das Entfernen einer Menge am Artikel löscht die gemerkte Menge also nicht. Wurde der Eintrag vergessen, ist das Update ein No-op. Gewinnt der Name, wird der neue Name zuvor in derselben Transaktion ohne `use_count`-Erhöhung eingetragen (bestehender Eintrag behält Zählung und gemerkte Menge, nur `display_name` und `last_used_at` werden aktualisiert); der alte Eintrag bleibt und kann über „Vergessen“ entfernt werden.
- **Einmaliger Backfill & unbegrenzte Aufbewahrung:** Migration `00011_item_history.sql` füllt `item_history` einmalig aus allen bestehenden `items` (inkl. Tombstones und archivierter Listen): `display_name` vom neuesten Artikel, `last_quantity`/`last_unit` vom neuesten Artikel *mit* Menge (konsistent zur Laufzeit). Einträge verfallen nicht nach 30 Tagen, damit Saisonartikel erhalten bleiben; `GET /groups/{groupId}/suggestions` liefert die 500 zuletzt genutzten Einträge.
- **API ohne WebSocket-Events:**
  - `GET /api/v1/groups/{groupId}/suggestions` liefert `{ suggestions }` (max. 500 Einträge, ohne ETag und ohne Cursor-Paging).
  - `DELETE /api/v1/groups/{groupId}/suggestions/{suggestionId}` vergisst einen Eintrag idempotent (`204 No Content`). Jedes Haushaltsmitglied darf Einträge lesen und vergessen; fremde oder unbekannte Gruppen liefern `404 GROUP_NOT_FOUND`.
  - Kein neuer WebSocket-Event-Typ: Clients laden Vorschläge nach `ready` vor, cachen sie pro Haushalt in IndexedDB und ergänzen neue Artikel im laufenden Betrieb optimistisch aus `items.create` und `itemChanged`.
- **Löschung & Datenschutz:** `group_id REFERENCES groups(id) ON DELETE CASCADE` bereinigt die Historie automatisch beim Löschen eines Haushalts sowie bei der Kontolöschung ([ADR 0012](0012-kontoloeschung.md)) für allein genutzte Haushalte. Bei übergebenen Haushalten bleibt die anonyme Haushalts-Historie für die verbleibenden Mitglieder erhalten.

**Nachtrag #455 (Rezepte auf die Liste, [ADR 0017](0017-auf-die-liste.md)):** Ein Stapel aus einem Rezept (`item.Service.AddBatch`) zählt jeden neuen und jeden erhöhten Artikel einmal, merkt sich aber keine Menge: 137 g Mehl für einen Kuchen sind nicht das, was der Haushalt sonst kauft. Eine schon gemerkte Menge bleibt, ein neuer Eintrag hat keine. Alle Namen gehen in einer Anweisung in die Tabelle, nach Schlüssel sortiert, damit zwei Stapel mit denselben Zutaten sich nicht gegenseitig blockieren. Ein wiederholter Stapel zählt nicht noch einmal.

**Nachtrag [#139](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/139) (Kategorien, [ADR 0020](0020-kategorien-aus-dem-namen.md)):** Die Historie hält auch die Kategorie, die der Haushalt einem Namen gegeben hat (`category`, `category_clock`, Migration `00016`). Deshalb liefert `GET /groups/{groupId}/suggestions` neben den 500 zuletzt genutzten Einträgen auch alle älteren mit Kategorie, es können also mehr als 500 sein. Für Zuordnungen gibt es ein Live-Ereignis (`itemCategoryChanged`), für die übrigen Vorschläge weiterhin keins. „Vergessen“ löscht die Zuordnung mit.

Verworfene Alternativen:

- **Direkte Aggregation auf `items`:** Tombstones werden nach 30 Tagen gelöscht, sodass häufige oder saisonale Artikel verschwinden würden; außerdem ließen sich einzelne Vorschläge nicht vergessen.
- **Server-seitige Live-Suche pro Tastendruck:** Hohe Latenz, nicht offline-fähig und unnötige Serverlast bei maximal 500 Einträgen pro Haushalt.
- **Normalisierung in Go mit `golang.org/x/text`:** Zusätzliche direkte Dependency für eine Aufgabe, die PostgreSQL 18 mit `normalize(..., NFC)` bereits eingebaut hat.

## Konsequenzen

- **Keine neue Backend-Abhängigkeit:** `backend/go.mod` bleibt unverändert.
- **Abwärtskompatible Migration:** `00011_item_history.sql` legt nur eine neue Tabelle an; ältere Backend-Images laufen damit weiter.
- **Kein Echtzeit-Sync für „Vergessen“:** Vergisst Mitglied A einen Vorschlag, verschwindet er bei Mitglied B spätestens beim nächsten `ready`-Reload. Für eine reine Komfortfunktion reicht das aus.
- **Schreibweisen-Varianten:** Unterschiedliche Diakritika (`Cafe` vs. `Café`) bilden im Backend getrennte Zeilen; die clientseitige Suche fasst sie beim Vorschlagen sinnvoll zusammen.
