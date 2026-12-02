// notifications.js - Browser-Benachrichtigungen für überfällige Aufgaben (#354).
// Extends GartenPlaner.prototype - muss NACH app.js geladen werden.
// Keine async/defer im Script-Tag; folgt den klassischen Frontend-Skripten.
//
// Opt-in-Regeln (docs/SECURITY.md):
// - Nur aktiv, wenn der Nutzer den Opt-in-Schalter betätigt UND
//   Notification.requestPermission() => 'grant'.
// - localStorage-Key: gp_notifications_optin ('true'/'false').
// - requestPermission() wird NUR auf Klick aufgerufen, nie automatisch.
// - Prüfung beim Laden und im Intervall (15 Min) auf überfällige Aufgaben.
// - Lokale Inhalte nur (Titel, dueDate), keine Netzwerk-Kommunikation.
// - CSP unverändert (script-src 'self' bleibt).

const CHECK_INTERVAL_MS = 15 * 60 * 1000; // 15 Minuten
const OPTIN_KEY = "gp_notifications_optin";
const PERMISSION_KEY = "gp_notifications_permission";

// localStorage-Referenz einmal beim Laden sichern (funktioniert auch in
// asynchronen Callbacks, die außerhalb des jsdom-vm-Kontexts laufen).
const storage = window.localStorage;

GartenPlaner.prototype.initNotifications = function () {
	// DOM-Elemente für den Opt-in-Toggle (im Dashboard / Einstellungen).
	const toggleBtn = document.getElementById("notificationsToggleBtn");
	const statusText = document.getElementById("notificationsStatus");

	this._notificationsTimer = null;
	this._notificationsEnabled =
		storage.getItem(OPTIN_KEY) === "true" &&
		Notification.permission === "granted";

	if (toggleBtn) {
		toggleBtn.addEventListener("click", () => this._toggleNotifications());
		this._renderToggleState(toggleBtn, statusText);
	}

	// Einmal beim Laden prüfen, dann im Intervall.
	this.checkOverdueNotifications();
	this._startNotificationsInterval();
};

GartenPlaner.prototype._toggleNotifications = function () {
	const toggleBtn = document.getElementById("notificationsToggleBtn");
	const statusText = document.getElementById("notificationsStatus");

	if (this._notificationsEnabled) {
		// Deaktivieren: localStorage auf false setzen.
		storage.setItem(OPTIN_KEY, "false");
		this._notificationsEnabled = false;
		this._renderToggleState(toggleBtn, statusText);
		this._stopNotificationsInterval();
		this.showNotification?.("Browser-Benachrichtigungen deaktiviert", "info");
		return;
	}

	// Aktivieren: erst Browser-Berechtigung einholen (nur auf Nutzeraktion).
	if (!("Notification" in window)) {
		this.showNotification?.(
			"Browser-Benachrichtigungen werden nicht unterstützt",
			"error",
		);
		return;
	}

	Notification.requestPermission().then((permission) => {
		if (permission === "granted") {
			storage.setItem(OPTIN_KEY, "true");
			storage.setItem(PERMISSION_KEY, permission);
			this._notificationsEnabled = true;
			this._renderToggleState(toggleBtn, statusText);
			this._startNotificationsInterval();
			this.checkOverdueNotifications();
			this.showNotification?.("Browser-Benachrichtigungen aktiviert", "info");
		} else if (permission === "denied") {
			storage.setItem(OPTIN_KEY, "false");
			storage.setItem(PERMISSION_KEY, permission);
			this._notificationsEnabled = false;
			this._renderToggleState(toggleBtn, statusText);
			this.showNotification?.(
				"Benachrichtigungen wurden blockiert. In den Browser-Einstellungen erlauben.",
				"error",
			);
		} else {
			// 'default': Nutzer hat nicht entschieden.
			storage.setItem(OPTIN_KEY, "false");
			this._notificationsEnabled = false;
			this._renderToggleState(toggleBtn, statusText);
			this.showNotification?.(
				"Benachrichtigungen wurden nicht erteilt",
				"info",
			);
		}
	});
};

GartenPlaner.prototype._renderToggleState = function (toggleBtn, statusText) {
	if (!toggleBtn) return;

	const enabled = this._notificationsEnabled;
	toggleBtn.textContent = enabled
		? "🔕 Browser-Benachrichtigungen deaktivieren"
		: "🔔 Browser-Benachrichtigungen aktivieren";
	toggleBtn.setAttribute("aria-pressed", String(enabled));
	toggleBtn.classList.toggle("btn-active", enabled);

	if (statusText) {
		if (!("Notification" in window)) {
			statusText.textContent = "Nicht unterstützt";
			return;
		}
		if (enabled) {
			statusText.textContent =
				"Aktiv – Sie werden über überfällige Aufgaben benachrichtigt.";
		} else if (Notification.permission === "denied") {
			statusText.textContent =
				"Von Ihnen blockiert (Browser-Einstellungen ändern).";
		} else if (storage.getItem(OPTIN_KEY) === "true") {
			statusText.textContent = "Berechtigung noch nicht erteilt.";
		} else {
			statusText.textContent =
				"Inaktiv – überfällige Aufgaben werden nicht angezeigt.";
		}
	}
};

GartenPlaner.prototype._startNotificationsInterval = function () {
	this._stopNotificationsInterval();
	this._notificationsTimer = setInterval(() => {
		this.checkOverdueNotifications();
	}, CHECK_INTERVAL_MS);
};

GartenPlaner.prototype._stopNotificationsInterval = function () {
	if (this._notificationsTimer) {
		clearInterval(this._notificationsTimer);
		this._notificationsTimer = null;
	}
};

// Prüft überfällige Aufgaben und zeigt Browser-Benachrichtigungen an.
// Nur wenn Opt-in aktiv und permission 'granted'.
GartenPlaner.prototype.checkOverdueNotifications = function () {
	if (!this._notificationsEnabled) return;
	if (!("Notification" in window) || Notification.permission !== "granted")
		return;

	const today = this.todayString
		? this.todayString()
		: new Date().toISOString().slice(0, 10);
	const tasks = (this.showArchive ? this.archivedTasks : this.tasks) || [];
	const overdue = tasks.filter(
		(t) => t.dueDate && t.dueDate < today && t.status !== "completed",
	);

	// Datenminimierung: nur Titel und dueDate in der Benachrichtigung.
	for (const task of overdue) {
		new Notification("Überfällige Aufgabe", {
			body: task.title || "",
			tag: `gp-overdue-${task.id}`, // ersetzte frühere Benachrichtigung derselben Aufgabe
			icon: "/favicon.svg",
		});
	}

	if (overdue.length > 0 && this.announce) {
		this.announce(
			`${overdue.length} überfällige Aufgabe${
				overdue.length > 1 ? "n" : ""
			} erinnert an fällige Gartenarbeiten.`,
		);
	}
};
