# 0021: Rezept per Link übernehmen

Status: vorgeschlagen

Ob und wie der Import gebaut wird, entscheidet der Owner mit diesem ADR ([#653](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/653)). Bis dahin ist alles unter „Entscheidung“ ein Vorschlag.

## Kontext

Wer ein Rezept von einer Webseite übernimmt, kopiert heute Zutaten und Text einzeln. Die App liest die Zeilen (`services/ingredientLine.ts`), teilt den Text in Schritte ([#650](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/650), beim Schreiben dieses ADR noch offen als [#666](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/pull/666)) und merkt sich die Quelle ([#648](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/648)). Bequemer wäre: Link einfügen, prüfen, speichern.

Viele Rezeptseiten beschreiben ihre Rezepte in einem festen Format, damit [Google](https://developers.google.com/search/docs/appearance/structured-data/recipe) sie lesen kann: [`Recipe` von schema.org](https://schema.org/Recipe), meist als JSON-LD (JSON in einem `<script type="application/ld+json">`).

**Nachgesehen am 31.12.2026:** je eine Seite von 14 Rezeptseiten (9 deutschsprachige, 5 englische), von Hand gewählt, mit ehrlichem Namen und Pausen abgerufen.

| Was | Ergebnis |
| --- | --- |
| Seite erreichbar | 14 von 14, eine davon mit `404` (Rezept weg), also 13 Rezepte |
| `Recipe` als JSON-LD | 13 von 13, immer gültiges JSON; Microdata 0 |
| Wo es steht | allein 5, in `@graph` 6, in einer Liste 1, in `mainEntity` 1; auf einer Seite stehen drei `Recipe`, zwei davon ohne Zutaten |
| Schritte | `HowToStep` 8, reine Texte 3, mit `HowToSection` 2; auf einer Seite stehen Tipps (`HowToTip`) dazwischen |
| Portionen | überall da, aber gemischt: `"4"`, `8`, „Für 2 Personen“, „etwa 12 Stück“, „1 loaf“ |
| Gesamtdauer | 12 von 13, einmal nur Vorbereitung und Kochen einzeln |
| Schmutz im Text | HTML-Zeichen wie `&nbsp;` auf 5, HTML-Tags auf 2 Seiten |
| Größe | 148 bis 1089 KiB entpackt, 25 bis 145 KB übertragen; das JSON-LD beginnt bis zu 390 KiB tief |
| Zutaten mit dem heutigen Parser | alle 166 Zeilen gelesen, 145 mit Menge. 30 der 66 englischen nennen Maße, die die App nicht kennt (cup, ounce, pound). In 64 Zeilen stehen Klammern, die meist am Namen hängen bleiben |

**Was die Zahlen nicht sagen:** Seiten, deren `robots.txt` Agenten von Anthropic aussperrt, blieben außen vor, weil ein solcher Agent nachgesehen hat (17 von 34 gelesenen `robots.txt`). Darunter sind Chefkoch, Allrecipes und die BBC. Einen allgemeinen Abrufer sperrte für Rezepte keine der 34 aus. Abgerufen wurde von einem privaten Anschluss; ob die Seiten einem Server im Rechenzentrum ebenso antworten, ist offen. [Mealie](https://newreleases.io/project/github/mealie-recipes/mealie/release/v3.22.0), eine Rezept-App zum Selbstbetreiben, hat für Seiten, die Server sperren, eigens Umwege eingebaut.

**Was schon gilt:** Die [Roadmap](../roadmap.md) und das Konzept in [#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285) sehen den Import erst in Phase C vor, und das Konzept empfiehlt ihn nur für private Rezepte. Der Owner hat am 2026-12-30 nur das ADR vorgezogen. Nimmt er es an, muss die Roadmap mit.

## Zu entscheiden

| | Frage | Vorschlag | Sonst |
| --- | --- | --- | --- |
| E1 | Bauen? | ja, unser Server ruft die Seite ab | (b) beim Einfügen von Text bleiben; (c) nur den Seitenquelltext einfügen lassen |
| E2 | Was übernehmen? | alles außer dem Bild | (b) auch ohne den Zubereitungstext; (c) auch mit Bild |
| E3 | Wer sieht es zuerst? | „Privat“ ist vorausgewählt, „Haushalte“ bleibt wählbar | (b) „Haushalte“ wie bei jedem neuen Rezept (N3); (c) nur „Privat“ |
| E4 | Seiten, die nicht wollen? | `robots.txt` befolgen, offen sagen, wer wir sind, keine Sperre umgehen | (b) `robots.txt` nicht lesen |
| E5 | Zutaten auf die Schritte verteilen? | ja, mit der Regel aus #650 | (b) alle bleiben an Schritt 1 |
| E6 | Wann auf Production? | erst nach einem Blick eines Anwalts und mit [#97](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/97); auf Staging vorher | (b) mit dem nächsten Release |

E5 ist eine eigene Frage, weil der Owner das Zuordnen bisher nur für das Teilen eines **eingefügten** Textes erlaubt hat (2026-12-30, #285).

## Entscheidung

### Wer ruft die Seite ab

| Weg | iPhone | Android | Urteil |
| --- | --- | --- | --- |
| **Unser Server** | geht | geht | **Vorschlag.** Braucht Schutz (unten). Seiten, die Server sperren, gehen nicht |
| Browser des Nutzers | nein | nein | Der Browser gibt eine fremde Seite nur heraus, wenn sie es [per CORS erlaubt](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS). Rezeptseiten haben dafür keinen Grund (nicht gemessen) |
| Teilen-Menü des Handys | nein, [Safari kennt `share_target` nicht](https://bugs.webkit.org/show_bug.cgi?id=194593) | ja, mit [Chrome ab 76 und installierter App](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target) | Liefert nur den Link, nicht die Seite, ersetzt den Server also nicht. Später als Abkürzung für Android |
| Kurzbefehl, Lesezeichen mit Skript | [nur in Safari, mit erlaubten Skripten](https://support.apple.com/guide/shortcuts/use-the-run-javascript-on-webpage-action-apdb71a01d93/ios) | umständlich | Jeder müsste es selbst einrichten |
| Text einfügen | geht, auch offline | geht, auch offline | Gibt es schon. Bleibt der Ausweg, wenn der Link scheitert |

Ein fremder Dienst, der Seiten für uns liest, scheidet aus: Er erführe, was unsere Nutzer kochen.

### Ablauf

1. `POST /recipes/import` mit `{ "url": … }`, nur angemeldet. Der Server speichert **nichts** und hält auch keinen Cache. Er antwortet mit dem, was auf der Seite steht: Titel, Portionen, Dauer, Zutatenzeilen, Schritte mit ihrer Überschrift, Sprache der Seite, Adresse nach Weiterleitungen.
2. Der Client macht daraus einen Entwurf, wie ihn der Editor schon kennt. Gespeichert wird erst mit „Speichern“, über das bekannte `POST /recipes`.

**Der Server liest, der Client deutet.** Der Server sucht das `Recipe` und gibt nur bekannte Felder als reinen Text weiter. Die ganze Seite gibt er nie heraus, sonst wäre er ein offener Proxy. Zutaten, Mengen und Zuordnung versteht der Client, weil diese Regeln dort schon stehen und getestet sind; in Go wären sie ein zweites Mal zu pflegen.

### Schutz beim Abrufen

Wer eine Adresse vorgeben darf, kann den Server Dinge abrufen lassen, die nur er erreicht (SSRF, „Server-Side Request Forgery“). Genau das ist einem [anderen Rezept-Import schon passiert](https://osv.dev/vulnerability/CVE-2024-31991). Eine Liste erlaubter Seiten wäre am sichersten, ginge aber am Zweck vorbei. Also wird gesperrt, was intern ist, und alles eng begrenzt.

**Wo die Prüfung sitzt.** Den Namen auflösen, die Adresse prüfen und danach abrufen reicht nicht: Beim Abrufen wird der Name ein zweites Mal aufgelöst und kann dann auf eine interne Adresse zeigen ([OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html), „DNS rebinding“). Go hat dafür die richtige Stelle: [`net.Dialer`](https://pkg.go.dev/net#Dialer) baut Verbindungen auf und hat ein Feld `Control`. Das ist eine Funktion, die Go nach der Namensauflösung und direkt vor dem Verbinden aufruft, mit der echten IP-Adresse. Gibt sie einen Fehler zurück, kommt keine Verbindung zustande.

```go
dialer := &net.Dialer{
	// A function in a struct field: Go calls it for every single connection.
	Control: func(network, address string, _ syscall.RawConn) error {
		target, err := netip.ParseAddrPort(address) // the IP, never the name
		if err != nil {
			return err
		}
		return checkTarget(target)
	},
}
client := &http.Client{Timeout: fetchTimeout, Transport: &http.Transport{DialContext: dialer.DialContext}}
```

Weil jede Verbindung durch diese eine Stelle muss, gilt die Prüfung auch für Weiterleitungen, für jede von mehreren Adressen eines Namens und für Schreibweisen wie `http://2130706433/`.

| Gefahr | Regel |
| --- | --- |
| Interne Adressen (IPv4) | gesperrt ist, was [IANA](https://www.iana.org/assignments/iana-ipv4-special-registry/) als nicht öffentlich führt, dazu Multicast. Die Helfer der Standardbibliothek genügen nicht: `IsGlobalUnicast` hält auch `10.0.0.1` für öffentlich, `IsPrivate` übersieht zum Beispiel `100.64.0.0/10` |
| IPv6 | umgekehrt: erlaubt ist nur `2000::/3`, ohne die [Sonderbereiche](https://www.iana.org/assignments/iana-ipv6-special-registry/) darin (6to4, Teredo, Dokumentation). In IPv6 verpackte IPv4-Adressen werden vorher ausgepackt (`Unmap`) |
| Eigener Server | die eigene Domain und die eigenen öffentlichen Adressen, weil sie auf keiner Liste stehen |
| Adresse selbst | nur `http` und `https`, nur Port 80 und 443, kein `name:passwort@`, höchstens 2000 Zeichen |
| Weiterleitungen | höchstens 5, jede neu geprüft (`CheckRedirect`), nie von `https` zurück auf `http` |
| Umweg über einen Proxy | `Proxy` bleibt leer. Gos Standard-Client liest ihn aus Umgebungsvariablen, dann prüfte `Control` nur die Adresse des Proxys |
| Zeit | 10 Sekunden für alles zusammen, `robots.txt` eingeschlossen; der Client bricht erst nach 15 ab |
| Größe, gepackte Bomben | höchstens 3 MiB **entpackt**. Gos `http.Transport` entpackt gzip von selbst; `io.LimitReader` zählt danach. Gelesen wird ein Byte mehr als erlaubt, daran erkennt man „zu groß“ |
| Inhalt | nur `text/html` und XHTML in UTF-8. Skripte laufen nicht, Bilder und Rahmen werden nicht geladen, Cookies nicht behalten |
| Menge je Nutzer | 10 pro Minute und 60 pro Tag |
| Menge insgesamt | 5 gleichzeitig, sonst sofort `429` statt Warteschlange; je Zielseite 10 pro Minute, damit niemand über uns eine fremde Seite belästigt |
| Datenbank | Während des Abrufs ist keine Verbindung belegt ([Regel](../conventions.md#allgemeine-regeln)) |

**Ausprobiert** (Wegwerf-Programm, Go 1.27.5, lokal): 16 Schreibweisen interner Adressen, eine Weiterleitung nach innen und eine DNS-Antwort, die zwischen Prüfung und Verbindung wechselt, wurden alle an `Control` abgewiesen, ohne dass das Ziel etwas merkte. Von einer 1-GiB-Bombe (1 MB gepackt) las der Client 3 MiB in wenigen Millisekunden. Zu tief verschachteltes JSON lehnt Go selbst ab.

**Fehler nach außen** bleiben grob: Gesperrte Adresse, unbekannter Name, Zeitüberschreitung und Verbindungsfehler ergeben denselben Code. Sonst ließe sich mit dem Import ablesen, was es intern gibt.

| Code | Wann | Text in der App (Entwurf) |
| --- | --- | --- |
| `RECIPE_IMPORT_URL_INVALID` | keine Webadresse | „Das ist kein Link zu einer Webseite.“ (wie beim Feld „Quelle“) |
| `RECIPE_IMPORT_UNREACHABLE` | alles oben, `404`, `5xx`, zu groß | „Diese Seite ließ sich nicht öffnen.“ |
| `RECIPE_IMPORT_REFUSED` | `robots.txt`, `401`, `403`, `429` der Seite | „Diese Seite erlaubt das Übernehmen nicht.“ |
| `RECIPE_IMPORT_NOT_FOUND` | geöffnet, aber kein Rezept | „Auf dieser Seite steht kein Rezept, das die App lesen kann.“ |
| `RECIPE_IMPORT_DISABLED` | abgeschaltet | der Eingang ist dann gar nicht zu sehen |

**Log:** Ergebnis, Name der Zielseite, Dauer und Größe. Nicht der ganze Link und nicht der Nutzer, denn beides zusammen sagte, wer was kocht. Nur wenn die Adressprüfung oder ein Limit greift, steht die Nutzer-ID dabei.

### Rezept auslesen

- **Gelesen wird nur JSON-LD:** `Recipe` allein, in einer Liste, in `@graph` oder in einem anderen Objekt (`mainEntity`), auch wenn `@type` eine Liste ist. Bei mehreren zählt das erste mit Zutaten.
- **Microdata bleibt weg.** Keine der 13 Seiten brauchte sie, und nur dafür wäre ein richtiger HTML-Parser nötig.
- **Keine neue Dependency:** Ein `<script>` zu finden, schafft eine kleine eigene Funktion. Auf den 14 Seiten fand sie genau dasselbe wie `golang.org/x/net/html`. Dieses Paket steckt indirekt schon im Projekt; käme Microdata dazu, würde es zur Frage an den Owner.

| Feld | Regel |
| --- | --- |
| Name | ohne HTML; länger als 100 Zeichen wird gekürzt, die Karte sagt es |
| Portionen | die erste ganze Zahl von 1 bis 100 („4 to 6“ wird 4), sonst 4 wie bei jedem neuen Rezept, mit Hinweis |
| Dauer | `totalTime`, sonst Vorbereitung und Kochen zusammen; über 24 Stunden leer |
| Zutaten | jede Zeile durch `readIngredientLines`, mit dem Dezimalzeichen der Seite. „1 loaf“ und „2 cups flour“ bleiben unschön und werden von Hand korrigiert |
| Schritte | `HowToStep` und reine Texte; Tipps fallen weg. Die Überschrift eines Abschnitts steht vor dessen erstem Schritt. Ein einziger langer Text läuft durch `splitText` aus #650 |
| Zutat am Schritt | `assignByText` aus #650 (E5) |
| Quelle | der eingefügte Link |
| Nicht übernommen | Bild, Beschreibung, Einordnung, Nährwerte, Bewertungen, Name des Autors |

Zwischenüberschriften der Zutaten („Für den Teig“) kennt das Format nicht, sie gehen verloren. Was nicht in die Grenzen passt (100 Zutaten, 50 Schritte, 2000 Zeichen je Schritt), nennt die Karte; still abgeschnitten wird nichts.

### Was der Nutzer sieht

- **Eingang:** im neuen, noch leeren Rezept eine Zeile „Aus einem Link übernehmen“. Sobald etwas darin steht, ist sie weg; so überschreibt der Import nie eigene Arbeit. In gespeicherten Rezepten gibt es sie nicht.
- **Warten:** Spinner mit „Abbrechen“, höchstens 10 Sekunden.
- **Danach** ist der Entwurf offen, auf „Privat“ (E3; so beginnt heute schon „Kopieren und anpassen“). Oben steht eine Karte: „Übernommen von www.beispiel-rezepte.de. Bitte prüfen.“ und darunter, was fehlt oder unsicher ist: kein Bild, Portionen geschätzt, Zutaten ohne Menge. **Es ist immer ein Entwurf**, nie ein gespeichertes Rezept.
- **Fehler:** der Text aus der Tabelle oben und immer „Text einfügen“ als Ausweg. Der Link bleibt als Quelle stehen.
- **Offline:** Der Link lässt sich einfügen, der Knopf ist gesperrt und sagt, dass es Netz braucht. Nichts davon geht in die Outbox.

Das Design dafür fehlt noch und kommt vor der Oberfläche.

### Recht und Umgangsformen

**Keine Rechtsberatung.** Gelesen wurden Gesetze und Urteile, bewertet hat es kein Anwalt.

- **Zutaten und kurze Anweisungen** sind kaum geschützt, ausformulierte Texte können es sein: Es braucht eine „persönliche geistige Schöpfung“ ([§ 2 UrhG](https://www.gesetze-im-internet.de/urhg/__2.html)). Von 127 kopierten Rezepten ließ das OLG Hamburg nur zwei gelten (Urteil vom 02.05.2012, 5 U 144/09, hier nur [aus zweiter Hand](https://www.e-recht24.de/urheberrecht/8208-abmahnung-rezepte-kochbuch.html); der Volltext war nicht zu finden).
- **Fotos** sind so gut wie immer geschützt, auch einfache Schnappschüsse ([§ 72 UrhG](https://www.gesetze-im-internet.de/urhg/__72.html)). Deshalb kommt das Bild nicht mit.
- **Für sich selbst kopieren** ist erlaubt, auch durch einen anderen, wenn es nichts kostet ([§ 53 UrhG](https://www.gesetze-im-internet.de/urhg/__53.html)). Ob das einen Server deckt, der auf Zuruf kopiert, ist unsicher: Der EuGH hat es bei einem kommerziellen Dienst für Fernsehaufnahmen verneint ([C-265/16](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:62016CJ0265)). **Frage für den Anwalt.**
- **Im Haushalt teilen:** Solche Kopien darf man weder verbreiten noch öffentlich wiedergeben (§ 53 Abs. 6). Öffentlich ist es nicht, wenn alle persönlich verbunden sind ([§ 15 Abs. 3](https://www.gesetze-im-internet.de/urhg/__15.html)). Bei einer Familie liegt das nahe, bei einem Haushalt mit beliebigen Eingeladenen nicht unbedingt. Deshalb E3. **Frage für den Anwalt.**
- **Öffentliche Rezepte:** Ein übernommener Text gehört nicht ungeprüft in den Katalog. Ein Portal haftet wie für Eigenes, wenn es Rezepte vor dem Freischalten prüft und sich zu eigen macht ([BGH, I ZR 166/07](https://lexetius.com/2009,4442)). Heute ist „öffentlich“ gesperrt; die Regel gehört in ADR 0019. Bis dahin gibt nur eine gesetzte Quelle einen Hinweis, dass ein Text fremd sein kann.
- **Datenbankrecht:** Geschützt sind wesentliche Teile einer Sammlung und das planmäßige Abgreifen vieler kleiner ([§ 87b UrhG](https://www.gesetze-im-internet.de/urhg/__87b.html)). Rufen viele Nutzer je für sich kleine Teile ab, ohne sich abzusprechen, reicht das nicht ([BGH, I ZR 159/10](https://lexetius.com/2011,4335)). Eine Sammlung bei uns könnte anders zu beurteilen sein ([EuGH, C-762/19](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:62019CJ0762)). Deshalb: eine Seite je Tipp, kein Cache, kein Import ganzer Listen.
- **Bedingungen der Seiten:** Vier wurden gelesen ([Oetker](https://www.oetker.de/rechtshinweis), [Eat Smarter](https://eatsmarter.de/nutzungs-und-geschaeftsbedingungen), [Malteskitchen](https://www.malteskitchen.de/impressum/), [GuteKueche](https://www.gutekueche.at/agb)). Alle erlauben private Nutzung und behalten sich kommerzielle vor. Oetker untersagt außerdem automatisches Auslesen, im Absatz über das Trainieren von KI; ob das auch einen einzelnen Abruf meint, ist unklar. Sich darüber hinwegzusetzen, ist nach dem BGH allein noch nicht unlauter; eine technische Sperre zu überwinden, kann es sein ([I ZR 224/12](https://gesetze.co/urteile/I_ZR_224-12), Rn. 35 und 37). Deshalb umgehen wir nie eine Sperre.
- **`robots.txt`:** Die [Regeln](https://www.rfc-editor.org/rfc/rfc9309.txt) gelten für Crawler, die selbst Links folgen. Google befolgt sie bei Abrufen, die ein Nutzer auslöst, [in der Regel nicht](https://developers.google.com/crawling/docs/crawlers-fetchers/google-user-triggered-fetchers). Wir müssten es also wohl nicht. Der Vorschlag ist trotzdem, sie zu befolgen: Keine der 34 gelesenen sperrte allgemeine Abrufer aus, es kostet also fast nichts und zeigt guten Willen.
- **Unser Name:** Der Abruf nennt die App und die Adresse einer Seite, die ihn erklärt und sagt, wie man ihn aussperrt. Er gibt sich nie als Browser aus und sagt nichts über den Nutzer.

### Abschalten

`RECIPE_IMPORT_ENABLED` in der `.env`, ohne Angabe aus (in der Entwicklung an). `GET /me` meldet es unter `features`, der Client zeigt den Eingang nur dann. Abschalten heißt: Wert ändern, Backend neu starten, kein neues Release.

### Verworfene Alternativen

- **Nur beim Einfügen bleiben (E1 b):** kostet nichts und hat kein Risiko, bleibt aber bei jedem Rezept Handarbeit. Sinnvoll, wenn der Anwalt abrät.
- **Seitenquelltext einfügen lassen (E1 c):** kein Abruf, kein SSRF. Am Handy kommt man an den Quelltext aber kaum heran.
- **Nur Zutaten und Dauer, ohne Text (E2 b):** rechtlich am sichersten, doch gekocht wird dann wieder auf der fremden Seite.
- **Eigener Container nur für Abrufe,** ohne Weg zur Datenbank: eine zweite Schutzschicht, falls die Prüfung in Go eine Lücke hat. Dafür ein Dienst mehr mit eigener Schnittstelle, Deployment und Überwachung. Erst sinnvoll, wenn die App für alle offen ist.
- **Browser im Server** für Seiten, die ihr Rezept erst per Skript aufbauen: viel Speicher und eine große Angriffsfläche. Keine der 13 Seiten brauchte es.
- **Eine KI liest beliebige Seiten:** laufende Kosten, ein weiterer Empfänger der Daten, erfundene Mengen fallen kaum auf.
- **Rezept direkt speichern:** Fehler beim Lesen stünden unbemerkt im Rezept und auf der Einkaufsliste.

## Konsequenzen

- **Neu:** Das Backend ruft zum ersten Mal Adressen ab, die Nutzer vorgeben. Bisher spricht es nach außen nur mit Google. Jede Änderung an dieser Stelle braucht die Tests aus der Schutz-Tabelle.
- **Kein Schema, keine Migration.** Vertrag: eine Route, fünf Fehlercodes, ein Feld in `Features`. Alte Apps merken nichts, ein Rollback ist folgenlos.
- **Kosten:** kein neuer Dienst, etwa 0,15 MB je Import, im schlimmsten Fall 5 × 3 MiB Seiten gleichzeitig im Speicher, dazu das Auslesen.
- **Pflege:** Seiten ändern sich oder sperren uns, dann sinkt die Trefferquote. Im Log sieht man es am Anteil von `NOT_FOUND` und `REFUSED`. Eine Zusage „geht mit Seite X“ gibt es nicht.
- **Beschwerden:** Missbraucht jemand den Import, trifft es die Adresse unseres Servers, von der auch alles andere kommt. Dagegen stehen die Limits, die Erklärseite und der Schalter.
- **Datenschutz:** Die fremde Seite sieht unseren Server, nicht den Nutzer. Dass wir auf Wunsch fremde Seiten abrufen, gehört in die Datenschutzerklärung (#97).
- **Testen ohne Netz:** Die CI ruft nie echte Seiten ab. Die Beispiele für Tests sind selbst geschrieben, denn fremde Rezepte gehören nicht ins öffentliche Repository.

## Noch zu prüfen

- Ob die Seiten auch einem Server im Rechenzentrum antworten, und die großen Seiten, die hier außen vor blieben. Das zeigt ein Versuch auf Staging, **bevor** die Oberfläche gebaut wird: Sperren uns die meisten, lohnt der Rest nicht.
- Ob das Backend auf dem Server IPv6 nach außen hat; ohne geht der Abruf nur über IPv4.
- Android-Tastaturen und Safari beim Einfügen des Links.
