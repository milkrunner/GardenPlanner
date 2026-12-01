# 🌱 Gartenplaner

Moderne Webanwendung zur Verwaltung von Gartenaufgaben mit REST API und n8n-Integration.

## Features

- ✅ **Aufgabenverwaltung** - Erstellen, bearbeiten, archivieren
- 👥 **Mitarbeiter & Standorte** - Zuweisungen und Verwaltung
- 🔍 **Filterung & Suche** - Schnelles Finden von Aufgaben
- 📊 **Statistiken & Diagramme** - Übersichten und Fortschritt
- 🔄 **Echtzeit-Sync** - Automatische Tab-Synchronisation
- 📄 **PDF-Export** - Aufgabenlisten exportieren
- 🎨 **Dark Mode** - Helles & dunkles Theme
- 🌱 **Pflanzenbibliothek** - Pflanzen mit Pflege-, Aussaat- und Nachbarschaftsinfos, in der Oberfläche und per API pflegbar
- 🌤️ **Wetter** - 7-Tage-Vorhersage je Standort (Open-Meteo, direkt im Browser)
- 🕑 **Historie** - Änderungsverlauf je Aufgabe
- 🌐 **REST API** - Externe Integration via API (z.B. n8n), siehe [API-Referenz](docs/API.md)
- 🔑 **API-Key Auth** - Authentifizierung für externen Zugriff
- 💾 **Persistente Speicherung** - Serverseitiges JSON-Storage mit localStorage-Fallback
- 🔒 **XSS-Schutz** - Input-Validierung und HTML-Escaping
- 🛡️ **Error Handling** - Automatische Fehler-Recovery
- 📝 **Logging System** - Fehler-Tracking und Debug-Logs

## Schnellstart

### 🐳 Mit Docker (empfohlen)

```bash
# Container starten
docker compose up -d

# Öffnen: http://localhost:8080
```

### 💻 Ohne Docker

```bash
# Dependencies installieren
npm install

# Server starten
npm start

# Öffnen: http://localhost:3000
```

## REST API

Die API ermöglicht externe Integration, z.B. mit n8n, um Tasks
automatisiert zu erstellen und zu verwalten.

### Authentifizierung

Externe Anfragen (z.B. von n8n) benötigen einen API-Key im Header:

```http
X-API-Key: YOUR_API_KEY_HERE
```

Den API-Key konfiguriert man über die Umgebungsvariable `API_KEY` (siehe `.env.example`).
Ist `API_KEY` gesetzt, fragt auch die Weboberfläche beim ersten Öffnen nach dem Schlüssel
(Dialog „API-Key erforderlich") und speichert ihn im Browser (`localStorage`). Ein
abgelehnter Schlüssel wird erneut abgefragt. Bricht die Verbindung ab, zeigt die Oberfläche
die lokale Kopie mit deutlichem Hinweis; bei Auth- oder Serverfehlern erscheint eine Fehlerleiste
statt veralteter Daten. Ohne `API_KEY` auf dem Server ist keine Eingabe nötig.

### Endpoints

Die vollständige Referenz mit Fehlerformaten, Pagination und Beispielen steht in der
[API-Referenz](docs/API.md), maschinenlesbar in [`docs/openapi.json`](docs/openapi.json).

| Methode  | Endpoint                   | Beschreibung                                  |
| -------- | -------------------------- | --------------------------------------------- |
| `GET`    | `/api/auth/status`         | Ist ein API-Key nötig? (ohne Key erreichbar)  |
| `GET`    | `/api/tasks`               | Tasks auflisten (`status`, `page`, `limit`)   |
| `POST`   | `/api/tasks`               | Neuen Task erstellen                          |
| `POST`   | `/api/tasks/search`        | Tasks nach Mitarbeiter/Standort/Status suchen |
| `GET`    | `/api/tasks/:id`           | Einzelnen Task abrufen                        |
| `PUT`    | `/api/tasks/:id`           | Task aktualisieren                            |
| `DELETE` | `/api/tasks/:id`           | Task löschen                                  |
| `POST`   | `/api/tasks/:id/archive`   | Task archivieren                              |
| `POST`   | `/api/tasks/:id/unarchive` | Task wiederherstellen                         |
| `GET`    | `/api/archived-tasks`      | Archivierte Tasks auflisten                   |
| `DELETE` | `/api/archived-tasks/:id`  | Archivierten Task löschen                     |
| `GET`    | `/api/plants`              | Pflanzenbibliothek (`category`, `search`)     |
| `POST`   | `/api/plants`              | Pflanze anlegen                               |
| `GET`    | `/api/plants/:id`          | Einzelne Pflanze                              |
| `PUT`    | `/api/plants/:id`          | Pflanze teilweise ändern                      |
| `DELETE` | `/api/plants/:id`          | Pflanze löschen                               |
| `GET`    | `/api/plant-categories`    | Kategorien der Pflanzenbibliothek             |
| `GET`    | `/api/export`              | Alle Daten als JSON-Bündel exportieren        |
| `POST`   | `/api/import`              | Bündel importieren (`mode=merge`/`replace`)   |

### Filter

`GET /api/tasks` unterstützt `?status=pending` / `in-progress` / `completed` sowie die Pagination
`?page=1&limit=50`. Filter nach Mitarbeiter oder Standort laufen bewusst nicht über die URL, weil
Query-Strings in Request-Logs landen. Dafür gibt es `POST /api/tasks/search` mit dem Filter im Body.
`GET /api/tasks?employee=…` oder `?location=…` wird mit `400` abgelehnt, damit n8n-Flows nicht
unbemerkt ungefilterte Listen bekommen:

```bash
curl -X POST http://localhost:8080/api/tasks/search \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d '{"employee":"Max","location":"Garten","status":"pending"}'
```

### Beispiel: Task erstellen (cURL)

```bash
curl -X POST http://localhost:8080/api/tasks \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d '{"title":"Rasen mähen","employee":"Max","location":"Garten",
       "description":"Vorgarten und Hinterhof"}'
```

### Beispiel: n8n HTTP Request Node

- **Method:** POST
- **URL:** `http://gartenplaner:3000/api/tasks`
- **Headers:** `X-API-Key: YOUR_API_KEY_HERE`
- **Body (JSON):**

  ```json
  {
    "title": "Bewässerung prüfen",
    "employee": "Lisa",
    "location": "Gewächshaus 2",
    "description": "Tropfbewässerung kontrollieren"
  }
  ```

## Backup und Restore

Aufgaben, Archiv und eigene Pflanzen liegen als JSON im Datenverzeichnis (Docker: Volume `gartenplaner-data`).
Die Anleitung zu Volume-Sicherung, Dateikopie, Export/Import über die API und Wiederherstellung steht in
[docs/BACKUP.md](docs/BACKUP.md). Kurzform: `curl -H "X-API-Key: $API_KEY" http://localhost:8080/api/export -o export.json`.

## Konfiguration

Umgebungsvariablen (siehe `.env.example`):

| Variable                | Beschreibung                                                                               | Standard             |
| ----------------------- | ------------------------------------------------------------------------------------------ | -------------------- |
| `API_KEY`               | API-Key für externen Zugriff (Header `X-API-Key`)                                          | _(leer = kein Auth)_ |
| `ALLOW_UNAUTHENTICATED` | `true` erlaubt den Produktionsstart ohne `API_KEY` (bewusster Opt-out, nur hinter Gateway) | _(nicht gesetzt)_    |
| `PORT`                  | Server-Port                                                                                | `3000`               |
| `TRUST_PROXY`           | Reverse-Proxy-Vertrauen für `X-Forwarded-For` (`false`, `true`, Hop-Anzahl, Subnetzliste)  | _(aus)_              |

**Produktionsstart:** Mit `NODE_ENV=production` (Docker-Image-Standard) verweigert der Server den Start, wenn
`API_KEY` fehlt oder leer ist, und beendet sich mit Exit-Code 1 und einer Fehlermeldung. Ohne `NODE_ENV=production`
(lokale Entwicklung, `npm run dev`) bleibt die API ohne `API_KEY` offen und loggt nur eine Warnung. Wer
produktiv bewusst ohne Auth laufen will, setzt zusätzlich `ALLOW_UNAUTHENTICATED=true`.

**Reverse Proxy:** Hinter einem Reverse Proxy sieht der Server sonst nur die Proxy-Adresse: alle Clients teilen
sich ein Rate-Limit-Fenster und Logs zeigen die Proxy-IP. Mit `TRUST_PROXY` wird `X-Forwarded-For` ausgewertet.
Erlaubt sind `false` (Standard, auch leer oder `0`), eine Hop-Anzahl wie `1` (empfohlen: Anzahl der vorgeschalteten
Proxys), eine kommagetrennte Liste aus `loopback`, `linklocal`, `uniquelocal`, IP-Adressen oder CIDR-Subnetzen
(z. B. `10.0.0.0/8`) sowie `true`. **`true` nur verwenden, wenn der Server ausschließlich über den Proxy erreichbar
ist**, der den Header überschreibt: sonst kann jeder Client seine Adresse fälschen und das Rate-Limit umgehen.
Ein ungültiger Wert beendet den Start mit Exit-Code 1. Siehe [Sicherheit](docs/SECURITY.md#backend-reverse-proxy-trust_proxy).

**Betriebsgrenze:** Gartenplaner ist für genau **eine** Server-Instanz ausgelegt (JSON-Dateien, In-Process-Locks,
In-Memory-Rate-Limit). Siehe [Architektur](docs/ARCHITECTURE.md#betriebsgrenzen).

## Erinnerungen und Benachrichtigungen (Opt-in)

Optional können überfällige Aufgaben per Webhook (z. B. n8n) oder Browser-Benachrichtigung gemeldet werden.
Beides ist **standardmäßig aus** und erfordert ausdrückliches Opt-in. Die Datenschutz- und Opt-in-Regeln sind
dokumentiert in [Sicherheit: Datenschutz- und Opt-in-Regeln](docs/SECURITY.md#datenschutz--und-opt-in-regeln-f%C3%BCr-erinnerungen-und-benachrichtigungen).

Kurzfassung:

- **Webhook (#353):** Nur aktiv, wenn `REMINDER_WEBHOOK_URL` gesetzt ist (HTTPS, HMAC optional, Payload minimal).
- **Browser-Benachrichtigungen (#354):** Nur aktiv, wenn Nutzer im UI Opt-in setzt + Browser-Berechtigung erteilt.

## Entwicklung und Coding Agents

Setup, Prüfungen und PR-Ablauf: [CONTRIBUTING.md](CONTRIBUTING.md).
Agent-Anleitung: [AGENTS.md](AGENTS.md).
Code-Einstiegspunkte: [Architektur](docs/ARCHITECTURE.md).
Releases und Docker-Tags: [Release-Prozess](docs/RELEASING.md), [Changelog](CHANGELOG.md).
