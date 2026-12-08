# Modell-Routing (Claude Pro + Gemini Pro)

Referenz für den `/orchestrate`-Skill. Ziel ist **maximale Qualität pro verbrauchtem Abo-Kontingent** über beide getrennten Pools (rollierende 5h- und Wochenlimits).

*Stand: 2026-12 (Basis: Artificial Analysis `#token-use`, Intelligence Index & Coding Agent Index). Bei neuen Modell-Releases nur diese Datei aktualisieren.*

---

## Rollen-Matrix

| Aufgabe / Rolle | Primäre Empfehlung | Alternative (anderer Pool) | Wann wählen / Warum |
| :--- | :--- | :--- | :--- |
| **Orchestrator** *(Koordination, Status, Delegation, Review-Steuerung)* | **Claude Opus 5.5 (`medium`)** | **Gemini 4 Neon (`medium`)** | Sehr kompakt bei Output-Tokens, hohe Steuerungspräzision. `high` bringt hier kaum Mehrwert, frisst aber massiv Kontingent. |
| **Ticket-Planung & Architektur** *(Specs, Edge-Cases, Design, kritische Reviews)* | **Gemini 4 Neon (`high`)** | **Claude Opus 5.5 (`high`)** | Wenige Turns mit hoher Hebelwirkung: ein sauberer Plan spart beim Coden ein Vielfaches an Tokens. Opus `high` ideal als Second-Opinion bei heikler Architektur. |
| **Coden: Standard-Tickets** *(klarer Plan, Tests, Boilerplate, UI-Feinschliff, Doku)* | **Gemini 4 Hydrogen (`high`)** | **Claude Sonnet 5.5 (`medium`)** | Hoher Durchsatz, solide Coding-Qualität, schont die großen Modelle. |
| **Coden: Komplexe Tickets** *(Multi-File-Refactor, kniffliges Debugging, Sync/Concurrency)* | **Gemini 4 Neon (`medium`)** *(bei Blockade → `high`)* | **Claude Opus 5.5 (`medium`)** | Stärkstes agentisches Coding-Modell. Bei sauberem Plan reicht meist `medium`; erst bei hartnäckigen Bugs auf `high` hochschalten. |
| **Codebase-Recherche & Triage** *(Read-only-Subagents, Dateien suchen, Zusammenfassen)* | **Gemini 4 Hydrogen (`medium` / `high`)** | **Claude Sonnet 5.5 (`medium`)** *(nur wenn im Claude-Pool)* | 1M Kontextfenster + sehr schnell; hält den Kontext des Orchestrators klein. |

---

## Token-Effizienz-Regeln & Effort-Fallen

1. **Kein `Claude Sonnet 5.5 (high)` als Standard:** Auf `high`/`max` erzeugt Sonnet 5.5 überproportional viele Thinking-Tokens und verliert seinen Effizienzvorteil. Reicht `Sonnet 5.5 (medium)` nicht, direkt zu **Opus 5.5 (`medium`)** oder **Neon (`medium`)** wechseln.
2. **Kein `Gemini 4 Hydrogen (medium)` zum Coden:** Der Qualitätsabfall gegenüber `Hydrogen (high)` ist groß genug, dass Korrekturschleifen am Ende mehr Tokens kosten. `Hydrogen (medium)` nur für schnelle Read-only-Suche nutzen, zum Schreiben immer mindestens `high`.
3. **Beide Abo-Pools aktiv balancieren:** Standardmäßig z. B. **Claude** für Orchestrierung/Reviews (Opus `medium`) und **Gemini** für Planung + Umsetzung (Neon / Hydrogen) nutzen – und bei knappem 5h-Fenster konsequent auf die Alternativ-Spalte umschwenken.
4. **Kontext schlank halten:** Dateien durch günstige Recherche-Subagents lesen lassen und nur kompakte Pfade/Zusammenfassungen in den Orchestrator übernehmen.

---

## Kurz-Heuristik für die Ticket-Einstufung

- **Standard-Ticket (`Hydrogen high` / `Sonnet 5.5 medium`):** 1–3 klar benannte Dateien, bestehendes Muster im Repo vorhanden, kein Schema-/Protokoll-Umbau.
- **Komplexes Ticket (`Neon medium/high` / `Opus 5.5 medium`):** schichtübergreifend (API + Backend + Frontend), Sync/Offline/LWW-Logik, neue Architektur-Grenzen, unklarer Bug.
- **Planungs-Phase (`Neon high` / `Opus 5.5 high`):** immer vorschalten, sobald mehr als eine Schicht betroffen ist, eine Entscheidung (`needs-decision`) ansteht oder `docs/` angepasst werden muss.
