# Deployment und CI/CD

Die App läuft auf einem VPS mit Docker Compose in zwei Umgebungen: Staging und Production (siehe [ADR 0001](adr/0001-staging-und-production.md) und [ADR 0009](adr/0009-production-unter-tuolino-de.md)). GitHub Actions testet jeden Pull Request, deployt `main` automatisch auf Staging und einen veröffentlichten GitHub Release auf Production.

## Umgebungen

| | Staging | Production |
| --- | --- | --- |
| Domain | `mitbringsel-dev.tinowolter.com` | `tuolino.de` (`www.tuolino.de` leitet dorthin um) |
| Compose-Projekt | `mitbringsel-staging` | `tuolino-prod` |
| Datenbank (User und Name) | `mitbringsel` | `tuolino` |
| Auslöser | Push auf `main` (nach grüner CI) | Veröffentlichter GitHub Release `vX.Y.Z` |
| Image-Tag | Commit-SHA | Commit-SHA und Version (deployt wird per SHA) |
| `APP_ENV` (fest in den Compose-Dateien, nicht in der `.env`) | `staging` | `production` |
| Zugriff | Authelia (Traefik-ForwardAuth), dann Google-Login | Google-Login, vorerst nur für die Testnutzer der OAuth-App |
| Backups | keine | täglich um 03:00 UTC (lokal) und 03:30 UTC (Off-Site), 14 Tage (siehe [Backups](#backups)) |

Production-Images werden nie neu gebaut: Ein Release taggt das Image, das vorher auf Staging lief, zusätzlich mit der Version ("build once, promote"). Deshalb heißen die Images in beiden Umgebungen `mitbringsel-backend` und `mitbringsel-web`; Staging und die Images bekommen den neuen Namen erst mit [#195](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/195).

## Container

Je Umgebung ein Compose-Projekt (`mitbringsel-staging`, `tuolino-prod`) mit eigenem `web`, `backend` und `db`. Davor steht der auf dem VPS bereits laufende **Traefik**; er gehört nicht zu diesem Repo. `web` und `backend` hängen an Traefiks Docker-Netzwerk, das Routing steht als Labels in den Compose-Dateien:

- `Host(<domain>) && PathPrefix(/api)` → `backend` (REST und WebSocket)
- `Host(<domain>)` → `web`
- Staging zusätzlich mit der Authelia-ForwardAuth-Middleware; Manifest und Icons sind in Authelia per `bypass` ausgenommen.

Netzwerkname, Entrypoint, Cert-Resolver und Middleware-Name kommen aus der `.env`, weil sie von der Traefik-Konfiguration des Servers abhängen.

Der WebSocket (`/api/v1/ws`) braucht keine eigenen Labels: Traefik reicht den Upgrade am `/api`-Router durch. Das Timeout des Entrypoints (`respondingTimeouts.readTimeout`, bei Traefik v3 standardmäßig 60 Sekunden) kappt den WebSocket nicht: Auf Staging geprüft (November 2026), eine Verbindung bleibt mit den `ping`-Nachrichten über 3 Minuten offen. Im Backend darf eine Middleware, die den `ResponseWriter` umhüllt, den Upgrade nicht verbauen: Ein solcher Wrapper muss `Unwrap()` (oder `Hijack`) anbieten, sonst scheitert der Upgrade mit `501`.

### Compose-Dateien

Im Repo unter `deploy/`:

| Datei | Inhalt |
| --- | --- |
| `docker-compose.yml` | Basis für beide Umgebungen: `web`, `backend`, `db`, Traefik-Labels, Healthchecks |
| `docker-compose.staging.yml` | Nur der Unterschied für Staging: Authelia-Middleware an beiden Routern |
| `docker-compose.production.yml` | Nur der Unterschied für Production: Weiterleitung von `www.<domain>` auf `<domain>`, Services `backup` und `backup-offsite` (siehe [Backups](#backups)) |
| `.env.example` | Vorlage für die `.env` auf dem Server, Werte für Staging, Abweichungen für Production als Kommentar |
| `deploy.sh` | Läuft beim Deployment auf dem Server: Dateien installieren, Images ziehen, starten, bei Fehler zurückrollen |
| `docker-compose.dev.yml` | Nur lokale Entwicklung (Postgres), kommt nie auf den Server |
| `check-deploy.sh` | Probiert `deploy.sh` ohne Server aus (CI und von Hand), kommt nie auf den Server |
| `check-backup.sh`, `docker-compose.check.yml` | Prüfen Volume, Sicherung, Warnung vor voller Platte und Restore mit einem lokalen `restic`-Repository (CI und von Hand), kommen nie auf den Server |

Auf dem VPS liegt je Umgebung ein Ordner (der Pfad steht als `DEPLOY_DIR` im GitHub Environment). Der Deploy-Workflow kopiert die Compose-Dateien aus dem deployten Commit dorthin und überschreibt sie dabei; auf dem Server wird nur die `.env` von Hand gepflegt.

```
/opt/personal-projects/slop/
├── mitbringsel/staging/   docker-compose.yml, docker-compose.staging.yml, .env, previous/
└── tuolino/prod/          docker-compose.yml, docker-compose.production.yml, .env, previous/, backups/
```

`previous/` hält die Compose-Dateien des vorherigen Deployments für den automatischen Rollback.

`COMPOSE_PROJECT_NAME` und `COMPOSE_FILE` stehen in der `.env`, deshalb reicht in beiden Ordnern ein schlichtes `docker compose up -d --wait`.

- **Eindeutige Namen:** Traefik-Router und -Services tragen den Projektnamen (`mitbringsel-staging-api`, `tuolino-prod-api`), weil beide Umgebungen am selben Traefik hängen. Die Datenbank ist über den Alias `<projekt>-db` erreichbar statt über `db`, weil im gemeinsamen `proxy`-Netz andere Projekte ebenfalls einen `db`-Container haben können.
- **Netze:** `db` hängt nur am projekteigenen Netz `internal` (`internal: true`, also auch ohne Internetzugang). `backend` hängt an `internal` und `proxy`, `web` nur an `proxy`.
- **Volumes:** `pgdata` (Datenbank) und `recipe-images` (Bilder von Rezepten, [ADR 0018](adr/0018-bilder-fuer-rezepte.md)), je Umgebung eigene. Docker legt sie beim ersten Start an. `recipe-images` hängt im `backend` unter `/data/images` (`IMAGE_DIR`, fest in `docker-compose.yml`). Kann das Backend dort nicht schreiben, startet es nicht, und `deploy.sh` rollt zurück. Der Ordner liegt mit dem Besitzer `nonroot` schon im Image: Ein leeres Volume übernimmt ihn von dort, sonst gehörte es `root`, und das Backend dürfte nicht schreiben. Deployment, Rollback und `--remove-orphans` lassen Volumes stehen; `docker compose down -v` löscht beide.
- **Volle Platte:** Sind auf der Platte mit `recipe-images` weniger als 5 GiB frei, nimmt das Backend keine neuen Bilder mehr an (`507`), damit der Datenbank Platz bleibt; alles andere geht weiter. Der Wert steht als `IMAGE_MIN_FREE_GIB` in der `.env` und ist freiwillig, `0` schaltet die Sperre ab. Im Log steht dann höchstens einmal pro Stunde `the disk is nearly full`. Ist die Platte ganz voll, stehen Staging und Production beide still, denn sie liegen auf demselben Server. Zuerst scheitern nur einzelne Schreibvorgänge. Muss das Transaktionsprotokoll (WAL) wachsen, beendet sich PostgreSQL ganz und startet in einer Schleife neu; auch Lesen geht dann nicht mehr (ausprobiert mit PostgreSQL 18, nach dem Freiräumen war die Datenbank ohne Verlust wieder da). Das Backend kann nicht neu starten, weil es beim Start eine Testdatei in `recipe-images` schreibt, deshalb hilft auch der Rollback nicht. Production [warnt vorher](#warnung-vor-voller-platte), dann heißt es [Platz schaffen](#platz-schaffen).
- **Härtung:** `backend` und `web` laufen mit schreibgeschütztem Dateisystem (`backend` schreibt nur in sein Volume, `web` hat `tmpfs` für `/tmp`), ohne Linux-Capabilities und mit `no-new-privileges`.
- **Logs** werden rotiert (3 × 10 MB je Container).
- **Pflichtwerte** sind mit `${VAR:?…}` markiert: Fehlt einer in der `.env`, verweigert Compose den Start mit einer klaren Meldung.

| Service | Image | Aufgabe |
| --- | --- | --- |
| `web` | eigenes Multi-Stage-Image (`frontend/Dockerfile`): Node baut das Frontend, `nginx-unprivileged` liefert es als Non-Root-User aus | Liefert die statischen Frontend-Dateien aus |
| `backend` | eigenes Multi-Stage-Image (`backend/Dockerfile`): statisches Go-Binary in `distroless/static:nonroot` | REST, WebSocket, Migrationen beim Start |
| `db` | offizielles PostgreSQL-Image | Datenbank mit eigenem persistentem Volume, nicht nach außen erreichbar |

- Das Frontend wird in der CI gebaut und als statische Dateien in das `web`-Image kopiert.
- Konfiguration nur über Umgebungsvariablen und je Umgebung eine `.env` auf dem Server, die nie ins Repo kommt. Eine `.env.example` dokumentiert alle Variablen.
- Healthcheck-Endpunkt `GET /api/v1/health` für Compose und das Deployment. Das distroless-Image hat kein `curl`, deshalb prüft der Container sich mit `/server -healthcheck` selbst; der Befehl ruft den Endpunkt auf und endet mit Exit-Code 0 oder 1. Beide Images bringen ihren `HEALTHCHECK` mit, sodass `docker compose up --wait` erst bei gesunden Containern zurückkehrt.
- nginx im `web`-Image: `503` für `/api` (siehe [Während eines Deployments](#während-eines-deployments)), SPA-Fallback auf `index.html` für Deep-Links, gehashte Dateien unter `/assets/` mit `Cache-Control: immutable`, alles andere mit `no-cache` (wichtig für den späteren Service Worker), gzip.
- `make docker-build` baut beide Images lokal (Tag `dev`, änderbar per `IMAGE_TAG`).
- Tägliches Backup der Production-Datenbank per `pg_dump` mit Aufbewahrung von 14 Tagen (siehe [Backups](#backups)).
- Für lokale Entwicklung gibt es eine eigene `docker-compose.dev.yml` (nur Postgres) und ein `Makefile` mit `make dev`, `make test`, `make seed`, `make migrate`, `make docker-build`. Der Seed-Befehl (`backend/cmd/seed`) ist nicht im Backend-Image, weil das Dockerfile nur `./cmd/server` baut; auf Staging und Production lässt er sich damit nicht starten.

## CI/CD mit GitHub Actions

1. **Bei jedem Pull Request und Push auf `main`** (Workflow `.github/workflows/ci.yml`, auch manuell startbar): Lint (`golangci-lint`, ESLint, Prettier), Typprüfung (`vue-tsc`), Backend-Tests mit Postgres über `testcontainers-go`, Frontend-Tests, Build beider Teile. Dazu `docker compose config` für Staging und Production mit `deploy/.env.example`, `deploy/check-deploy.sh` (siehe [Deployment-Ablauf](#deployment-ablauf)) und `deploy/check-backup.sh` mit dem frisch gebauten Backend-Image (siehe [Backups](#backups)), alles im Job `deploy-config`, und ein Build beider Container-Images ohne Push (Job `images`), damit kaputte Compose-Dateien oder Dockerfiles schon im PR auffallen. Feature-Branches ohne PR laufen nicht, damit ein PR nicht doppelt geprüft wird. Lokal entsprechen dem `make lint`, `make test`, `make frontend-lint`, `make frontend-test` und `make frontend-build`.
2. **Push auf `main`, CI grün:** Der Job `images` läuft erst nach den Backend- und Frontend-Jobs und pusht `ghcr.io/till-und-scholler-ai-slop/mitbringsel-backend` und `…-web`, getaggt mit dem vollen Commit-SHA (kein `latest`). Nur dieser Job hat `packages: write`; angemeldet wird mit dem automatischen `GITHUB_TOKEN`. Der Layer-Cache liegt im GitHub-Actions-Cache (je Image ein eigener Bereich), sodass unveränderte Abhängigkeiten nicht neu gebaut werden. Die Images sind privat, obwohl das Repo öffentlich ist: Ihre Sichtbarkeit wird in den Package-Settings von GHCR festgelegt, nicht vom Repo übernommen.
3. **Deploy Staging:** Der Job `deploy-staging` läuft nach `images` und `deploy-config` und ruft den wiederverwendbaren Workflow `.github/workflows/deploy.yml` auf (siehe [Deployment-Ablauf](#deployment-ablauf)). Läufe auf `main` werden nicht abgebrochen, damit kein Deployment mittendrin stoppt; bei PRs bricht ein neuer Push den alten Lauf weiterhin ab.
4. **GitHub Release veröffentlicht** (Workflow `.github/workflows/release.yml`): Der Job `promote` prüft, dass der Tag die Form `vX.Y.Z` hat, zu einem veröffentlichten Release gehört (kein Entwurf, kein Pre-Release), sein Commit auf `main` liegt (nur dafür gibt es Images) und die Version in `frontend/package.json` zur Release-Version `vX.Y.Z` passt. Dann bekommen beide Images zusätzlich den Versions-Tag, per `docker buildx imagetools create`: Das schreibt nur einen weiteren Tag auf das vorhandene Image in GHCR, gebaut wird nichts. Nur dieser Job hat `packages: write`. Danach ruft `deploy-production` den Workflow `deploy.yml` mit `production` und dem Commit-SHA auf, also mit genau dem Image, das auf Staging lief. Releases laufen nacheinander, keiner wird mittendrin abgebrochen.
5. **E2E-Tests** laufen zunächst nur nightly oder manuell, um die Pipeline schnell zu halten.

Jeder Job hat ein `timeout-minutes` von etwa dem Dreifachen seiner üblichen Dauer (Deploy großzügiger mit 15 Minuten, weil ein abgebrochenes Deployment schlimmer ist als Warten), damit ein hängender Schritt nach Minuten rot wird statt erst nach GitHubs Standard von 6 Stunden.

**KI-Review** (Workflow `.github/workflows/claude-review.yml`): Claude Code prüft einen PR, sobald er geöffnet oder als fertig markiert wird, und kommentiert Funde inline auf Deutsch, mit einer Zusammenfassung am Ende. Ein erneutes Review fordert man mit dem Label `claude-review` an; der Workflow entfernt es danach wieder. Übersprungen werden Drafts, PRs aus Forks und PRs, die nur `docs/` ändern (außer per Label). Das Review ist nur beratend, kein Pflicht-Check. Es läuft mit Sonnet über das Claude-Pro-Abo eines Maintainers (Repo-Secret `CLAUDE_CODE_OAUTH_TOKEN`, erzeugt mit `claude setup-token`) und verbraucht dessen Kontingent; deshalb nicht bei jedem Push. Die Kommentare schreibt die Claude-GitHub-App, die für die Organisation installiert sein muss. Was geprüft wird, steht im Prompt des Workflows: Korrektheit, Sicherheit, Sync-Reihenfolgen und Abweichungen von `AGENTS.md` und `docs/`, nicht was die CI schon prüft.

**Schutz von `main`** (Ruleset `protection`, eine Einstellung auf GitHub, keine Datei im Repo): Änderungen kommen nur per PR mit Squash-Merge auf `main`, Force-Push und Löschen sind gesperrt. Pflicht-Checks sind die CI-Jobs `Backend`, `Frontend`, `Deploy config`, `Image (backend)` und `Image (web)`, und zwar von GitHub Actions; der Branch muss dafür nicht auf dem neuesten Stand von `main` sein. Approves sind auf 0 gestellt, weil derzeit nur eine Person am Projekt entwickelt und sich selbst nicht approven kann; arbeitet eine zweite Person mit, wieder auf 1 stellen. Umgehen dürfen die Regeln nur Admins (Bypass), etwa im Notfall. Wird ein CI-Job umbenannt, muss das Ruleset mitgeändert werden, sonst wartet jeder PR auf einen Check, den es nicht mehr gibt.

Secrets liegen ausschließlich in den GitHub Environments `staging` und `production` (SSH-Key), im Repo-Secret `CLAUDE_CODE_OAUTH_TOKEN` (KI-Review) und in der `.env` auf dem Server (Datenbank-Passwort, Google-Client-ID und -Secret je Umgebung, siehe [Authentifizierung](auth.md#einrichtung)).

## Deployment-Ablauf

`.github/workflows/deploy.yml` bekommt Umgebung und Image-Tag (voller Commit-SHA) und läuft im gleichnamigen GitHub Environment:

1. Eingaben prüfen: Tag muss ein voller SHA sein, `DEPLOY_DIR` ein gültiger Pfad.
2. Checkout genau dieses Commits, damit Compose-Dateien und `deploy.sh` zu den Images passen.
3. SSH einrichten: Host, privater Key und gepinnter Host-Key aus den Secrets, `StrictHostKeyChecking yes`. Keine fremden SSH-Actions.
4. `docker-compose.yml`, die Override-Datei der Umgebung (falls vorhanden) und `deploy.sh` per `scp` nach `<DEPLOY_DIR>/incoming/`.
5. Per `ssh` `deploy.sh <tag>` ausführen. Das `GITHUB_TOKEN` des Jobs (nur `packages: read`, läuft mit dem Job ab) geht per stdin mit.

`deploy.sh` auf dem Server:

- bricht ab, bevor es etwas ändert, wenn auf der Platte des Ordners oder der von Docker weniger als 2 GiB frei sind: Läuft sie mittendrin voll, scheitert auch das Zurückrollen. Das gilt auch, wenn man von Hand auf eine ältere Version zurückgeht, deren `deploy.sh` die Prüfung schon enthält. Lässt sich der Platz nicht lesen, warnt es nur,
- meldet sich mit einer temporären Docker-Konfiguration bei GHCR an, sodass kein Token liegen bleibt und Logins anderer Projekte desselben Users unberührt bleiben,
- sichert die aktiven Compose-Dateien nach `previous/` und merkt sich das bisherige `IMAGE_TAG`,
- installiert die neuen Dateien, setzt `IMAGE_TAG` in der `.env`, zieht nur `backend` und `web` (PostgreSQL wird bewusst nicht bei jedem Deployment aktualisiert, weil das die Datenbank neu startet),
- startet mit `docker compose up --wait` und wartet bis zu 120 Sekunden auf gesunde Container,
- stellt bei einem Fehler Compose-Dateien und Tag wieder her, startet den alten Stand und beendet sich mit Fehler (der Job wird rot); die letzten Log-Zeilen von `backend` und `web` stehen im Job-Log,
- entfernt nach Erfolg alle Mitbringsel-Images, die kein Container mehr nutzt (Filter auf das Label `org.opencontainers.image.source`; Images anderer Projekte bleiben unberührt). Sobald alle Container gesund sind, gilt das Deployment als gelungen: Scheitert danach das Aufräumen oder die Ausgabe von `docker compose ps`, steht nur eine Warnung im Job-Log, und der Job bleibt grün. Die alten Images entfernt dann das nächste Deployment.

**Prüfen ohne Server:** `deploy/check-deploy.sh` führt `deploy.sh` in Wegwerf-Containern ohne Netzwerk aus, je Fall einer und alle gleichzeitig, mit einem Ersatz für `docker` und Platten im Arbeitsspeicher. Es prüft, welche Dateien und welcher Tag danach daliegen: genug Platz, zu wenig auf der Platte des Ordners oder der von Docker (nichts geändert), Platz nicht lesbar (nur eine Warnung), `ps` oder das Aufräumen scheitert nach dem Start (nur eine Warnung), `pull` oder `up` scheitert (alter Stand wieder da, auch wenn danach `ps` oder `logs` scheitert) und auch das Zurückrollen scheitert. Es läuft in der CI und von Hand in wenigen Sekunden. Echte Images, Healthchecks, die Anmeldung bei GHCR und SSH prüft es nicht; das tut erst das Deployment auf Staging.

### Während eines Deployments

Compose ersetzt `backend` und `web` durch neue Container. Traefik kennt eine Route nur, solange ihr Container läuft und gesund ist. Einige Sekunden lang antwortet deshalb nicht das Backend auf `/api`:

| Zustand | Wer antwortet | Antwort auf `/api` |
| --- | --- | --- |
| `backend` und `web` fehlen | Traefik (keine Route) | `404`, reiner Text |
| `web` läuft, `backend` fehlt oder ist noch nicht gesund | nginx | `503`, HTML (`frontend/nginx.conf`) |

Beides hat keinen Fehlercode der API. Daran erkennt die Outbox, dass das Backend die Änderung nie gesehen hat, und sendet sie erneut (siehe [Offline](sync/offline.md)). Das `503` hilft zusätzlich App-Versionen, die das noch nicht können; das `404` von Traefik verwirft bei ihnen weiterhin Änderungen. Ein `Retry-After` schickt nginx bewusst nicht: Alle Geräte kämen sonst gleichzeitig zurück.

Prüfen lässt sich das lokal mit `deploy/docker-compose.yml` hinter einem eigenen Traefik oder nur für nginx:

```sh
docker run --rm -d --name nginx-api-check -p 127.0.0.1:18080:8080 \
  -v "$PWD/frontend/nginx.conf:/etc/nginx/conf.d/default.conf:ro" nginxinc/nginx-unprivileged:1.30-alpine
curl -i -X POST http://127.0.0.1:18080/api/v1/me   # 503
curl -i http://127.0.0.1:18080/lists/123           # 200, index.html (SPA fallback)
docker stop nginx-api-check
```

**Migrationen werden nicht zurückgerollt.** Nach einem fehlgeschlagenen Deployment läuft das alte Backend gegen das bereits migrierte Schema. Migrationen müssen deshalb abwärtskompatibel sein (siehe [Konventionen](conventions.md)).

**Staging manuell deployen oder zurückrollen:** Im Tab *Actions* den Workflow *Deploy* starten, Umgebung `staging` wählen und den vollen SHA eines Commits auf `main` angeben. Die Images aller Commits auf `main` liegen in GHCR.

**Production zurückrollen:** Im Tab *Actions* den Workflow *Release* starten und unter *Use workflow from* den Tag der gewünschten Version wählen (z.B. `v0.1.0`), nicht `main`. Version und Commit kommen aus dem Tag, eine Eingabe gibt es nicht. Das geht für jede Version, deren Tag `release.yml` schon enthält. Der Workflow *Deploy* mit `production` funktioniert auch, aber nur von einem Tag `v*` aus (Regel des Environments) und mit dem SHA von Hand.

## Backups

Nur Production. Zwei getrennte Services in `docker-compose.production.yml` teilen sich die Aufgabe nach dem Prinzip minimaler Rechte:

1. **`backup`** (`postgres:18`): nutzt dasselbe Image wie `db`, damit `pg_dump` immer zur Server-Version passt. Wartet bis 03:00 UTC, schreibt den Dump und löscht lokale Dumps, die 14 Tage oder älter sind. Hängt nur am Netz `internal` (kein Internetzugang).
2. **`backup-offsite`** (`restic/restic:0.20.0`): sichert täglich um 03:30 UTC clientseitig verschlüsselt auf einen S3-kompatiblen Objektspeicher, erst den neuesten frischen `.dump` aus `BACKUP_DIR` (`--tag db-dump`), dann das Volume mit den Bildern (`--tag recipe-images`, ohne `.tmp`-Dateien). Für beide getrennt begrenzt es die Historie strikt auf 14 Tage (`restic forget --tag <tag> --group-by host --keep-within-daily 14d --prune`), am Ende meldet es Erfolg oder Fehler an einen externen Heartbeat-Dienst. Vor der Sicherung prüft es den freien Platz (siehe [Warnung vor voller Platte](#warnung-vor-voller-platte)). Hängt nur am eigenen Netz `offsite` (kein Zugang zu `db` oder `proxy`) und bindet `BACKUP_DIR` und das Volume nur lesend ein.

Dump und Bilder hängen nicht voneinander ab: Scheitert eines, wird das andere trotzdem gesichert. Vor jedem Lauf entfernt `restic unlock` verwaiste Sperren. Eine solche bleibt liegen, wenn ein Lauf mittendrin beendet wird (z.B. weil ein Deployment den Container ersetzt), und ohne diesen Schritt könnte danach jede Sicherung scheitern.

- **Wo:** `BACKUP_DIR` aus der `.env`, standardmäßig `backups/` im Ordner der Umgebung, also `/opt/personal-projects/slop/tuolino/prod/backups/`. Ein Ordner auf dem Host statt eines Volumes, damit die Dumps `docker compose down -v` überstehen und sich einfach vom Server kopieren lassen.
- **Datei:** `<datenbank>-<UTC-Zeit>.dump` im Custom-Format von `pg_dump` (komprimiert, Wiederherstellung mit `pg_restore`). Geschrieben wird erst in eine `.tmp`-Datei, ein abgebrochener Lauf sieht also nie wie ein gültiger Dump aus; `backup-offsite` wählt nur fertige `*.dump`-Dateien.
- **Bilder:** Von ihnen gibt es auf dem Server keine zweite Kopie, nur die im Objektspeicher. Das Backend muss sie für alle lesbar anlegen (`0644`), weil `backup-offsite` als anderer Nutzer läuft; eine unlesbare Datei ist ein Fehler.
- **Rechte und Härtung:** Beide Backup-Container laufen als `BACKUP_USER` (UID:GID von `deploy`), mit schreibgeschütztem Root-Dateisystem (`backup-offsite` mit `tmpfs` für `/tmp`), ohne Capabilities und mit `no-new-privileges`.
- **Alerting (Heartbeat-Push):** `backup-offsite` prüft vor jedem Upload, ob in `/backups` eine nicht-leere `.dump`-Datei liegt, die jünger als 24 Stunden ist.
  - Frischer Dump vorhanden + `restic backup` + `restic forget --prune` für Dump **und** Bilder erfolgreich → HTTP-Ping an `BACKUP_HEARTBEAT_URL` (mit bis zu 3 Versuchen). Ein leeres Volume ist kein Fehler.
  - Kein frischer/nicht-leerer Dump oder `restic`-Fehler bei einem von beiden (inkl. 2 h Timeout je Befehl) → am Ende des Laufs HTTP-Ping an `${BACKUP_HEARTBEAT_URL}/fail` (sofortige E-Mail-Benachrichtigung). Was gescheitert ist, steht im Log: `docker compose logs backup-offsite`.
  - Bleibt auch der Ping ganz aus (z. B. Server oder Container down), schlägt Healthchecks.io nach Ablauf von Intervall (1 Tag) plus Karenzzeit (2 Stunden, also spätestens nach ~26 Stunden) Alarm.
  - Bewusst **kein** blockierender Docker-`HEALTHCHECK` auf das Dump-Alter: `deploy.sh` nutzt `docker compose up --wait`, wodurch ein `unhealthy`-Status beim Erststart oder während einer Fehlerbehebung ungewollte Rollbacks auslösen würde.
- **Schlüsselaufbewahrung:** `RESTIC_PASSWORD` und die S3-Zugangsdaten müssen zusätzlich außerhalb des VPS (Passwortmanager) gesichert werden — geht der Server verloren, sind die Off-Site-Snapshots sonst nicht lesbar.

**Einmalige Einrichtung (Off-Site-Backup & Alerting):**

1. S3-kompatiblen Bucket (EU, z. B. Backblaze B2) und einen auf genau diesen Bucket beschränkten Application Key anlegen. **Wichtig für die 14-Tage-Frist:** Bei Backblaze B2 stehen Buckets standardmäßig auf *„Keep all versions“* — ein Löschen über die S3-API versteckt Dateien dann nur, sodass `restic prune` keinen Speicher freigibt. Lifecycle-Regel auf *„Keep only the last version of the file“* stellen (oder ein kurzes Undelete-Fenster mit `daysFromHidingToDeleting` von 1–3 Tagen). Bei anderen S3-Anbietern Versionierung deaktivieren bzw. alte Versionen nach wenigen Tagen ablaufen lassen.
2. Bei Healthchecks.io einen Check mit Period `1 day`, Grace Time `2 hours` und E-Mail-Benachrichtigung anlegen.
3. `RESTIC_PASSWORD` erzeugen (`openssl rand -hex 32`) und zusammen mit Bucket-URL und S3-Keys im Passwortmanager sichern.
4. `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` und `BACKUP_HEARTBEAT_URL` in `/opt/personal-projects/slop/tuolino/prod/.env` eintragen — **vor** dem Release-Deployment, das `backup-offsite` enthält. Die Variablen sind mit `${VAR:?…}` als Pflichtwerte markiert; fehlen sie, bricht `deploy.sh` schon bei `docker compose pull` ab und rollt auf den vorigen Stand zurück.
5. Vor dem ersten Release auf dem VPS `docker pull restic/restic:0.20.0` ausführen, damit `docker compose up --wait` im Deploy-Skript nicht von einem anonymen Docker-Hub-Pull abhängt.
6. Nach dem Deployment Repository initialisieren und einen ersten Lauf prüfen:

```bash
cd /opt/personal-projects/slop/tuolino/prod
docker compose run --rm backup-offsite init
docker compose run --rm backup now
docker compose run --rm backup-offsite now
```

Weitere Handbefehle für Tests oder vor riskanten Migrationen:

```bash
docker compose run --rm backup now               # lokaler Dump sofort
docker compose run --rm backup-offsite now       # Off-Site-Sync + Heartbeat sofort
docker compose run --rm backup-offsite check     # Repository-Integrität prüfen
```

**Prüfen ohne Server:** `deploy/check-backup.sh` startet die echten Compose-Dateien mit einem lokalen `restic`-Repository und prüft den Besitzer des Volumes, das leere Volume, die Frist von 14 Tagen, den Restore von Bildern und Dump, den Ausfall von je einem der beiden und die Warnung vor voller Platte. Es läuft in der CI und von Hand in etwa einer Minute; der Aufruf steht im Kopf der Datei. Den S3-Speicher und den echten Heartbeat-Dienst prüft es nicht.

**Wiederherstellen** (lokal ausprobiert, der Weg über den Objektspeicher mit einem lokalen `restic`-Repository)

Zwei Regeln vorweg:

- **Das Backend bleibt gestoppt, bis Datenbank und Bilder da sind.** Sein Aufräum-Job löscht beim Start alle Bilder, die älter als eine Stunde sind und in der Datenbank nicht vorkommen ([ADR 0018](adr/0018-bilder-fuer-rezepte.md)). Nur bei einer Datenbank ganz ohne Nutzer löscht er nichts; das fängt einen zu frühen Start auf einem neuen Server ab, aber nicht den mit einem falschen oder halb eingespielten Dump. In dieser Zeit auch kein Deployment starten, denn das startet das Backend.
- **`restic restore latest` immer mit `--tag`.** Dump und Bilder liegen im selben Repository; ohne Tag käme der jüngste Stand von beiden, meist die Bilder.

1. Backend stoppen und nachsehen, welche Stände es gibt. Für einen älteren Stand steht unten statt `latest` die ID aus dieser Liste, bei Dump und Bildern vom selben Tag.

   ```bash
   cd /opt/personal-projects/slop/tuolino/prod
   docker compose stop backend
   ls backups/
   docker compose run --rm --entrypoint restic backup-offsite snapshots
   ```

2. Nur wenn die Volumes weg sind (`down -v` oder neuer Server): Datenbank starten und den Container des Backends anlegen, ohne ihn zu starten. Dabei entsteht das Volume für die Bilder mit dem richtigen Besitzer.

   ```bash
   docker compose up -d --wait db
   docker compose create backend
   ```

3. Datenbank zurückspielen. Liegt der Dump noch in `backups/`:

   ```bash
   docker compose exec -T db sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
     < backups/tuolino-<zeit>.dump
   ```

   Sonst zuerst aus dem Objektspeicher in ein privates temporäres Verzeichnis (`0700`) holen:

   ```bash
   restore_dir=$(mktemp -d)
   docker compose run --rm -v "$restore_dir":/restore --entrypoint restic backup-offsite \
     restore latest --tag db-dump --target /restore
   docker compose exec -T db sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
     < "$restore_dir"/backups/tuolino-<zeit>.dump
   rm -rf "$restore_dir"
   ```

4. Bilder zurückspielen, auch nach dem Restore eines lokalen Dumps: Was seitdem ersetzt oder gelöscht wurde, fehlt im Volume. `--user` ist der Nutzer des Backends, dem das Volume gehört. Andere Dateien im Volume bleiben liegen.

   ```bash
   docker compose run --rm --user 65532:65532 -v recipe-images:/restore --entrypoint restic backup-offsite \
     restore latest:/data/images --tag recipe-images --target /restore
   ```

5. Alles starten: `docker compose up -d --wait`.

**Was nach einem Restore fehlt:** alles, was nach dem Dump geschrieben wurde. Bilder werden eine halbe Stunde nach dem Dump gesichert; wurde eines dazwischen ersetzt oder entfernt, zeigt das Rezept die Farbfläche, bis jemand ein neues hochlädt. Scheiterte an dem Tag eine der beiden Sicherungen, liegen die Stände weiter auseinander. Bilder ohne Eintrag in der Datenbank räumt der Aufräum-Job von selbst weg.

Auf einem ganz neuen Server (noch ohne `.env`) lässt sich `restic` direkt mit den Zugangsdaten aus dem Passwortmanager aufrufen: `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `AWS_ACCESS_KEY_ID` (= `BACKUP_S3_ACCESS_KEY_ID`), `AWS_SECRET_ACCESS_KEY` (= `BACKUP_S3_SECRET_ACCESS_KEY`) sowie `RESTIC_HOST=tuolino-prod` (oder `--host ''` bei `restore latest --tag …`, sonst findet `latest` unter einem anderen Hostnamen keinen Snapshot).

Ein Restore stellt auch Konten wieder her, die seit dem Dump gelöscht wurden (Dumps sind bis zu 14 Tage alt). Dasselbe gilt für gelöschte Rezepte und Bilder. Nach einem Restore sind betroffene Konten deshalb bei Bedarf erneut zu löschen ([ADR 0012](adr/0012-kontoloeschung.md)).

`--clean --if-exists` löscht vorher alle Objekte, die im Dump vorkommen, und legt sie neu an; Daten, die nach dem Dump geschrieben wurden, sind danach weg. Das Backend wendet beim Start nur Migrationen an, die im Dump noch fehlen.

**Optional: Zusätzliche Kopie auf den eigenen PC (Pull per `rsync`):**

Wer zusätzlich zum Objektspeicher eine lokale Kopie halten möchte, zieht die Dumps vom PC aus per `rsync` über SSH (kein Push vom VPS auf den PC). Die Bilder sind nicht dabei, sie liegen in einem Volume.

- **Datenschutz & Einschränkungen:** Die Dumps enthalten personenbezogene Daten (Google-Accounts, Namen, Listen). Auf dem PC eine vollständige Festplattenverschlüsselung (z. B. LUKS, FileVault, BitLocker) voraussetzen. `rsync --delete` spiegelt automatisch die 14-Tage-Retention vom VPS (und ebenso Löschungen oder Manipulationen bei einer Kompromittierung des VPS).
- **Eigener Read-Only-SSH-Key:** Auf dem PC ein eigenes Schlüsselpaar erzeugen (nicht den `deploy`-Key verwenden) und auf dem VPS in `~deploy/.ssh/authorized_keys` strikt auf das Backup-Verzeichnis und Leserechte einschränken (`rrsync` liegt ab rsync 3.2.4 unter `/usr/bin/rrsync`, bei älteren Debian/Ubuntu unter `/usr/share/doc/rsync/scripts/rrsync` und benötigt Python 3):

```text
restrict,command="rrsync -ro /opt/personal-projects/slop/tuolino/prod/backups" <public-key>
```

- **`systemd`-User-Service und -Timer auf dem PC** (holt verpasste Läufe nach dem Einschalten über `Persistent=true` automatisch nach und schließt laufende `.tmp`-Dumps aus):

```ini
# ~/.config/systemd/user/tuolino-backup-pull.service
[Unit]
Description=Pull Tuolino production database backups

[Service]
Type=oneshot
ExecStart=/usr/bin/rsync -av --delete --exclude='*.tmp' -e "ssh -i <ssh-key-path> -p <port>" deploy@<vps-host>:. <local-backup-dir>/
```

```ini
# ~/.config/systemd/user/tuolino-backup-pull.timer
[Unit]
Description=Daily Tuolino backup pull

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

Aktivieren mit `systemctl --user enable --now tuolino-backup-pull.timer`.

## Volle Platte

### Warnung vor voller Platte

Nur Production, deckt aber Staging mit ab, solange beide auf derselben Platte liegen. `backup-offsite` liest täglich um 03:30 UTC, vor der Sicherung, den freien Platz der Platten mit den Dumps (`/backups`) und mit den Docker-Volumes (`/data/images`, dort liegt auch die Datenbank). Das Ergebnis geht an einen **eigenen** Check beim Heartbeat-Dienst:

- **Genug frei** → Ping an `DISK_HEARTBEAT_URL`.
- **Weniger als `DISK_MIN_FREE_GIB`** (ganze Zahl, Standard 10) → Ping an `${DISK_HEARTBEAT_URL}/fail`, es kommt eine E-Mail. Ein nicht lesbarer Platz oder ein ungültiger Grenzwert zählt ebenfalls als Fehler.
- **Meldung bleibt aus** → Alarm nach etwa 26 Stunden, wie beim Backup.

Die Zahlen stehen im Log (`docker compose logs backup-offsite`) und gehen mit der Meldung mit; mehr erfährt der Dienst nicht. Die Prüfung ändert nichts an der Sicherung und an deren Check: Die Sicherung läuft auch dann, wenn die Prüfung scheitert.

**Grenze:** Geprüft wird einmal am Tag. Füllt etwas die Platte innerhalb weniger Stunden, kommt die Warnung zu spät.

**Einmalige Einrichtung,** in dieser Reihenfolge:

> **`DISK_HEARTBEAT_URL` ist ein Pflichtwert.** Fehlt er in der `.env` von Production, bricht das erste Release mit dieser Prüfung ab und rollt auf den vorigen Stand zurück. Schritt 1 bis 4 gehören deshalb **vor** dieses Release. Den Wert früher einzutragen schadet nicht.

1. Auf dem Server nachsehen, ob der Grenzwert passt: `df -h` und `docker info --format '{{.DockerRootDir}}'`. Sind kaum mehr als 10 GiB frei, zuerst [Platz schaffen](#platz-schaffen) oder einen kleineren Wert wählen, sonst ist der Check sofort oder bald rot. Liegen Docker und `backups/` auf verschiedenen Platten, werden beide geprüft.
2. Bei Healthchecks.io einen **zweiten** Check anlegen: Period `1 day`, Grace Time `2 hours`, E-Mail an. Nicht den vom Backup mitbenutzen: Der Dienst schreibt nur, wenn sich ein Zustand ändert, eine volle Platte würde also ein kaputtes Backup verdecken.
3. Die tägliche Erinnerung einschalten (*Account Settings › Email Reports*), sonst kommt nur eine einzige E-Mail. Sie gilt für alle Checks des Kontos.
4. Die Adresse des neuen Checks in `/opt/personal-projects/slop/tuolino/prod/.env` eintragen: `DISK_HEARTBEAT_URL=…`, bei Bedarf auch `DISK_MIN_FREE_GIB=…`. Die Adresse ist ein Secret: Wer sie kennt, kann falsche Meldungen schicken. Danach zeigt `grep -c '^DISK_HEARTBEAT_URL=https://' .env` eine `1`, ohne die Adresse auszugeben.
5. Release veröffentlichen.
6. Danach ausprobieren, nicht um 03:30 UTC. Beide Läufe sichern auch wirklich.

   ```bash
   cd /opt/personal-projects/slop/tuolino/prod
   docker compose run --rm -e DISK_MIN_FREE_GIB=1000000 backup-offsite now   # E-Mail, der neue Check wird rot
   docker compose run --rm backup-offsite now                                # der neue Check wird wieder grün
   ```

### Platz schaffen

1. **Nachsehen, was die Platte füllt:**

   ```bash
   df -h
   docker system df                                       # Images, Volumes, Build-Cache aller Projekte
   docker system df -v | grep -E 'pgdata|recipe-images'   # unsere Volumes
   sudo journalctl --disk-usage                           # System-Logs
   du -sh /opt/personal-projects/slop/tuolino/prod/backups
   ```

2. **Freiräumen,** was sich neu holen oder verschmerzen lässt, von oben nach unten:

   ```bash
   docker image prune --all --filter "label=org.opencontainers.image.source=https://github.com/Till-und-Scholler-AI-slop/Mitbringsel"   # unsere alten Images, liegen auch in GHCR
   docker builder prune                                   # Build-Cache aller Projekte
   sudo journalctl --vacuum-size=200M                     # alte System-Logs
   ```

   Danach alte Dumps in `backups/` einzeln löschen, nie den neuesten. Scheitert der tägliche Dump, bleiben alte liegen, denn gelöscht wird erst nach einem gelungenen neuen.

   > **Nie:** `docker system prune --volumes`, `docker volume prune`, `docker compose down -v`, Dateien in `pg_wal` oder in einem der Volumes löschen. Das kann die Datenbank oder die Bilder vernichten, auch die anderer Projekte.

3. **Nur wenn die Platte mitten in einem Deployment volllief:** `docker-compose.yml` kann leer sein, und in der `.env` steht vielleicht schon das neue `IMAGE_TAG`. Dann `cp previous/docker-compose*.yml .` und in der `.env` das alte `IMAGE_TAG` eintragen (es steht im Log des Jobs hinter `currently`). Erst danach neu deployen, denn das nächste Deployment überschreibt `previous/`.
4. **Wieder starten,** in beiden Umgebungen: `docker compose up -d --wait`, dann `docker compose ps`. Die Datenbank fängt sich auch von selbst wieder.
5. **In Production** die ausgefallene Sicherung nachholen: `docker compose run --rm backup now`, dann `docker compose run --rm backup-offsite now`. Damit werden auch beide Checks wieder grün.

## Einrichtung

Einmalig je Umgebung, hier am Beispiel Staging; die Unterschiede für Production stehen [darunter](#production).

**Auf dem Server** (User `deploy`, Mitglied der Gruppe `docker`; Docker Compose als System-Plugin, z.B. Paket `docker-compose-plugin`):

```bash
# Ordner anlegen und .env aus der Vorlage im Repo erstellen
sudo mkdir -p /opt/personal-projects/slop/mitbringsel/staging
sudo chown -R deploy: /opt/personal-projects/slop/mitbringsel
# deploy/.env.example als .env dorthin kopieren und anpassen,
# Passwort z.B. mit: openssl rand -hex 32
chmod 600 /opt/personal-projects/slop/mitbringsel/staging/.env
```

Mitglied der Gruppe `docker` zu sein ist praktisch Root-Zugriff. Der SSH-Key für GitHub ist deshalb so wertvoll wie ein Root-Zugang.

**SSH-Key nur für GitHub** (lokal erzeugen, nicht wiederverwenden):

```bash
ssh-keygen -t ed25519 -N '' -C github-actions-mitbringsel -f mitbringsel-deploy
# Inhalt von mitbringsel-deploy.pub auf dem Server an ~deploy/.ssh/authorized_keys anhängen
ssh-keyscan -p <port> <host>   # Ausgabe ist SSH_KNOWN_HOSTS
```

Danach die lokale Datei `mitbringsel-deploy` löschen, sobald sie in GitHub hinterlegt ist.

**GitHub Environment** `staging` (*Settings → Environments*):

| Art | Name | Inhalt |
| --- | --- | --- |
| Secret | `SSH_PRIVATE_KEY` | Inhalt von `mitbringsel-deploy` |
| Secret | `SSH_KNOWN_HOSTS` | Ausgabe von `ssh-keyscan` |
| Secret | `SSH_HOST` | Hostname oder IP des VPS |
| Secret | `SSH_PORT` | nur nötig, wenn nicht 22 |
| Variable | `SSH_USER` | `deploy` |
| Variable | `DEPLOY_DIR` | `/opt/personal-projects/slop/mitbringsel/staging` |
| Variable | `APP_URL` | optional, z.B. `https://mitbringsel-dev.tinowolter.com` |

`SSH_HOST` und `SSH_PORT` sind nicht wirklich geheim, liegen aber trotzdem als Secret: Das Repo ist öffentlich und damit auch die Actions-Logs, und GitHub schwärzt dort nur Secrets, Variablen erscheinen im Klartext.

Unter *Deployment branches and tags* nur `main` erlauben, damit kein anderer Branch an die Secrets kommt.

**Authelia:** eine `access_control`-Regel für `mitbringsel-dev.tinowolter.com` (siehe [ADR 0001](adr/0001-staging-und-production.md)).

### Production

Wie Staging, mit diesen Unterschieden (Checkliste: [#200](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/200)):

- **Server:** Ordner `/opt/personal-projects/slop/tuolino/prod` (Owner `deploy`), `.env` aus `deploy/.env.example` mit den Production-Werten aus den Kommentaren (`tuolino-prod`, `tuolino.de`, Datenbank `tuolino`, `COMPOSE_FILE` mit `docker-compose.production.yml`, `BACKUP_USER`, sowie `RESTIC_*`, `BACKUP_S3_*`, `BACKUP_HEARTBEAT_URL` und `DISK_HEARTBEAT_URL` für das Off-Site-Backup und Alerting) und einem eigenen Passwort, `chmod 600`. `RESTIC_PASSWORD` und die S3-Zugangsdaten zusätzlich im Passwortmanager sichern. Den Ordner für die Dumps vorher als `deploy` anlegen (`mkdir backups`); sonst legt Docker ihn als root an, und der Backup-Container darf nicht hineinschreiben. Der SSH-Key und der Server-User können dieselben sein wie bei Staging.
- **Google:** eigener OAuth-Client für Production mit der Redirect-URI `https://tuolino.de/api/v1/auth/google/callback`. Solange die OAuth-App im Testmodus ist, können sich nur die dort eingetragenen Testnutzer anmelden. Vor dem öffentlichen Start: Datenschutzerklärung und Impressum ([#97](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/97)), dann die App veröffentlichen ([#98](https://github.com/Till-und-Scholler-AI-slop/Mitbringsel/issues/98)).
- **GitHub Environment** `production` mit denselben Secrets und Variablen wie Staging; `DEPLOY_DIR` ist `/opt/personal-projects/slop/tuolino/prod`, `APP_URL` `https://tuolino.de`. Unter *Deployment branches and tags* nur Tags `v*` erlauben, nicht `main`.
- **DNS:** `A`- und `AAAA`-Eintrag von `tuolino.de` auf den VPS. Das TLS-Zertifikat holt Traefik beim ersten Request. Dazu ein `A`-Eintrag für `www`: `docker-compose.production.yml` leitet `www.tuolino.de` mit eigenem Zertifikat auf `tuolino.de` um.
- **Authelia:** keine Regel nötig, Production ist öffentlich.
