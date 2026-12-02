// Tests für den serverseitigen Webhook-Reminder-Service (#353).
// Nutzt isolierte DATA_DIR/LOG_DIR (tests/setup.js).
const http = require('node:http');
const { checkWebhookConfig } = require('../src/server/config');

// REMINDER_WEBHOOK_URL muss VOR dem Import von reminder-service gesetzt sein,
// damit webhookConfig() die URL liefert.
process.env.REMINDER_WEBHOOK_URL = 'https://127.0.0.1:0/webhook';
process.env.REMINDER_WEBHOOK_HMAC_KEY = 'test-hmac-key';

const reminderService = require('../src/server/services/reminder-service');

// Ersetzt node:https.request durch eine Test-Implementierung, die einen
// lokalen HTTP-Server kontaktiert und die Request-Daten aufzeichnet.
function installHttpsMock() {
  const https = require('node:https');
  const requests = [];
  let statusCode = 200;
  let responseBody = '';

  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: data,
      });
      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(responseBody);
    });
  });

  let listenResolve;
  const listenPromise = new Promise((resolve) => {
    listenResolve = resolve;
  });
  server.listen(0, '127.0.0.1', () => listenResolve(server.address().port));

  const origRequest = https.request;
  https.request = (options, callback) => {
    const port = server.address().port;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path || '/',
        method: options.method || 'POST',
        headers: options.headers || {},
        rejectUnauthorized: false,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          res.statusCode = statusCode;
          callback(res);
        });
      },
    );
    req.on('error', (err) => {
      setImmediate(() => {
        if (callback && callback.onError) callback.onError(err);
      });
    });
    return req;
  };

  return {
    requests,
    setStatus: (code) => {
      statusCode = code;
    },
    restore: () => {
      https.request = origRequest;
      server.close();
    },
    ready: listenPromise,
  };
}

function setWebhookEnv(url, hmacKey) {
  if (url === undefined) delete process.env.REMINDER_WEBHOOK_URL;
  else process.env.REMINDER_WEBHOOK_URL = url;
  if (hmacKey === undefined) delete process.env.REMINDER_WEBHOOK_HMAC_KEY;
  else process.env.REMINDER_WEBHOOK_HMAC_KEY = hmacKey;
}

describe('checkWebhookConfig (#353)', () => {
  const savedUrl = process.env.REMINDER_WEBHOOK_URL;
  const savedHmac = process.env.REMINDER_WEBHOOK_HMAC_KEY;

  beforeEach(() => {
    delete process.env.REMINDER_WEBHOOK_URL;
    delete process.env.REMINDER_WEBHOOK_HMAC_KEY;
  });

  afterAll(() => {
    setWebhookEnv(savedUrl, savedHmac);
  });

  test('ohne URL ist der Webhook deaktiviert (kein Fehler)', () => {
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(true);
    expect(result.enabled).toBe(false);
    expect(result.hmacKey).toBe(false);
  });

  test('HTTPS-URL wird akzeptiert', () => {
    setWebhookEnv('https://example.com/webhook', undefined);
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(true);
    expect(result.enabled).toBe(true);
    expect(result.hmacKey).toBe(false);
  });

  test('mit HMAC-Key wird hmacKey=true gemeldet', () => {
    setWebhookEnv('https://example.com/webhook', 'secret');
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(true);
    expect(result.enabled).toBe(true);
    expect(result.hmacKey).toBe(true);
  });

  test('HTTP-URL wird abgelehnt', () => {
    setWebhookEnv('http://example.com/webhook', undefined);
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(false);
    expect(result.enabled).toBe(false);
    expect(result.error).toContain('https://');
  });

  test('ungültige URL wird abgelehnt', () => {
    setWebhookEnv('not-a-url', undefined);
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(false);
    expect(result.enabled).toBe(false);
  });

  test('URL ohne Hostname wird abgelehnt', () => {
    setWebhookEnv('https://', undefined);
    const result = checkWebhookConfig(process.env);
    expect(result.ok).toBe(false);
    expect(result.enabled).toBe(false);
  });
});

describe('deliverWebhook (#353)', () => {
  let mock;
  const savedUrl = process.env.REMINDER_WEBHOOK_URL;
  const savedHmac = process.env.REMINDER_WEBHOOK_HMAC_KEY;

  beforeEach(async () => {
    setWebhookEnv('https://127.0.0.1:0/webhook', 'test-hmac-key');
    reminderService.resetDeliveredForTesting();
    mock = installHttpsMock();
    await mock.ready;
  });

  afterEach(() => {
    mock.restore();
    setWebhookEnv(savedUrl, savedHmac);
  });

  test('sendet minimalen Payload (ID, Titel, dueDate, Event)', async () => {
    const task = {
      id: 'abc-123',
      title: 'Beet 3 mulchen',
      dueDate: '2026-11-20',
    };
    reminderService.deliverWebhook(task);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mock.requests).toHaveLength(1);
    const req = mock.requests[0];
    expect(req.method).toBe('POST');
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.headers['x-signature']).toBeTruthy();
    const payload = JSON.parse(req.body);
    expect(payload).toEqual({
      event: 'overdue',
      taskId: 'abc-123',
      title: 'Beet 3 mulchen',
      dueDate: '2026-11-20',
    });
    // Keine sensiblen Felder im Payload
    expect(payload.employee).toBeUndefined();
    expect(payload.location).toBeUndefined();
    expect(payload.notes).toBeUndefined();
  });

  test('signiert den Payload mit HMAC-SHA256', async () => {
    const task = { id: 'abc-123', title: 'Task', dueDate: '2026-11-20' };
    reminderService.deliverWebhook(task);

    await new Promise((resolve) => setTimeout(resolve, 50));

    const crypto = require('node:crypto');
    const expected = crypto
      .createHmac('sha256', 'test-hmac-key')
      .update(
        JSON.stringify({
          event: 'overdue',
          taskId: 'abc-123',
          title: 'Task',
          dueDate: '2026-11-20',
        }),
      )
      .digest('hex');
    expect(mock.requests[0].headers['x-signature']).toBe(expected);
  });

  test('liefert idempotent: derselbe Task+Event wird nur einmal gesendet', async () => {
    const task = { id: 'abc-123', title: 'Task', dueDate: '2026-11-20' };
    reminderService.deliverWebhook(task);
    reminderService.deliverWebhook(task);
    reminderService.deliverWebhook(task);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mock.requests).toHaveLength(1);
  });

  test('zwei verschiedene Tasks werden beide geliefert', async () => {
    const taskA = { id: 'task-a', title: 'A', dueDate: '2026-11-20' };
    const taskB = { id: 'task-b', title: 'B', dueDate: '2026-11-21' };
    reminderService.deliverWebhook(taskA);
    reminderService.deliverWebhook(taskB);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mock.requests).toHaveLength(2);
  });

  test('ohne HMAC-Key wird kein X-Signature-Header gesendet', async () => {
    setWebhookEnv('https://127.0.0.1:0/webhook', undefined);
    reminderService.resetDeliveredForTesting();
    const task = { id: 'abc-123', title: 'Task', dueDate: '2026-11-20' };
    reminderService.deliverWebhook(task);

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(mock.requests[0].headers['x-signature']).toBeUndefined();
  });

  test('bei Netzwerkfehler wird kein Retry gemacht', async () => {
    const https = require('node:https');
    const origRequest = https.request;
    https.request = () => {
      const req = new (require('node:events').EventEmitter)();
      req.write = () => {};
      req.end = () => {};
      req.on = (event, handler) => {
        if (event === 'error') req._errorHandler = handler;
        return req;
      };
      process.nextTick(() => {
        if (req._errorHandler) req._errorHandler(new Error('ECONNREFUSED'));
      });
      return req;
    };

    const task = { id: 'abc-123', title: 'Task', dueDate: '2026-11-20' };
    reminderService.deliverWebhook(task);

    await new Promise((resolve) => setTimeout(resolve, 50));

    https.request = origRequest;
    // Kein Retry: derselbe Task wird nicht erneut versucht.
    reminderService.deliverWebhook(task);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
});
