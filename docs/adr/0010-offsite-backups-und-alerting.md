# 0010: Off-Site-Backups und Backup-Alerting

Status: akzeptiert

## Kontext

Production schreibt seit dem ersten Deployment täglich um 03:00 UTC einen `pg_dump` in einen Host-Ordner auf dem VPS (`backup`-Service in `docker-compose.production.yml`, 14 Tage Aufbewahrung). Bisher liegen diese Dumps ausschließlich auf demselben Server wie die Datenbank, und ein fehlgeschlagener Dump steht nur im Container-Log — ohne automatische Benachrichtigung (#203, #204).

Die Dumps enthalten personenbezogene Daten (Google-Accounts, Namen, Listen). Off-Site-Kopien dürfen sie daher nur verschlüsselt verlassen, unterliegen derselben 14-Tage-Begrenzung (DSGVO) und dürfen keinen neuen Angriffsweg zurück auf die Datenbank oder andere Server eröffnen.

## Entscheidung

- **S3-kompatibler Objektspeicher als primäre Off-Site-Kopie:** Ein neuer Production-Service `backup-offsite` (`restic/restic:0.20.0`) sichert täglich um 03:30 UTC (30 Minuten nach `backup`) jeweils den neuesten frischen `.dump` aus `BACKUP_DIR` (`--tag db-dump`) mit `restic` in einen externen S3-kompatiblen Bucket (anbieterneutral über `RESTIC_REPOSITORY`, z. B. Backblaze B2 EU). `restic` verschlüsselt und dedupliziert alle Daten clientseitig vor dem Upload.
- **Optionaler lokaler PC-Pull:** Ergänzend kann ein privater Rechner die lokalen Dumps per `rsync --delete --exclude='*.tmp'` über SSH ziehen (`systemd`-User-Timer mit `Persistent=true`). Dafür wird ein eigener Read-Only-SSH-Key über `restrict,command="rrsync -ro …"` strikt auf `BACKUP_DIR` beschränkt; auf dem PC ist Festplattenverschlüsselung Voraussetzung.
- **Strikte Rechte- und Netztrennung:** Der bestehende Service `backup` bleibt unverändert im Netz `internal` ohne Internetzugang. `backup-offsite` hängt ausschließlich an einem eigenen Egress-Netz `offsite` (kein `internal` → kein Zugriff auf `db`, kein `proxy` → nicht über Traefik erreichbar) und bindet `BACKUP_DIR` nur lesend (`/backups:ro`) ein. Der Container läuft als `BACKUP_USER` mit schreibgeschütztem Root-Dateisystem (`tmpfs` für `/tmp`), ohne Capabilities und mit `no-new-privileges`.
- **14 Tage Retention:** Pro Lauf wird nur die einzelne neueste `.dump`-Datei gesichert (statt des gesamten Verzeichnisses, das selbst bis zu 14 Dumps enthält und damit Off-Site-Daten bis ~27 Tage gehalten hätte). `restic forget --tag db-dump --group-by host --keep-within-daily 14d --prune` begrenzt die Off-Site-Daten zeitbasiert auf maximal 14 Tage (keine Wochen-/Monats-Aufbewahrung), passend zur lokalen Aufbewahrungsfrist und zur Datensparsamkeit nach DSGVO.
- **Externer Heartbeat-Push statt Docker-`HEALTHCHECK`:** Vor jedem Upload prüft `backup-offsite`, ob eine nicht-leere `.dump`-Datei jünger als 24 Stunden vorliegt. Bei Erfolg (frischer Dump + Backup + Prune innerhalb von jeweils 2 h Timeout) pingt der Container `BACKUP_HEARTBEAT_URL` (Healthchecks.io, Period 1 Tag, Grace 2 Stunden → Alarm spätestens nach ~26 Stunden per E-Mail, bis zu 3 Ping-Versuche); bei fehlendem/veraltetem Dump oder `restic`-Fehler pingt er sofort `${BACKUP_HEARTBEAT_URL}/fail`.

Verworfene Alternativen:

- **Nur PC-Pull ohne Objektspeicher:** Wenn der eigene PC tagelang aus oder unterwegs ist, gibt es in dieser Zeit keine Off-Site-Kopie; zudem fehlt eine ortsunabhängige Wiederherstellung.
- **Push vom VPS auf den PC:** Erfordert SSH-Zugangsdaten zum eigenen Rechner auf dem VPS und öffnet bei Kompromittierung des Servers den Rückweg ins Heimnetz.
- **`rclone` statt `restic` oder gemeinsamer Container mit `pg_dump`:** Ein gemeinsamer Container hätte gleichzeitig DB-Zugang und Internetzugang (verletzt Least Privilege). `restic` integriert clientseitige Verschlüsselung, Deduplizierung und Snapshot-Retention direkt.
- **Blockierender Docker-`HEALTHCHECK` auf Dump-Alter:** `deploy.sh` nutzt `docker compose up --wait`; ein `unhealthy`-Status beim Erststart oder während eines manuellen Backup-Fixes würde automatische Rollbacks der gesamten App auslösen.
- **Längere Aufbewahrung (z. B. weekly/monthly):** Widerspricht der bestehenden 14-Tage-Frist für personenbezogene Daten.

**Nachtrag #285 (Bilder für Rezepte, [ADR 0018](0018-bilder-fuer-rezepte.md)):** Das Backend legt die Bilder von Rezepten als Dateien in ein eigenes Volume, sie gehören mit in die Sicherung.

- **Was:** `backup-offsite` sichert nach dem Dump auch das Volume mit den Bildern, ohne `.tmp`-Dateien. Es bindet das Volume nur lesend ein und bleibt ohne Zugang zu Datenbank und Traefik. Anders als bei den Dumps liegt keine zweite Kopie auf dem Server; `docker compose down -v` löscht auch die Bilder. Der optionale PC-Pull holt sie nicht.
- **Frist:** eigener Tag `recipe-images` und eigenes `restic forget --tag recipe-images --group-by host --keep-within-daily 14d --prune`. Jeder Stand enthält nur die Dateien, die es gerade gibt; ein gelöschtes Bild ist also nach spätestens 14 Tagen auch aus der Sicherung verschwunden (dazu kommt die Zeit im Bucket, siehe Konsequenzen).
- **Heartbeat:** ein Ping am Ende für beides, Erfolg nur, wenn beides gelungen ist. Scheitert eines, ist das andere trotzdem gesichert. Ein leeres Volume ist kein Fehler.
- **Verwaiste Sperren:** Wird ein Lauf mittendrin beendet, etwa durch ein Deployment, kann eine Sperre im Repository bleiben, an der danach auch jede Sicherung des Dumps scheitert (ausprobiert). Mit den Bildern dauert ein Lauf länger, deshalb beginnt er jetzt mit `restic unlock`. Das lässt die Sperre eines noch laufenden `restic` stehen.
- **Nicht derselbe Moment:** Der Dump ist von 03:00 UTC, die Bilder sind von 03:30 UTC. Was dazwischen ersetzt wurde, fehlt nach einem Restore und zeigt die Farbfläche.
- **Wiederherstellen:** `restore latest` braucht immer `--tag`, sonst käme der Stand der Bilder statt des Dumps (Anleitung: [Deployment](../deployment.md#backups)). Das Backend bleibt dabei gestoppt, bis Datenbank **und** Bilder da sind: Sonst hält sein Aufräum-Job alle Bilder für verwaist und löscht sie.

**Nachtrag #551 (Warnung vor voller Platte):** Die Datenbank, die Bilder und die Dumps liegen auf derselben Platte, und bisher fiel erst auf, dass sie voll ist, wenn PostgreSQL stillstand.

- **Was:** `backup-offsite` prüft täglich vor der Sicherung den freien Platz der Platten mit den Dumps und den Docker-Volumes und meldet ihn. Unter 10 GiB (`DISK_MIN_FREE_GIB`) kommt eine E-Mail. Ein nicht lesbarer Wert zählt als Fehler.
- **Eigener Check** (`DISK_HEARTBEAT_URL`, Pflichtwert): Der Dienst schreibt nur, wenn sich ein Zustand ändert. In einem gemeinsamen Check stünde bei knapper Platte dauerhaft „Fehler“, und ein kaputtes Backup fiele nicht mehr auf.
- **Unabhängig von der Sicherung:** Die Prüfung läuft in einer eigenen Subshell mit eigenen Zeitlimits. Kein Fehler darin verhindert die Sicherung oder ändert deren Meldung, er verzögert sie höchstens um wenige Minuten.
- **Warum hier:** Der Container hat schon beide Ordner, Internetzugang und einen Zeitplan, und Prüfen wie Melden brauchen keinen Platz auf der Platte. Verworfen: eine Prüfung im Backend (es hat keinen Weg, jemanden zu benachrichtigen, und startet bei voller Platte nicht mehr) und ein eigener Job auf dem Server (von Hand gepflegt, nicht im Repo, von der CI nicht geprüft).
- **Grenze:** Einmal am Tag. Was die Platte innerhalb von Stunden füllt, bemerkt sie zu spät.

## Konsequenzen

- Staging bleibt unverändert (`backup-offsite` existiert nur in `docker-compose.production.yml`).
- `deploy/.env.example` dokumentiert die neuen Pflichtvariablen (`RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, `BACKUP_HEARTBEAT_URL`) mit Platzhaltern, sodass die CI-Prüfung `deploy-config` grün bleibt.
- Auf dem Production-VPS müssen diese Variablen **vor** dem ersten Release mit `backup-offsite` in `.env` gesetzt sein; fehlen sie, bricht `deploy.sh` bei `docker compose pull` ab und rollt zurück.
- `RESTIC_PASSWORD` und S3-Zugangsdaten müssen außerhalb des VPS (Passwortmanager) gesichert werden, sonst sind die Off-Site-Backups im Katastrophenfall nicht entschlüsselbar.
- `RESTIC_HOST` wird fest auf `${COMPOSE_PROJECT_NAME}` gesetzt, damit `restic` auch nach Container-Neustarts oder manuellen `docker compose run --rm`-Läufen mit `--group-by host` denselben Snapshot-Verlauf gruppiert und bereinigt.
- **Bucket-Lifecycle für echte Löschung:** Bei Backblaze B2 (Default *„Keep all versions“*) muss die Lifecycle-Regel auf *„Keep only the last version of the file“* bzw. ein kurzes Undelete-Fenster (`daysFromHidingToDeleting` 1–3 Tage) gestellt werden (bei anderen S3-Anbietern Versionierung aus oder kurzer Ablauf). Andernfalls bleiben durch `restic prune` gelöschte Packs dauerhaft als versteckte Versionen liegen und verletzen die 14-Tage-Frist.
- **Restrisiko Server-Kompromittierung:** Auf dem VPS liegen `RESTIC_PASSWORD` und ein S3-Key mit Löschrecht (`restic prune`); ein Angreifer mit Zugriff auf den VPS könnte das Off-Site-Repository leeren. Das Off-Site-Backup schützt vor Verlust des Servers, nicht vor vollständiger Übernahme (abgemildert durch das kurze 1–3-Tage-Undelete-Fenster im Bucket und den optionalen Read-Only-PC-Pull).
