// Tests für notifications.js (#354): Browser-Benachrichtigungen für überfällige Aufgaben.
// Die echten klassischen Skripte laufen in jsdom per vm; GartenPlaner ist ein Stub,
// window.Notification wird vom Test simuliert (jsdom kennt window.Notification nicht).
// app.js wird bewusst nicht geladen, da es auf DOMContentLoaded automatisch init() auslöst.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');

function createBrowser({ html = '' }) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: 'outside-only',
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  return {
    dom,
    window,
    document: window.document,
    load(...files) {
      for (const file of files) {
        const filename = path.join(ROOT, 'src/js', file);
        new vm.Script(fs.readFileSync(filename, 'utf8'), {
          filename,
        }).runInContext(dom.getInternalVMContext());
      }
    },
    run(code) {
      return new vm.Script(code).runInContext(dom.getInternalVMContext());
    },
    close() {
      dom.window.close();
    },
  };
}

let savedNotification;

function setupNotification() {
  const notifications = [];
  class FakeNotification {
    constructor(title, options) {
      this.title = title;
      this.options = options;
      notifications.push({ title, options });
    }
    static requestPermission() {
      return Promise.resolve('granted');
    }
  }
  savedNotification = global.Notification;

  const browser = createBrowser({
    html: `<button id="notificationsToggleBtn"></button>
      <p id="notificationsStatus"></p>`,
  });
  const { window } = browser;
  window.Notification = FakeNotification;
  window.Notification.permission = 'default';

  window.GP = { debug: () => {} };
  window.localStorage.clear();

  // Stub-Klasse, damit task-filters.js und notifications.js am Prototype hängen können.
  // Instanz wird im vm-Kontext erstellt, dann von außen überschrieben (wie frontend-state.test.js).
  browser.run('class GartenPlaner {}');
  browser.load('task-filters.js', 'notifications.js');

  // Erzeugt GartenPlaner-Instanz im vm-Kontext und gibt sie zurück.
  const app = browser.run('new GartenPlaner()');
  Object.assign(app, {
    tasks: [],
    archivedTasks: [],
    showArchive: false,
    todayString: () => {
      const d = new Date();
      return [
        String(d.getFullYear()).padStart(4, '0'),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
      ].join('-');
    },
    showNotification: jest.fn(),
    announce: jest.fn(),
  });

  window.gartenPlaner = app;
  app.initNotifications();

  const restore = () => {
    global.Notification = savedNotification;
    browser.close();
  };

  return { app, window, document: window.document, notifications, restore };
}

afterEach(() => {
  jest.restoreAllMocks();
  if (savedNotification !== undefined) {
    global.Notification = savedNotification;
    savedNotification = undefined;
  }
});

describe('Browser-Benachrichtigungen (#354)', () => {
  test('Opt-in ist standardmäßig aus', () => {
    const { app, window, restore } = setupNotification();
    expect(app._notificationsEnabled).toBe(false);
    expect(window.localStorage.getItem('gp_notifications_optin')).toBeNull();
    restore();
  });

  test('Bei Klick auf Aktivieren wird Notification.requestPermission aufgerufen', () => {
    const { window, document, restore } = setupNotification();
    const btn = document.getElementById('notificationsToggleBtn');
    const requestSpy = jest.spyOn(window.Notification, 'requestPermission');
    btn.click();
    expect(requestSpy).toHaveBeenCalled();
    restore();
  });

  test('Nach granted-Berechtigung ist Opt-in aktiv und localStorage gesetzt', () => {
    const { app, window, document, restore } = setupNotification();
    const btn = document.getElementById('notificationsToggleBtn');
    btn.click();
    return new Promise((resolve) => {
      setTimeout(() => {
        expect(app._notificationsEnabled).toBe(true);
        expect(window.localStorage.getItem('gp_notifications_optin')).toBe(
          'true',
        );
        expect(window.localStorage.getItem('gp_notifications_permission')).toBe(
          'granted',
        );
        restore();
        resolve();
      }, 10);
    });
  });

  test('checkOverdueNotifications zeigt Benachrichtigungen für überfällige Tasks', () => {
    const { app, window, restore, notifications } = setupNotification();
    app._notificationsEnabled = true;
    window.Notification.permission = 'granted';
    const today = app.todayString();
    app.tasks = [
      {
        id: 't1',
        title: 'Beet mulchen',
        dueDate: '2020-01-01',
        status: 'pending',
      },
      { id: 't2', title: 'Hecke schneiden', dueDate: today, status: 'pending' },
      {
        id: 't3',
        title: 'Erledigt',
        dueDate: '2020-01-01',
        status: 'completed',
      },
    ];
    app.checkOverdueNotifications();
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe('Überfällige Aufgabe');
    expect(notifications[0].options.body).toBe('Beet mulchen');
    expect(notifications[0].options.tag).toBe('gp-overdue-t1');
    restore();
  });

  test('checkOverdueNotifications sendet nichts, wenn Opt-in aus', () => {
    const { app, restore, notifications } = setupNotification();
    app._notificationsEnabled = false;
    app.tasks = [
      {
        id: 't1',
        title: 'Beet mulchen',
        dueDate: '2020-01-01',
        status: 'pending',
      },
    ];
    app.checkOverdueNotifications();
    expect(notifications).toHaveLength(0);
    restore();
  });

  test('Deaktivieren setzt localStorage auf false und stoppt den Intervall', () => {
    const { app, window, document, restore } = setupNotification();
    app._notificationsEnabled = true;
    window.localStorage.setItem('gp_notifications_optin', 'true');
    const btn = document.getElementById('notificationsToggleBtn');
    btn.click();
    return new Promise((resolve) => {
      setTimeout(() => {
        expect(app._notificationsEnabled).toBe(false);
        expect(window.localStorage.getItem('gp_notifications_optin')).toBe(
          'false',
        );
        expect(app._notificationsTimer).toBeNull();
        restore();
        resolve();
      }, 10);
    });
  });
});
