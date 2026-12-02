// reminder-service.js - Server-seitiger in-process Timer für überfällige Aufgaben (#353).
// Prüft in einem Intervall überfällige Aufgaben und liefert sie idempotent an einen
// externen HTTPS-Webhook (z. B. n8n). Inaktiv, wenn REMINDER_WEBHOOK_URL nicht gesetzt ist.

const https = require('node:https');
const crypto = require('node:crypto');
const { logger } = require('../logger');
const { listTasks } = require('./task-service');
const { parseDueFilter } = require('../validation/task-validator');

// Payload darf nur minimale Daten enthalten (docs/SECURITY.md Datenminimierung).
// Keine Mitarbeiternamen, Standorte, Notizen, Teilaufgaben, Pflanzenreferenzen.
const EVENT_TYPE = 'overdue';

// Idempotenz-Key: Task-ID + Event-Typ. Einmaliger Versuch pro Event, kein Retry, keine Queue.
const delivered = new Set();

let timer = null;
let enabled = false;

function webhookConfig() {
    return {
        url: process.env.REMINDER_WEBHOOK_URL || '',
        hmacKey: process.env.REMINDER_WEBHOOK_HMAC_KEY || '',
    };
}

function isEnabled() {
    const { url } = webhookConfig();
    return Boolean(url && url.startsWith('https://'));
}

// Stellt sicher, dass der konfigurierte Webhook eine HTTPS-URL ist.
// Für Tests: startReminderTimer wirft bei ungültiger URL.
function validateWebhookConfig() {
    const { url } = webhookConfig();
    if (!url) return { ok: true, enabled: false };
    if (!url.startsWith('https://')) {
        return {
            ok: false,
            error: 'REMINDER_WEBHOOK_URL muss mit https:// beginnen (kein HTTP, keine Redirects)',
        };
    }
    return { ok: true, enabled: true };
}

function makeSignature(payload) {
    const { hmacKey } = webhookConfig();
    if (!hmacKey) return null;
    return crypto.createHmac('sha256', hmacKey).update(JSON.stringify(payload)).digest('hex');
}

function deliverWebhook(task) {
    const { url } = webhookConfig();
    if (!isEnabled() || !url) return;

    const payload = {
        event: EVENT_TYPE,
        taskId: task.id,
        title: task.title || '',
        dueDate: task.dueDate || null,
    };

    const idempotencyKey = `${task.id}:${EVENT_TYPE}`;
    if (delivered.has(idempotencyKey)) return;
    delivered.add(idempotencyKey);

    const body = JSON.stringify(payload);
    const signature = makeSignature(payload);

    const reqOptions = {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
        },
        timeout: 5000, // ≤ 5 s Connect + Response (docs/SECURITY.md)
        followRedirect: false,
        rejectUnauthorized: true, // HTTPS nur, selbstsignierte Zertifikate abgelehnt
    };

    const parsed = new URL(url);
    if (signature) {
        reqOptions.headers['X-Signature'] = signature;
    }

    const req = https.request(
        {
            hostname: parsed.hostname,
            port: parsed.port || 443,
            path: parsed.pathname + (parsed.search || ''),
            ...reqOptions,
        },
        (res) => {
            // Antwortkörper konsumieren, damit der Socket freigegeben wird.
            res.resume();
            // Keine URL/Token im Log (docs/SECURITY.md: keine Secrets in Logs).
            if (res.statusCode >= 200 && res.statusCode < 300) {
                logger.info(
                    { event: EVENT_TYPE, taskId: task.id, status: res.statusCode },
                    'reminder webhook delivered',
                );
            } else {
                logger.warn(
                    { event: EVENT_TYPE, taskId: task.id, status: res.statusCode },
                    'reminder webhook delivery failed',
                );
            }
        },
    );

    req.on('error', (err) => {
        // Generische Fehlerklasse, keine Payload-Details im Log.
        logger.error({ event: EVENT_TYPE, taskId: task.id, error: err.code }, 'reminder webhook delivery error');
    });

    req.on('timeout', () => {
        req.destroy(new Error('ETIMEDOUT'));
    });

    req.write(body);
    req.end();
}

// Prüft alle überfälligen Aufgaben und liefert die noch nicht zugestellten.
function checkOverdueTasks() {
    if (!enabled) return;
    const parsed = parseDueFilter({ dueFrom: null, dueTo: yesterdayString(), sort: null });
    if (!parsed.valid) return;
    const tasks = listTasks({}, parsed.filter);
    // tasks kann ein paginiertes Objekt sein; für den Webhook brauchen wir alle.
    const all = Array.isArray(tasks) ? tasks : tasks.items || [];
    for (const task of all) {
        deliverWebhook(task);
    }
}

function yesterdayString() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return [
        String(d.getFullYear()).padStart(4, '0'),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
    ].join('-');
}

function startReminderTimer(intervalMs = 15 * 60 * 1000) {
    const config = validateWebhookConfig();
    if (!config.ok) {
        throw new Error(config.error);
    }
    enabled = config.enabled;
    if (!enabled) return;

    if (timer) clearInterval(timer);
    // Einmal sofort beim Start prüfen, dann im Intervall.
    checkOverdueTasks();
    timer = setInterval(checkOverdueTasks, intervalMs);
    logger.info({ intervalMs }, 'reminder webhook timer started');
}

function stopReminderTimer() {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
    enabled = false;
}

function resetDeliveredForTesting() {
    delivered.clear();
}

module.exports = {
    EVENT_TYPE,
    webhookConfig,
    isEnabled,
    validateWebhookConfig,
    deliverWebhook,
    checkOverdueTasks,
    startReminderTimer,
    stopReminderTimer,
    resetDeliveredForTesting,
};
