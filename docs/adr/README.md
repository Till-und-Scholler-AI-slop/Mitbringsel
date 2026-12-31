# Architecture Decision Records

Wichtige Entscheidungen werden hier als kurzer ADR festgehalten: Kontext, Entscheidung, Konsequenzen.

Dateiname: `NNNN-kurzer-titel.md` (fortlaufend nummeriert, z.B. `0001-lww-pro-feld.md`).

Vorlage:

```markdown
# NNNN: Titel

Status: vorgeschlagen | akzeptiert | ersetzt durch NNNN

## Kontext

## Entscheidung

## Konsequenzen
```

## Übersicht

- [0001](0001-staging-und-production.md): Staging und Production
- [0002](0002-openapi-als-api-vertrag.md): OpenAPI als API-Vertrag
- [0003](0003-eigenes-css-mit-tokens.md): Eigenes CSS mit Design-Tokens statt Tailwind
- [0004](0004-lww-pro-feld.md): Last Write Wins pro Feld statt pro Artikel
- [0005](0005-live-sync-phase-5.md): Live-Sync in Phase 5: REST schreibt, WebSocket verteilt
- [0006](0006-offline-phase-6.md): Offline in Phase 6: Outbox über REST, Neuladen statt Delta
- [0007](0007-github-projects-statt-todo.md): Offene Punkte als GitHub-Issues statt in `todo.md`
- [0008](0008-grosse-bildschirme.md): Große Bildschirme: Kontextspalte, Aktivität auf dem Server, Verschieben per `listId`
- [0009](0009-production-unter-tuolino-de.md): Production unter `tuolino.de`
- [0010](0010-offsite-backups-und-alerting.md): Off-Site-Backups und Backup-Alerting
- [0011](0011-profil-einstellungen.md): Profil-Einstellungen: lokal zuerst, `PATCH /me` nachgesendet
- [0012](0012-kontoloeschung.md): Konto löschen: echte Löschung mit Nachfolger-Ownern
- [0013](0013-artikel-autovervollstaendigung.md): Artikel-Autovervollständigung aus der Haushalts-Historie
- [0014](0014-sortieren-fractional-indexing.md): Sortieren per Drag & Drop: gemeinsame Reihenfolge mit Fractional Indexing
- [0015](0015-eigener-anzeigename.md): Eigener Anzeigename, an das Konto gebunden
- [0016](0016-rezepte-neben-den-haushalten.md): Rezepte neben den Haushalten
- [0017](0017-auf-die-liste.md): „Auf die Liste“: Zutaten eines Rezepts in einem Stapel
- [0018](0018-bilder-fuer-rezepte.md): Bilder für Rezepte
- [0020](0020-kategorien-aus-dem-namen.md): Kategorien aus dem Namen, Zuordnungen in der Historie (0019 ist für den öffentlichen Rezept-Katalog vorgemerkt)
- [0021](0021-rezept-per-link.md): Rezept per Link übernehmen (vorgeschlagen)
