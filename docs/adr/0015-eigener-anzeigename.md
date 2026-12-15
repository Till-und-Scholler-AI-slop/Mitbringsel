# 0015: Eigener Anzeigename, an das Konto gebunden

Status: akzeptiert

## Kontext

Bisher ist der Anzeigename immer der Name aus dem Google-Konto. Bei jedem Login überschreibt das Backend `users.display_name` mit dem Namen, den Google schickt (#312). Viele möchten in ihren Haushalten aber anders heißen, etwa nur mit Vornamen oder Spitznamen, ohne dafür ihr Google-Konto zu ändern. Der Name soll einmal pro Konto gelten (nicht pro Haushalt), alle Stellen zeigen ihn (Mitglieder, Einladungen, Aktivität), und man soll jederzeit zum Google-Namen zurückkehren können.

Randbedingungen: Viele Queries lesen `users.display_name` per JOIN (Mitglieder, Einladungen, Aktivität, Einladungsvorschau). Ein Rollback betrifft nur das Image, nie die Datenbank, deshalb muss die Migration additiv sein. Der Login-Name (#313) ist ein eigenes Thema: Der Anzeigename bleibt frei wählbar und muss nicht eindeutig sein.

## Entscheidung

- **D1 Datenmodell:** Zwei neue Spalten in `users` (Migration `00013`): `google_name text NULL` und `display_name_set boolean NOT NULL DEFAULT false`. `display_name` bleibt der **wirksame** Name, den alle Leser per JOIN holen, deshalb ändert sich keine lesende Query. `google_name` ist der Name, den `display_name` ohne eigenen Namen hätte: der Google-Name, oder die Ersatzlösung aus der E-Mail, wenn Google keinen Namen schickt. Der Backfill setzt `google_name = display_name`.
  - Login (`UpsertUserByGoogleSub`): Ein neuer Nutzer bekommt `google_name = display_name`. Schickt ein bestehender Nutzer einen Namen, wird `google_name` ersetzt, ohne Namen bleibt er (ein von einem älteren Backend angelegter Nutzer ohne `google_name` bekommt dabei seinen aktuellen `display_name`). `display_name` wird nur ersetzt, wenn `display_name_set = false` ist und der Login einen Namen hat.
  - Setzen schreibt `display_name` und `display_name_set = true`; fehlt `google_name` (Nutzer eines älteren Backends), sichert die Query vorher den bisherigen Namen dorthin. `preferences_set` ([ADR 0011](0011-profil-einstellungen.md)) bleibt unberührt.
  - Zurücksetzen schreibt `display_name = COALESCE(google_name, display_name)` und `display_name_set = false`.
- **D2 API:** Eigene Unterressource statt Erweiterung von `PATCH /me`: `PUT /me/display-name` (Body `{displayName}`) setzt, `DELETE /me/display-name` setzt zurück, beide antworten `200 Me`. `Me` hat das Pflichtfeld `displayNameSet`. Ungültige Namen ergeben `400 DISPLAY_NAME_INVALID`.
- **D3 Zurücksetzen** auf den Google-Namen gehört dazu (`DELETE`), damit man ohne Abmelden und ohne Kenntnis des Google-Namens zurückkommt.
- **D4 Länge:** 1 bis 40 Zeichen (Runes, nach Trimmen und Zusammenfassen von Whitespace). Das Frontend sendet bereits NFC, das Backend normalisiert erst beim Speichern (D6); ein handgebauter Request ohne NFC kann deshalb etwas mehr oder weniger als 40 gespeicherte Zeichen ergeben. Kein `CHECK` in der Datenbank: Google-Namen haben keine Grenze, und bestehende längere Namen bleiben, bis der Nutzer sie ändert.
- **D5 Unsichtbare Zeichen werden abgelehnt,** nie stillschweigend entfernt: Steuerzeichen (`Cc`) und Formatzeichen (`Cf`) außer Zero-Width-Joiner und -Non-Joiner (für Emoji-Sequenzen und Schriften wie Persisch), außerdem Zeichen mit `Other_Default_Ignorable_Code_Point`, etwa Füllzeichen wie der Hangul Filler (U+3164); Variation Selectors gehören nicht dazu, damit Emoji wie „❤️“ erlaubt bleiben. Mindestens ein Zeichen muss Buchstabe, Ziffer, Symbol oder Satzzeichen sein, damit ein Name nicht nur aus kombinierenden Zeichen besteht; das Braille-Leerzeichen (U+2800) zählt dabei nicht, ist aber erlaubt. U+0085 (NEL) ist zwar ein Steuerzeichen, gilt in Unicode aber auch als Whitespace und wird deshalb zu einem Leerzeichen zusammengefasst. Die Prüfung steht in einer Funktion, `user.normalizeDisplayName`.
- **D6 NFC:** Das Frontend normalisiert mit `String.prototype.normalize('NFC')`, das Backend in SQL mit `normalize(…, NFC)` beim Schreiben, wie `item_history_key` ([ADR 0013](0013-artikel-autovervollstaendigung.md)). Keine neue Go-Dependency.
- **D7 Nur online:** Umbenennen geht nur mit Verbindung, wie bei Haushalten und Listen. Keine Outbox und keine ausstehende Änderung wie bei den Einstellungen nach ADR 0011.
- **D8 Aktivität zeigt den aktuellen Namen:** Aktivitätszeilen zeigen den aktuellen Namen des Mitglieds (über `actorId`), für ehemalige Mitglieder den gespeicherten `actorName` und ohne Akteur „Gelöschtes Konto“.
- **Live-Verteilung:** Nach dem Setzen oder Zurücksetzen bekommt jeder Haushalt des Nutzers `groupChanged` mit dem Nutzer als `actorId`. Die anderen Mitglieder laden `GET /groups` neu und sehen den Namen; die anderen Geräte des Nutzers erkennen die eigene ID und laden `/me` neu. Das Nachschlagen der Haushalte ist Best Effort wie jedes Ereignis: Schlägt es fehl, wird es geloggt, und der nächste `ready`-Reload holt den Stand.

Verworfene Alternativen:

- **Nur ein Flag ohne `google_name`:** Ein Zurücksetzen bräuchte den Google-Namen, den das Backend dann erst beim nächsten Login wieder kennt.
- **`custom_name` zusätzlich und `COALESCE(custom_name, display_name)` in jeder Query:** Jede lesende Query müsste sich ändern, und eine vergessene Stelle zeigte den falschen Namen.
- **Name als Feld in `PATCH /me`:** Die Query setzt immer `preferences_set = true` und würde den ersten Abgleich nach ADR 0011 stören; außerdem sind „Feld fehlt“ und „Feld ist `null`“ (für Zurücksetzen) in Go umständlich zu unterscheiden.
- **Unsichtbare Zeichen stillschweigend entfernen:** Der gespeicherte Name wiche ohne Hinweis von der Eingabe ab.
- **NFC in Go mit `golang.org/x/text`:** Zusätzliche direkte Dependency für etwas, das PostgreSQL schon kann.
- **Offline über die Outbox:** Viel Aufwand für eine seltene Aktion; Haushalte und Listen benennt man auch nur online um.

## Konsequenzen

- **R1 Rollback:** Ein älteres Backend kennt `display_name_set` nicht und überschreibt `display_name` beim nächsten Login wieder mit dem Google-Namen; das Flag bleibt `true`. Nur das Image wird zurückgerollt, also geht sonst nichts verloren. Nach dem erneuten Update zeigt der Nutzer den Google-Namen, bis er den eigenen Namen neu setzt oder zurücksetzt. `google_name` bleibt nullable, weil ein älteres Backend Nutzer ohne diese Spalte anlegt.
- **R2 Alter Profil-Cache:** Ein in IndexedDB gespeichertes `Me` ohne `displayNameSet` gilt bis zur nächsten `/me`-Antwort als `false`.
- **R3 Last:** Jede Umbenennung lässt alle verbundenen Mitglieder `GET /groups` neu laden. Bei der heutigen Größe ist das unkritisch, deshalb gibt es kein Rate-Limit (wie beim Umbenennen eines Haushalts).
- **R4 Rezepte (#285):** Rezepte zeigen später den aktuellen Namen per JOIN, keinen gespeicherten Schnappschuss.
- Ein `goose down` auf Version 12 entfernt `google_name` und `display_name_set`. Nach einem erneuten `up` gelten alle Namen wieder als Google-Namen, und der nächste Login überschreibt eigene Namen. Deployments rollen aber ohnehin nur Images zurück.
