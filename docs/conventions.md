# Code-Qualität, Komponenten und i18n

Best Practices und SOLID gelten für jeden Schritt. Der Agent weist aktiv darauf hin, wenn eine Anfrage diese Prinzipien verletzen würde, und schlägt eine bessere Lösung vor.

## SOLID konkret

- **Single Responsibility:** Ein Handler parst und antwortet, ein Service entscheidet, ein Repository speichert. Eine Vue-Komponente hat eine Aufgabe; wächst sie über etwa 200 Zeilen, schlägt der Agent eine Aufteilung vor.
- **Open/Closed:** Neue WebSocket-Nachrichtentypen werden über eine Handler-Registry ergänzt, ohne bestehende Verzweigungen umzubauen.
- **Liskov:** Implementierungen eines Interfaces (z.B. echtes und Test-Repository) verhalten sich gleich, inklusive Fehlerfällen.
- **Interface Segregation:** Kleine Go-Interfaces, die genau das abbilden, was der Konsument braucht.
- **Dependency Inversion:** Services hängen von Interfaces ab, nicht von `pgx` oder dem WebSocket-Paket. Im Frontend hängen Stores von Service-Interfaces ab.

## Allgemeine Regeln

- Keine Magic Numbers und Strings: Konstanten oder Konfiguration.
- Kein `any` in TypeScript; Typen für alle API- und WebSocket-Nachrichten.
- Eingaben werden im Backend immer validiert, auch wenn das Frontend schon validiert (z.B. bei einem Artikel: Name 1 bis 100 Zeichen, Notiz bis 500 Zeichen).
- Fehler werden nie still geschluckt: geloggt, an den Nutzer übersetzt gemeldet, oder bewusst kommentiert ignoriert.
- Zeitstempel in der API sind UTC (`…Z`). Jeder Mapper in `httpapi` ruft `.UTC()` auf, weil pgx Zeiten in der lokalen Zone des Servers liefert. Handler-Tests nutzen Fixtures in `testZone` und prüfen mit `requireUTCTimestamps`, damit ein vergessener Aufruf auffällt.
- Konventionelle Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`). Erledigt ein PR ein Issue, nennt seine Beschreibung es mit `Closes #n` (siehe [Issues und Project](issues.md)). Hat eine KI mitgearbeitet, nennen Commit und PR sie als Co-Autor (siehe [KI als Co-Autor](#ki-als-co-autor)).
- **In einer Transaktion nur ihre eigene Verbindung:** Code innerhalb von `InTx` ruft nur Methoden des übergebenen `tx` auf (oder Funktionen, die dessen Queries bekommen, wie `group.KeepIn`), nie `s.repo`, einen anderen Service oder den Pool, auch nicht über ein Interface. Eine Transaktion hält eine Verbindung aus dem Pool. Braucht sie eine zweite und laufen so viele gleichzeitig, wie der Pool Verbindungen hat, wartet jede auf die anderen, und der ganze Server steht. PostgreSQL erkennt das nicht als Deadlock, weil im Server gewartet wird ([#573](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/573)). Was ein anderer Service weiß, liest man vor der Transaktion oder über eine eigene Methode des Repositorys. Veröffentlicht wird erst nach dem Commit.
- Migrationen sind abwärtskompatibel: Die vorherige Version des Backends muss mit dem neuen Schema noch laufen, weil ein fehlgeschlagenes Deployment nur die Images zurückrollt, nicht die Datenbank. Spalten und Tabellen also erst hinzufügen und erst in einem späteren Release entfernen oder umbenennen.
- Generierter Code (sqlc unter `internal/platform/db/sqlcgen`, API-Typen unter `internal/httpapi/apigen` und `frontend/src/types/openapi.gen.ts`) wird eingecheckt und nie von Hand bearbeitet. Nach Änderungen an `db/queries`, `db/migrations` oder `api/openapi.yaml` `make generate` ausführen; die CI prüft, ob der Stand aktuell ist. Die Pfade sind in `.gitattributes` als `linguist-generated=true` markiert, damit GitHub sie aus der Sprachstatistik ausnimmt.
- Nach Änderungen an `api/openapi.yaml` auch im Frontend `npm run type-check`, `npm run test` und `npm run lint` laufen lassen, nicht nur die Backend-Tests. Ein neuer `ErrorCode` braucht einen Text in `frontend/src/i18n/locales/de.json` und `en.json` (`errors`) und einen Eintrag in `API_ERROR_CODES` in `frontend/src/i18n/__tests__/i18n.spec.ts`, sonst schlägt die Frontend-CI fehl.
- Go-Werkzeuge, die zum Build gehören (z.B. sqlc), stehen als `tool` in `backend/go.mod` und werden mit `go tool <name>` aufgerufen. So nutzen alle Rechner und die CI dieselbe Version.

## KI als Co-Autor

Jeder Commit und PR, an dem ein KI-Agent mitgearbeitet hat (Claude Code, Antigravity und andere), nennt die KI, damit sie auf GitHub als Contributor erscheint.

- Der Commit endet mit einem Trailer `Co-authored-by: <Name mit Modell> <E-Mail>`, je KI einer. Die E-Mail muss zu einem GitHub-Account gehören, sonst zählt GitHub den Co-Autor nicht; ein Trailer ohne E-Mail (z.B. `Co-Authored-By: Gemini 4 Neon via Antigravity`) zählt nicht.
- Geprüfte Trailer:

  | KI | Trailer | GitHub-Account |
  | --- | --- | --- |
  | Claude | `Co-Authored-By: Claude <Modell> <noreply@anthropic.com>` | `claude` |
  | Gemini (Antigravity) | `Co-authored-by: Gemini <Modell> (Antigravity) <200291788+gemini-code-assist@users.noreply.github.com>` | `gemini-code-assist` (inoffiziell, siehe unten) |

  Für Antigravity und Gemini gibt es keinen offiziellen Trailer. `gemini-code-assist` ist ein echter Google-Account (Name „Gemini“) von Gemini Code Assist; Adressen wie `gemini@google.com` gehören keinem Account oder sogar Fremden und dürfen nicht verwendet werden.

- Gibt es für ein Werkzeug keinen geprüften Trailer, sagt der Agent das dem Nutzer, statt eine E-Mail zu raten. Ist ein neuer Trailer geprüft, kommt er in die Tabelle.
- Squash-Merge: GitHub übernimmt die Trailer der Branch-Commits in die Nachricht des Squash-Commits; sie werden nicht gelöscht.
- Die PR-Beschreibung nennt die beteiligten KIs in einer Zeile.
- Prüfen, ob GitHub den Co-Autor erkennt (für gepushte Commits): `user.login` darf für den KI-Trailer nicht `null` sein.

  ```sh
  gh api graphql -f query='query($o:String!){repository(owner:"Till-und-Scholler-AI-slop",name:"Mitbringsel"){object(expression:$o){... on Commit{authors(first:5){nodes{name email user{login}}}}}}}' -f o=<sha>
  ```

## Wiederverwendbare Komponenten

Alles, was mehr als einmal vorkommt, wird eine Komponente in `components/base/` mit `Base`-Präfix. Fachliche Komponenten setzen sich daraus zusammen.

| Komponente | Zweck |
| --- | --- |
| `BaseButton` | Varianten primary, secondary, ghost, danger, danger-solid (endgültiges „Ja“ in Bestätigungsdialogen); Größen; Lade- und Disabled-Zustand. `lg` steht am Handy allein in seiner Zeile: Nur dort darf bei großer Schrift ein zu langes Wort im Knopf brechen, bei `sm` und `md` nur mit `wraps`, wenn der Knopf ebenfalls allein in seiner Zeile steht ([Design](design.md), „Große Schrift“) |
| `BaseIconButton` | Button nur mit Icon und verpflichtendem `aria-label` |
| `BaseField` | Rahmen eines Formularfelds: Label (mit Zusatz wie „optional“), Hinweis oder Fehler darunter; gibt dem Control im Slot `id`, `aria-invalid` und `aria-describedby` |
| `BaseInput` / `BaseTextarea` | Label, Fehlermeldung, `v-model`; beide in `BaseField` |
| `BaseSearchField` | Rundes Suchfeld mit Lupe und „Suche leeren“; `label` ist Name und Platzhalter zugleich |
| `BaseSelect` | Auswahl; noch nicht gebaut ([#124](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/124)). Die Einheit wählt man im `UnitPicker`, die Kategorie im `CategoryField` (klappt im Formular auf) |
| `BaseStepper` | −, Wert, + für eine ganze Zahl zwischen zwei Grenzen (Portionen eines Rezepts); Wert als Live-Region, an der Grenze per `aria-disabled` gesperrt und fokussierbar |
| `BaseCheckbox` | Natives Kästchen mit Text im Slot, für eine Auswahl (Zutaten im Fenster „Auf die Liste“): an, aus und mit `indeterminate` „teilweise“ (z.B. „Alle“, wenn nur einige gewählt sind). Es zeigt immer, was `v-model` und Props sagen, auch wenn der Aufrufer einem Klick nicht folgt. Attribute wie `aria-describedby` gehen ans `<input>`, `class` und `style` ans Ganze. Artikel hakt `ItemRow` selbst ab |
| `BaseSwitch` | Schalter mit Text im Slot (`role="switch"`, `v-model`) für etwas, das sofort gilt („Nach Kategorien“, „Bildschirm anlassen“). Gilt eine Wahl erst mit „Speichern“, ist es `BaseCheckbox`. Der Text bleibt in beiden Zuständen gleich, an oder aus sagt `aria-checked`. Attribute wie `aria-describedby` gehen an den Knopf; `focus()` setzt den Fokus |
| `BaseModal` / `BaseBottomSheet` | Dialoge; Bottom Sheet auf dem Smartphone. `BaseDialog` hat die Prop `locked`: Während eine Anfrage läuft (Konto löschen) schließen weder Escape (auch nicht ein zweites) noch Klick auf den Hintergrund, und der Schließen-Button ist gesperrt. Mit Icon (Slot `leading`) stapelt der Kopf unter `18rem` Breite: Icon und × stehen in der ersten Zeile, der Titel in voller Breite darunter. Am 320-px-Handy greift das schon bei normaler Schrift, am 390-px-Handy ab etwa 120 %. Ohne Icon stapelt er erst unter `14rem` (× oben, Titel darunter), am Handy also erst bei großer Schrift (320 px: ab etwa 125 %, 390 px: ab etwa 155 %) |
| `BaseDialog`: `actions`, `closeLabel`, `autofocusClose` | Slot `actions` für Knöpfe im Kopf neben dem × (das Filter-Blatt: „Zurücksetzen“). `closeLabel` nennt das ×, wo „Schließen“ zu wenig sagt („Filter schließen ohne Übernehmen“). `autofocusClose` gibt dem × den ersten Fokus, wenn `actions` davor stehen. `scrollToTop()` für ein Fenster, das seinen Inhalt wechselt (Bild und Ausschnitt) |
| `BaseDialog`: `step` | In den ersten 500 ms zählt im Fenster und daneben kein Tipp ([Design](design.md#pause-nach-dem-öffnen)); das kann jedes Fenster von selbst. Wechselt ein Fenster seine Frage an Ort und Stelle, bekommt `step` einen neuen Wert, und die Pause beginnt neu. Außerhalb eines Fensters: `useUnreadPause` |
| `BaseToast` | Hinweise, z.B. bei abgelehnten Änderungen; gezeigt über `useToastsStore`, gestapelt in `AppToasts`. Holt die Aktion etwas zurück („Rückgängig“), sagt `focusAfterAction`, wohin der Fokus danach geht, und `focusAfterClose`, wohin nach ×, wenn es die Stelle davor nicht mehr gibt ([Design](design.md#anforderungen-an-das-design)) |
| `BaseToastHint` | Kleines Schild im selben Stapel (`kind: 'hint'`), als Ganzes ein Knopf, für etwas, das man verpassen darf („Butter Kühlregal Zeigen“). Ist der Stapel voll, weicht es als Erstes, verdrängt also nie ein „Rückgängig“ (nur mit dem Fokus darauf bleibt es) |
| `BaseAvatar` | Profilbild mit Initialen-Fallback |
| `BaseSticker` | Listen-Icon als ausgeschnittener Sticker (Daten in `stickers.ts`), immer `aria-hidden` |
| `BaseEmptyState` | Leere Listen und Gruppen |
| `BaseLoadingState` | Ladezeile mit Spinner und Text (`role="status"`), solange eine Seite oder ein Abschnitt Daten lädt |
| `BaseLoadError` | Rote Box, wenn das Laden scheitert: Titel, Fehlertext und „Nochmal versuchen“ (Event `retry`, `role="alert"`) |
| `BaseInlineError` | Rote Fehlerzeile mit Warn-Icon, wenn eine Aktion scheitert (`role="alert"`); `boxed` rahmt sie als rote Box. Schriftgröße und Platz im Layout setzt der Aufrufer per Klasse |
| `BaseSyncButton` | Sync-Wolke: online, offline, ausstehende Änderungen, mit Erklär-Pop-up |
| `BaseOfflineNotice` | Offline-Hinweis als gestrichelte Karte mit Badge (`card`) oder kompakte Zeile (`inline`, z.B. in Menüs und Dialogen); dunkle Karte (`solid`), wo es offline trotzdem geht und nur später bei den anderen ankommt |

- Props und Emits sind mit TypeScript typisiert (`defineProps<…>()`, `defineEmits<…>()`).
- Wiederverwendbare Logik liegt in Composables (z.B. `useOnlineStatus`, `useConfirm`). Sprache und Theme gehören als app-weiter Zustand in `stores/preferences.ts` (`usePreferencesStore`).
- Zustand eines Bildschirms, den mehrere Komponenten darunter teilen (z.B. welches Artikel-Formular offen ist), gibt die View per `provide`/`inject` mit typisiertem `InjectionKey` weiter, gekapselt in `provideX()`/`useX()` (Beispiel `useItemFormControl`). Kein Pinia-Store dafür: Der Zustand gehört zur View und soll eine Navigation nicht überleben.
- Barrierefreiheit: semantisches HTML, Tastaturbedienung, sichtbarer Fokus, Kontraste nach WCAG AA in beiden Themes.
- Druck-Animation: Buttons und Links, die drückbar aussehen, bekommen die globale Klasse `press-sticker` (mit Sticker-Schatten, sinkt auf ihn; ein Umschalter mit `aria-pressed="true"` bleibt unten) oder `press-inset` (flach, sinkt mit Innenschatten ein) aus `styles/base.css`, keine eigenen `:active`-Regeln für Bewegung und Schatten und kein eigenes `transition`. Ausnahme: der aktuelle Eintrag der Seitenleiste mit eigenem Look laut Design.

## i18n

- Kein hart codierter UI-Text in Komponenten. Alle Texte kommen aus `i18n/locales/de.json` und `en.json`.
- Schlüssel sind hierarchisch nach Bereich benannt, z.B. `list.item.addPlaceholder`.
- Zahlen, Mengen und Datumsangaben werden über die Formatierungsfunktionen von `vue-i18n` lokalisiert.
- Startsprache aus dem lokalen Speicher (`mitbringsel.locale`), sonst aus dem Browser, Fallback ist Deutsch; nach `GET /me` gilt das Nutzerprofil, außer bei ausstehenden lokalen Änderungen oder erstem Abgleich ([ADR 0011](adr/0011-profil-einstellungen.md)).
- Das Backend liefert Fehlercodes (z.B. `ITEM_NAME_TOO_LONG`), keine fertigen Texte; das Frontend übersetzt sie.
