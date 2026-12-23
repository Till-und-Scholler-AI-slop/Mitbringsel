# 0012: Konto löschen: echte Löschung mit Nachfolger-Ownern

Status: akzeptiert

## Kontext

Nutzer sollen ihr Konto selbst löschen können (#100, umgesetzt in #252). Der Owner eines Haushalts kann ihn bisher weder verlassen noch übergeben, sondern nur löschen ([Überblick](../overview.md)). Löscht jemand sein Konto, darf deshalb weder ein Haushalt ohne Owner zurückbleiben noch ein Haushalt mit anderen Mitgliedern verschwinden. Gleichzeitig soll der Inhalt der übrigen Haushalte erhalten bleiben: Artikel, Aktivität und Einladungen des Nutzers erscheinen danach als „Gelöschtes Konto“.

Das Schema ist dafür schon vorbereitet: Alle Autor-Fremdschlüssel (`groups.created_by`, `group_invites.created_by`, `items.created_by`/`checked_by`/`updated_by`, `activity_entries.actor_id`) sind `ON DELETE SET NULL`, `sessions` und `group_members` `ON DELETE CASCADE`. Der `CHECK` auf `items` erlaubt `checked = true` mit `checked_by = NULL`, und das Frontend zeigt `null` schon als „Gelöschtes Konto“.

## Entscheidung

- **Echte Löschung, keine Migration:** `DELETE FROM users` entfernt die Zeile samt `google_sub` und E-Mail. Eine spätere Anmeldung mit demselben Google-Konto legt einen neuen Nutzer mit neuer ID an. Es gibt keinen Tombstone-Nutzer.
- **Nachfolger pro geteiltem Owner-Haushalt:** Hat ein Haushalt, den der Nutzer besitzt, andere Mitglieder, bestimmt der Nutzer genau einen Nachfolger. Dieser wird Owner. Der Server schlägt vor: den Admin, der zuerst beigetreten ist, sonst das Mitglied, das zuerst beigetreten ist; bei gleichem Zeitpunkt entscheidet die kleinere Nutzer-ID (`group.SuggestSuccessor`). Die Regel ist unabhängig von der Kontolöschung und lässt sich für die Owner-Übergabe in „Verwalten“ (#101) wiederverwenden.
- **Allein genutzte Haushalte werden gelöscht:** Ist der Nutzer das einzige Mitglied, geht der Haushalt mit Listen, Artikeln, Einladungen und Aktivität (`ON DELETE CASCADE`). Offene Einladungen machen einen Haushalt nicht zu einem geteilten. Haushalte, in denen der Nutzer Admin oder Mitglied ist, verlässt er nur.
- **Vorschau-Endpunkt `GET /me/deletion-preview`:** Liefert den aktuellen Serverstand in drei Listen (`transfers`, `deletions`, `leaves`) samt Mitgliedern, Listenzahl und Vorschlag. Das Frontend rechnet das nicht selbst aus: `GET /groups` liefert keine Listenzahl, und die Vorschlagsregel steht nur einmal im Backend.
- **`DELETE /me` mit `successors` und `deleteGroupIds`:** Der Body nennt für jeden Transfer einen Nachfolger und genau die allein genutzten Haushalte, die gelöscht werden. Der Server prüft beides gegen den Stand in der Transaktion (`classify` und `validate` in `internal/account`, dieselbe Funktion wie in der Vorschau). Stimmt etwas nicht mehr (Nachfolger ausgetreten, jemand ist einem allein genutzten Haushalt beigetreten, ein Haushalt ist dazugekommen oder weggefallen), ändert der Server nichts und antwortet mit **einem** Fehlercode, `409 ACCOUNT_DELETION_OUTDATED`. Das Frontend lädt die Vorschau neu und erklärt den Unterschied aus dem Vergleich alt/neu. Widersprüche im Request selbst (Haushalt doppelt, Nutzer als eigener Nachfolger, Haushalt gleichzeitig übergeben und gelöscht) sind `400 INVALID_REQUEST`. Ein ungesehener Haushalt wird so nie still gelöscht.
- **Eine Transaktion mit fester Lock-Reihenfolge:** Zuerst wird die Nutzerzeile gesperrt (zwei Tabs löschen nacheinander; der zweite bekommt `401`), dann die Haushalte des Nutzers mit `FOR UPDATE ... ORDER BY g.id`. Mitgliedschaftsänderungen und das Annehmen von Einladungen in diesen Haushalten warten, zwei Transaktionen sperren gemeinsame Haushalte in derselben Reihenfolge (kein Deadlock). Pro Transfer wird **zuerst** der alte Owner entfernt und **dann** der Nachfolger befördert, weil der partielle Unique-Index `group_members_one_owner_idx` pro Zeile sofort prüft und keine zwei Owner erlaubt. Danach werden die allein genutzten Haushalte, dann die Rezepte des Nutzers und zuletzt der Nutzer gelöscht (warum die Rezepte einzeln: Nachtrag #455).
- **Live-Events über `group.Publisher`, nach dem Commit:** Transfers und Verlassen melden `MemberRemoved` (Akteur ist der Nutzer, wie beim Austreten), gelöschte Haushalte `GroupDeleted`. Die übrigen Mitglieder laden die Gruppen neu und sehen den neuen Owner. Es gibt keinen neuen Nachrichtentyp, und die Sockets des Nutzers werden nicht getrennt: Seine Sessions sind weg, und jede weitere Anfrage antwortet mit `401`.
- **Kein Rate Limit** für die beiden Routen: Eine Session ist nötig, und Löschen geschieht einmal. CSRF-Schutz gilt wie für alle schreibenden Routen (`http.CrossOriginProtection`).
- **Bestätigungswort im Frontend:** Der Nutzer tippt „löschen“ bzw. „delete“ in der aktuellen UI-Sprache ein (ohne Beachtung von Groß- und Kleinschreibung und Leerzeichen am Rand). Das ist eine Schutzmaßnahme der Oberfläche; der Server prüft nur Session und Stand.

Verworfene Alternativen:

- **Tombstone-Nutzer („Gelöschtes Konto“ als Zeile):** Bräuchte eine Ersatzzeile, die in jeder Abfrage anders behandelt werden müsste. `NULL` in den Autor-Spalten leistet dasselbe, und die Fremdschlüssel sind schon so angelegt.
- **Automatisch das älteste Mitglied befördern:** Der Nutzer wüsste nicht, wer seinen Haushalt übernimmt. Der Vorschlag bleibt, der Nutzer entscheidet.
- **Haushalte ohne Owner löschen oder leer zurücklassen:** Zerstört Daten anderer Mitglieder, oder die Rollenregeln (genau ein Owner) wären verletzt.
- **Frontend rechnet die Vorschau aus dem Store:** Cache kann veraltet sein, die Listenzahl fehlt in `GET /groups`, und die Vorschlagsregel stünde doppelt in Go und TypeScript.
- **Mehrere Fehlercodes** (Nachfolger weg, Haushalt neu, …): Das Frontend müsste jeden Fall getrennt behandeln und könnte trotzdem nicht erklären, was sich geändert hat. Ein Code plus Neuladen und Vergleich deckt alle Fälle ab, auch Kombinationen.
- **Sockets des Nutzers aktiv trennen:** Mehr Code im Hub für einen Fall, den `401` schon abdeckt.

**Nachtrag #434 (Rezepte, [ADR 0016](0016-rezepte-neben-den-haushalten.md), N2):** Die Rezepte des Nutzers werden mit dem Konto gelöscht, auch die mit Haushalten geteilten und später die öffentlichen (`recipes.author_id` ist `ON DELETE CASCADE`). Artikel bleiben, weil sie dem Haushalt gehören; ein Rezept gehört seinem Autor. Mit den Rezepten verschwinden die Merk-Einträge anderer darauf, mit dem Konto die eigenen. Kopien anderer bleiben und verlieren nur den Verweis auf das Original.

Der Dialog sagt das immer. Die Vorschau nennt keine Rezeptzahl: Es gibt nichts auszuwählen, und `DELETE /me` prüft nur die Haushalte, die Zahl könnte also schon veraltet sein. Ein eigenes Live-Event gibt es nicht: Mitbewohner bekommen `groupChanged`, und ihr Client gleicht danach die Rezepte neu ab.

**Nachtrag #455 ([ADR 0017](0017-auf-die-liste.md)):** Artikel, die aus einem Rezept des Nutzers auf eine Liste kamen, bleiben und verlieren nur den Verweis (`items.recipe_id` ist `ON DELETE SET NULL`). Das ändert weder `server_seq` noch sendet es ein Ereignis.

Dafür löscht `DELETE /me` die Rezepte in einer eigenen Anweisung **vor** dem Nutzer, in derselben Transaktion. Gingen sie erst mit der Nutzerzeile, scheiterte die Löschung am Fremdschlüssel: PostgreSQL leert `created_by`, `updated_by` und `checked_by` eines Artikels nacheinander und prüft bei der zweiten Änderung derselben Zeile alle ihre Verweise neu. Das Rezept wäre dann schon weg, `recipe_id` aber noch nicht leer. Eine Migration (`DEFERRABLE INITIALLY DEFERRED`) löste das auch, ist dafür aber nicht nötig. Andere Löschungen (Rezept, Liste, Haushalt) ändern einen Artikel höchstens einmal und sind nicht betroffen.

Steht der Rezeptname im Verlauf des Haushalts, bleibt er dort wie andere Einträge höchstens 30 Tage. Steht er in der Notiz eines Artikels („200 g für Lasagne“), bleibt er dort ohne Frist: Eine Notiz ist freier Text des Haushalts.

**Nachtrag #285 (Bilder für Rezepte, geplant, [ADR 0018](0018-bilder-fuer-rezepte.md)):** Mit den Rezepten gehen die Angaben zu ihren Bildern (`recipe_images.recipe_id` ist `ON DELETE CASCADE`); ab dann kann niemand die Bilder mehr abrufen. Die Dateien löscht nicht `DELETE /me`, sondern der Aufräum-Job, spätestens zwei Stunden später: Eine Datei lässt sich nicht in derselben Transaktion löschen, und der Job muss Reste nach einem Absturz ohnehin finden. In der Sicherung bleiben sie wie die Dumps bis zu 14 Tage. Hat jemand ein Rezept kopiert, behält er seine eigene Kopie des Bildes, wie den Text. Die Antwort auf `DELETE /me` leert außerdem den Cache des Browsers, wie beim Abmelden.

## Konsequenzen

- **Backups:** Dumps sind bis zu 14 Tage alt ([ADR 0010](0010-offsite-backups-und-alerting.md)). Das Konto ist danach in der Produktivdatenbank sofort weg, in älteren Dumps noch bis zu 14 Tage vorhanden; ein Restore aus einem Dump bringt gelöschte Konten zurück ([Deployment](../deployment.md)). Der Hinweis für die Datenschutzerklärung folgt in #97.
- **Keine Indizes auf Autor-Spalten:** `DELETE FROM users` setzt die Fremdschlüssel in `items`, `activity_entries`, `group_invites` und `groups` per Sequential Scan auf `NULL`. Bei der heutigen Datenmenge ist das egal; wächst sie stark, lassen sich Indizes auf `created_by`, `checked_by`, `updated_by` und `actor_id` in einer eigenen Migration nachrüsten.
- **Laufende Requests anderer Geräte:** Ein Request, der nach dem Commit noch mit der gelöschten Nutzer-ID schreibt (z. B. ein Artikel anlegen), scheitert am Fremdschlüssel auf `users` und antwortet `500`. Das ist selten, und der nächste Request liefert `401`.
- **Einladung in einen gerade gelöschten Haushalt:** Wer genau dann eine Einladung zu einem allein genutzten Haushalt annimmt, bekommt einen Fremdschlüssel-Fehler, wie heute schon beim Löschen einer Gruppe. Das wird hier nicht behoben.
- **Andere Tabs und Geräte des Nutzers** sehen kurz „Haushalt verlassen“ (`groupRemoved`), bevor ihre nächste Anfrage mit `401` die Sitzung beendet.
- **Einladungen des Nutzers** in weiterbestehenden Haushalten bleiben gültig (`created_by` wird `NULL`), wie in [Datenmodell](../data-model.md) beschrieben.
