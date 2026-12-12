# Review PR #269: feat(settings): add account deletion dialog (#252 PR 2)

Reviewer: Claude Opus 5.5 (high). Basis: `gh pr diff 269` (bbfb862), `PLAN.md` (PR 2 + Risiken), `REQUIREMENTS.md`, `DESIGN_PLAN.md`, `design/`.

**Lokal geprüft:**
- `vitest` 2103/2103 grün, `type-check` und `lint` sauber.
- Browser: headless Chrome über CDP gegen Wegwerf-Postgres 18 (Port 55438, tmpfs) mit Seed-Daten, Desktop 1440 und Phone 390. Danach alles aufgeräumt, `deploy_pgdata` nicht angefasst.
  - Erfolgspfad: landet auf `/login?reason=account_deleted` mit der Pille. `mitbringsel.signedIn` und die nutzerbezogenen Keys sind weg, `locale`/`theme` bleiben, IndexedDB `meta` ist leer.
  - Escape (ohne Senden) schließt nur den Löschdialog, die Einstellungen bleiben offen.
  - `DELETE /me` per `Fetch.requestPaused` angehalten, um `locked` zu prüfen (siehe Fund 1).

## Fazit

**Merge nach Fixes.** Der Aufbau ist sauber: reine Funktionen in `services/accountDeletion.ts`, Composable nach dem Muster von `useLogout`, kleine Komponenten, `signOutLocally` ohne Verhaltensänderung für `logout`. Die Tests prüfen Verhalten mit `createFakeStores`, nicht die Implementierung.

Vor dem Merge fixen: 1–3 (je wenige Zeilen plus Test). Fund 4 (Design) im PR fixen oder als Issue verschieben: Entscheidung des Nutzers. 5–6 sind optional.

---

## Funde (nach Schwere)

### 1. [Mittel, im Browser bestätigt] Gesperrter Dialog schließt beim zweiten Escape während des Sendens

`frontend/src/components/base/BaseDialog.vue:52` (`@cancel="locked && $event.preventDefault()"`) und `:38` (`onClose`)

Chrome lässt `cancel` nur dann abbrechen, wenn seit dem letzten abgebrochenen `cancel` eine User-Aktivierung passiert ist (CloseWatcher-Missbrauchsschutz). Das erste Escape nach dem Klick auf „Endgültig löschen“ wird verhindert. Das zweite feuert `cancel` als nicht abbrechbar, und der Dialog schließt. `SettingsView.vue:99` beschreibt genau dieses Verhalten schon.

Gemessen (DELETE angehalten):
```
sending:                  {"dialogs":2, ...}
sending, after Escape 1:  {"dialogs":2, ...}
sending, after Escape 2:  {"dialogs":1, ...}   ← Löschdialog zu, Request läuft weiter
after failed request:     {"dialogs":1, ...}   ← Fehlermeldung unsichtbar
```

Folgen:
- `onClose` → `open=false` → `d.close()` → `reset()` mitten im Senden.
- Scheitert der Request, sieht der Nutzer keinen Fehler.
- Klappt er, springt die App später ohne sichtbaren Dialog zum Login.
- Der Nutzer kann den Dialog auch neu öffnen, während der alte Request noch läuft.

Der Unit-Test (`BaseDialog.spec.ts`, „keeps the dialog open on Escape“) prüft nur ein abbrechbares `cancel` und deckt den Fall nicht ab.

**Fix:** In `BaseDialog` den nativen `close` abfangen, solange `locked` gilt:
```ts
const props = withDefaults(defineProps<{ title: string; locked?: boolean }>(), { locked: false })

function onClose() {
  // Chrome closes on a second Escape even if cancel was prevented
  // (no user activation in between). A locked dialog opens again.
  if (props.locked) {
    dialog.value?.showModal()
    return
  }
  open.value = false
}
```
Dazu ein Test: `locked: true`, `dialog.element.close()` aufrufen → kein `update:open`, Dialog wieder `open`.

### 2. [Mittel] Nach einem 409 ohne erkannte Änderung fehlt der Hinweis ganz; `leave → transfer/delete` wird nicht erkannt

- `frontend/src/components/account-deletion/AccountDeletionDialog.vue:84`
- `frontend/src/services/accountDeletion.ts:99-119`

Der gelbe Kasten erscheint nur bei `changes.length > 0 || changedGroupIds.size > 0`. Den Schlüssel `accountDeletion.changes.generic` gibt es in de/en, er wird aber nirgends benutzt. Der Plan (2.1) verlangt: „leeres Ergebnis → generischer Text“.

Leer wird `diffPreview` u.a., wenn ein Haushalt von `leave` zu `transfer` oder `delete` wechselt. Das kann genau dieses Feature auslösen:
- **Zu `transfer`:** Ben (Gründer von „Familie“) löscht sein Konto und benennt Anna als Nachfolgerin. Annas „Du verlässt“ wird zu „Wer übernimmt …“, ihr `DELETE` bekommt 409. Folge: kein Hinweis, kein „Geändert“-Ring an der neuen Karte, das Bestätigungsfeld ist kommentarlos leer.
- **Zu `delete`:** Ist Anna danach allein, erscheint der Haushalt mit seinen Listen unter „Wird gelöscht“, ebenfalls ohne Markierung.

**Fix:**
- Im Composable merken, dass der letzte Reload aus einem 409 kam (z.B. `outdated = ref(false)`). Den Kasten dann immer zeigen, bei leerer `changes` mit `t('accountDeletion.changes.generic')`.
- In `diffPreview` `was.kind === 'leave'` behandeln:
  - `leave → delete` als `becameSolo` (der Text passt).
  - `leave → transfer` als neue Art, z.B. `becameOwner` („Du bist jetzt Gründer:in von „{group}“. Wähle, wer übernimmt.“, de + en). So landet die Gruppe in `changedGroupIds` und bekommt den Ring.
- Specs: beide Übergänge in `accountDeletion.spec.ts`, „409 mit leerem Diff zeigt generischen Text“ im Dialog-Spec.

### 3. [Niedrig–Mittel] CI-Bot-Fund `useAccountDeletion.ts:178`: bestätigt (Vertragsebene), mit echtem `localData` derzeit nicht erreichbar

- `frontend/src/stores/auth.ts:234-237`
- `frontend/src/composables/useAccountDeletion.ts:162-180`

Der Fund stimmt: `auth.deleteAccount` ist `await service.deleteMe(); await signOutLocally()`, und der `catch` in `submit()` fängt beides. Wirft das lokale Aufräumen, zeigt der Dialog „Dein Konto und deine Daten sind unverändert“, obwohl das Konto weg ist.

Heute kann das nicht passieren: `localData.clear()` läuft über `safely()` und schluckt Fehler, `clearUserLocalKeys()` und `marker.clear()` fangen ebenfalls ab. Der Vertrag von `LocalData.clear(): Promise<void>` erlaubt das Werfen aber.

Der Fall wäre zudem schlimmer, als der Bot schreibt: `signOutLocally` setzt `user = null` vor `await local.clear()`. Dadurch unmountet `<template v-if="auth.user">` in `AccountSettingsView` den Dialog, und `router.replace` läuft nie. Der Nutzer stünde auf einer leeren Einstellungsseite, ohne Hinweis und ohne Weiterleitung.

**Fix (im Store, weil nur er weiß, dass der Server schon gelöscht hat):**
```ts
async function deleteAccount(request: DeleteMeRequest) {
  await service.deleteMe(request)
  // The account is gone: a failed local cleanup must not look like a
  // failed deletion. Leftover device data is cleared by the next claim.
  try {
    await signOutLocally()
  } catch (err) {
    console.warn('account deletion: local cleanup failed', err)
  }
}
```
`local.claim()` des nächsten Nutzers leert die Daten-Stores bei anderer ID ohnehin. Spec in `auth.spec.ts`: `local.clear` rejected → `deleteAccount` resolved, `status === 'anonymous'`. Optional im Composable-Spec: „navigiert trotzdem zum Login“.

### 4. [Mittel, Design] Abweichungen von den Artboards

Vergleich: Screenshots (Seed-Daten) mit `profil-loeschen-desktop-bereit-hell.png`, `…-geaendert-hell.png`, `profil-loeschen-phone-ganz-hell.png`, `profil-login-geloescht-desktop-hell.png` und `KontoLoeschen.dc.html`/`LoginGeloescht.dc.html`. Texte, Reihenfolge, Breite, Bottom Sheet, Buttons und der grüne Rand stimmen. Es fehlt:

| Stelle | Design | PR |
|---|---|---|
| Folgen-Kasten (`DeletionConsequences.vue`) | rotes Warn-Icon im Kreis links vom Titel | kein Icon |
| Nachfolger-Karte (`SuccessorPicker.vue`) | Karte auf Seitenfarbe (`--color-bg`), grünes Haus-Icon im Kreis, Vorauswahl als weiße Innenzeile | weiße Karte mit Divider-Rand, kein Icon, keine Innenzeile |
| „Wird gelöscht“ (`DeletionGroupSummary.vue`) | Papierkorb-Icon im rosa Kreis | kein Icon |
| „Du verlässt“-Chips | Haus-Icon im Chip | kein Icon |
| Outbox-Hinweis (`AccountDeletionDialog.vue:124`) | weißer Kasten mit 2.5px-Tintenrand, Uhr im gelben Kreis | Fläche `--color-bg` ohne Rand, Uhr ohne Kreis |
| Änderungs-Hinweis (`:245`) | `background: T.page` (hellblau) + Rand, gelbes Sync-Icon im Kreis | volle `--color-accent-sun`-Fläche, kein Icon (auch `docs/design.md` sagt „gelb“) |
| Bestätigungsfeld | feine Trennlinie darüber | fehlt |
| Login-Pille (`LoginView.vue:118`, `LoginNotice.vue:131`) | **über** „Anmelden“, 44px hoch, Haken-Kreis 30px, Rand 2.5px | unter Untertitel, 40px, Kreis 24px, Rand `sm` |

Der Plan (2.5) sagt ausdrücklich „Pille … über „Anmelden““. Die Pille braucht dafür einen Platz vor dem `<h1>` (z.B. eigener Slot oder Rendering vor dem Kopf). Die übrigen Punkte sind reines CSS plus vorhandene Icons (`alert`, `home`, `trash`, `clock`, `retry`).

**Empfehlung:** im PR nachziehen (überschaubar, keine Logik), sonst als Issue „#252 Design-Feinschliff“ verschieben.

### 5. [Niedrig, a11y]

- **Fokus geht beim Senden verloren** (im Browser gemessen: `activeElement = BODY`). Alle Controls werden `disabled`, auch der fokussierte Submit-Button. Nach einem Fehler steht der Fokus nirgends, und der Nutzer muss neu ins Dialogfeld tabben. `role="alert"` meldet den Fehler zwar an. Fix: nach einem Fehler `confirm`-Button oder Fehlerzeile fokussieren, oder den Submit-Button beim Senden nur `aria-disabled` machen.
- **`SuccessorPicker.vue:62`:**
  - `aria-haspopup="true"` ist falsch: es geht kein Popup auf, die Karte klappt auf (Disclosure).
  - Nach dem Klick verschwindet der Button, und der Fokus fällt auf `body`.
  - Fix: `aria-haspopup` entfernen und nach dem Aufklappen das gewählte Radio fokussieren (`nextTick` + Ref).
- **Feste IDs** (`consequences-title`, `transfers-title`, `deletions-title`, `leaves-title`, `account-danger-title`): heute einmalig, aber `BaseDialog` nutzt `useId()`. Für Konsistenz ebenfalls `useId()`.

### 6. Nits

- `accountDeletion.transfers.choose` (de/en) wird nicht benutzt: entfernen oder als `aria-label` der Radioliste verwenden (wäre besser als `aria-describedby` auf jedem Radio).
- `LoginNotice.vue:147`: Haken-Farbe `--color-on-danger` auf `--color-success`. Funktioniert in beiden Themes nur zufällig. Lieber einen passenden Token (`--color-on-success` o.ä.) oder einen Kommentar.
- `sendFailed`-Text „Dein Konto und deine Daten sind unverändert“: Bei einem Netzwerkfehler nach dem Commit (Antwort verloren) stimmt das nicht. Der nächste Versuch endet dann mit `401` → „Sitzung abgelaufen“. Selten, akzeptabel; höchstens in ADR 0012 / `docs/auth.md` als Risiko erwähnen.
- `docs/conventions.md`: Die `locked`-Beschreibung hängt an der Zeile `BaseModal / BaseBottomSheet`. Passt, solange es keine eigene `BaseDialog`-Zeile gibt. Nach Fix 1 ergänzen: „schließt auch nicht über das zweite Escape“.

---

## Abgleich mit der Checkliste

1. **CI-Bot-Fund:** bestätigt, Fix siehe 3.
2. **Flow:**
   - Vorschau laden, Offline-Zustand mit Auto-Reload, Ladefehler mit „Nochmal“: korrekt.
   - Spät eintreffende Antworten werden über `loadRun` verworfen.
   - Doppelklick ist durch `canDelete` (nur `ready`) geschützt.
   - 409: Diff mit `mergeSelection`, Bestätigung geleert; Lücke siehe 2.
   - Erfolg: Logout-Aufräumen, Login mit Hinweis (im Browser geprüft).
   - 401 läuft über den zentralen Handler (`expireSession`).
   - Andere Tabs bekommen `401` → „Sitzung abgelaufen“, wie im Plan akzeptiert.
3. **Verschachtelter Dialog:**
   - Escape und Hintergrundklick schließen nur den oberen Dialog (im Browser bestätigt, `SettingsView.onCancel` prüft das Target).
   - `locked` blockiert auch den Hintergrundklick. Das ist richtig: Während des Sendens soll nichts schließen, und der Plan nennt den Hintergrund ausdrücklich.
   - Lücke beim zweiten Escape siehe 1.
   - Erster Fokus beim Öffnen: Schließen-Button (ok).
4. **Abweichungen laut PR-Text:** alle begründet.
   - Offline-Zustand steht so im Plan.
   - Die alte Vorschau bleibt nach einem gescheiterten Reload sichtbar, Löschen ist aber gesperrt (Phase `loadError`): sinnvoll.
   - `kind="success"` war im Plan als Option genannt; nur die Position weicht ab (4).
   - `apiDeleteJson` war im Plan vorgesehen, mit Test in `client.spec.ts`.
5. **Tests:**
   - Sinnvoll und verhaltensorientiert, `createFakeStores` wird genutzt.
   - Specs für `diffPreview`/`mergeSelection`/`toRequest` decken auch Kombinationen ab.
   - Es fehlen: lokales Aufräumen wirft (3), nativer `close` bei `locked` (1), 409 mit leerem Diff und `leave → transfer/delete` (2).
6. **Design:** siehe 4.
7. **i18n, a11y, Doku:**
   - i18n: de + en vollständig, Plural über `|` korrekt; zwei ungenutzte Schlüssel (2, 6).
   - a11y: siehe 5.
   - Doku: `docs/auth.md`, `docs/design.md`, `docs/conventions.md` aktualisiert und passend.

## Kurz für dich (Deutsch)

Solider PR, Tests und Checks sind grün, und der Erfolgspfad funktioniert im Browser. Drei Dinge sollten vor dem Merge noch rein:

1. **Escape-Lücke:** Während des Sendens schließt ein zweites Escape den „gesperrten“ Dialog (Chrome-Verhalten, im Browser nachgestellt). Fix: in `BaseDialog` bei `locked` sofort wieder `showModal()`.
2. **Konflikt-Hinweis:** Nach einem 409 erscheint kein Hinweis, wenn der Vergleich nichts findet. Das passiert z.B., wenn du durch die Kontolöschung eines anderen Gründer:in eines Haushalts wirst. Der generische Text existiert, wird aber nie gezeigt.
3. **CI-Bot-Fund:** Er stimmt, ist mit dem heutigen `localData` aber nicht auslösbar. Trotzdem im Store abfangen: Wenn der Server gelöscht hat, darf das lokale Aufräumen nicht als „nichts gelöscht“ erscheinen.

Dazu kommen sichtbare Design-Abweichungen (fehlende Icons, Kartenhintergründe, Login-Pille unter statt über „Anmelden“). Entscheide, ob die im PR nachgezogen werden oder als Issue kommen.
