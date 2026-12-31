# Projektüberblick und Funktionsumfang

Stand: 31.12.2026

## Überblick

Web-App für digitale Einkaufslisten, die in Echtzeit zwischen mehreren Personen synchronisiert wird. Wenn zwei Mitbewohner gleichzeitig Artikel hinzufügen, abhaken oder bearbeiten, sehen beide die Änderung sofort.

- **Zielgruppe:** Ich selbst, meine WG und weitere Nutzer, die die App frei nutzen dürfen. Keine Vermarktung, kein Bezahlmodell.
- **Plattformen:** Desktop-Browser und Smartphone, installierbar als PWA.
- **Kernversprechen:** Live-Synchronisation, die auch offline funktioniert und sich danach automatisch nachsynchronisiert.
- **Ich als Entwickler:** Ich will den Code verstehen und die Architektur kontrollieren. Ich habe gute Vue-Kenntnisse und erste Erfahrungen mit Go.

## Funktionsumfang

Die Hierarchie ist: Nutzer gehören zu Gruppen, Gruppen haben mehrere Listen, Listen enthalten Artikel. Rezepte (siehe unten) stehen daneben: Sie gehören einem Nutzer, nicht einer Gruppe.

**Begriffe:** In der Oberfläche heißt eine Gruppe **Haushalt** (englisch *household*), so wie im Design. Code, API, Datenbank und diese Dokumentation bleiben bei **Gruppe** (`group`).

**Accounts**

- Anmeldung ausschließlich über Google Login
- Profil mit Name und Avatar aus dem Google-Konto, Sprache (de/en) und Theme (hell/dunkel/System) einstellbar
- Account löschen ([ADR 0012](adr/0012-kontoloeschung.md)): Für jeden Haushalt, den der Nutzer besitzt und mit anderen teilt, wählt er einen Nachfolger, der Owner wird (vorgeschlagen: der älteste Admin, sonst das älteste Mitglied). Haushalte, die nur ihm gehören, werden samt Listen und Artikeln gelöscht, aus allen anderen tritt er aus. Seine Artikel, Aktivitäten und Einladungen in weiterbestehenden Haushalten bleiben als „Gelöschtes Konto“ erhalten. Seine Rezepte werden gelöscht, auch für alle, die sie sehen konnten oder gemerkt haben, auf Geräten ohne Verbindung erst mit deren nächster; Kopien, die andere davon gemacht haben, bleiben.

**Gruppen**

- Nutzer können Gruppen erstellen (z.B. "WG Kaiserstraße")
- Andere per Einladungslink beitreten lassen
- Rollen: Eine Gruppe hat genau einen Owner (wer sie anlegt), beliebig viele Admins und Members. Der Owner löscht die Gruppe und ernennt oder entlässt Admins; Admins laden per Einladungslink ein, benennen die Gruppe um und entfernen Members. Members nutzen die Listen und können austreten.
- Der Owner kann weder austreten noch die Rolle wechseln; er löscht die Gruppe, wenn er sie loswerden will. Eine Übergabe an einen gewählten Nachfolger gibt es beim Löschen des eigenen Kontos; eine allgemeine Übergabe in „Verwalten“ ist noch offen (#101).
- Gruppennamen haben höchstens 30 Zeichen; längere Anzeigen werden in der Oberfläche mit „…“ abgeschnitten.

**Listen**

- Mehrere Listen pro Gruppe (z.B. "Supermarkt", "Drogerie", "Baumarkt")
- Listen erstellen, umbenennen, archivieren, löschen
- Alle Mitglieder erstellen, benennen um und archivieren Listen; löschen (samt aller Artikel) dürfen nur Owner und Admins
- Eine Liste lässt sich nach Kategorien gruppieren, in der Reihenfolge durch den Laden. Das ist nur eine Ansicht auf dem eigenen Gerät; welche Kategorie ein Name hat, erkennt die App, und der Haushalt kann es für alle ändern ([ADR 0020](adr/0020-kategorien-aus-dem-namen.md)).
- Listennamen haben höchstens 50 Zeichen; doppelte Namen innerhalb einer Gruppe sind erlaubt

**Artikel**

- Pflichtfeld: Name
- Optional: Menge, Einheit (z.B. Stück, g, kg, ml, l, Packung), Notiz
- Abhaken und wieder zurücksetzen
- Bearbeiten und löschen
- Abgehakte Artikel sind optisch getrennt und können gesammelt entfernt werden
- Sichtbar, wer einen Artikel hinzugefügt und wer ihn abgehakt hat

**Rezepte** (seit v0.7.0 auf Production, „Merken“ und „Kopieren und anpassen“ seit v0.8.0, „Auf die Liste“ seit v0.9.0; Phase 9 der [Roadmap](roadmap.md), [ADR 0016](adr/0016-rezepte-neben-den-haushalten.md), [#285](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/285))

- Ein Rezept gehört dem Nutzer, der es anlegt (Autor), nicht einem Haushalt. Nur der Autor bearbeitet und löscht es.
- Sichtbarkeit pro Rezept: privat, für alle Haushalte des Autors (Vorauswahl) oder später öffentlich (nur geplant). „Meine Haushalte“ heißt alle Haushalte, in denen der Autor gerade Mitglied ist; wer keinen Haushalt mehr mit dem Autor teilt, sieht dessen Rezepte nicht mehr.
- Inhalt: Titel, Portionen, Zutaten mit Menge und Einheit, Schritte, freiwillig Beschreibung, eine Dauer, Quell-Link und eine Einordnung (Menüart, Ernährung, Schwierigkeit, Saison, Küche). Dazu ein freiwilliges Bild pro Rezept (seit v0.11.0, [ADR 0018](adr/0018-bilder-fuer-rezepte.md)).
- Fremde Rezepte merken oder als eigene Kopie übernehmen.
- Eine Sammlung aus eigenen, gemerkten und den Rezepten der Mitbewohner, mit Suchen, Sortieren und Filtern.
- „Auf die Liste“: Zutaten für eine gewählte Portionenzahl auf eine Einkaufsliste übernehmen; gleiche Artikel werden zusammengeführt.
- Speichern nur online. Ohne Netz sind die eigenen und die gemerkten Rezepte da, soweit sie auf dem Gerät liegen; gemerkte ohne Bild ([#652](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/652), noch nicht veröffentlicht). Was man schreibt, bleibt als Entwurf auf dem Gerät; keine Live-Synchronisation für Rezepte.
- Konto löschen löscht alle eigenen Rezepte (später auch die öffentlichen).
- Nur geplant (Phase B): öffentlicher Katalog „Entdecken“ mit Melden und Ausblenden.

Die Einordnung der Rezepte ist nicht dasselbe wie die Kategorien für Artikel ([#139](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/139)).

**Querschnitt**

- Live-Synchronisation aller Änderungen innerhalb einer Gruppe (Rezepte ausgenommen)
- Offline-Nutzung mit automatischer Nachsynchronisation
- Installierbar als PWA, responsiv für Smartphone und Desktop
- Mehrsprachig (Deutsch und Englisch zum Start)
- Hell- und Dunkelmodus

**Bewusst nicht im ersten Release:** Push-Benachrichtigungen, Kategorien, Sortieren per Drag & Drop, Autovervollständigung aus früheren Einkäufen, Rezepte, Anlass-Listen (Grillabend, Geburtstag, „wer bringt was mit“; nach den Rezepten). Diese Punkte stehen in der [Roadmap](roadmap.md).
