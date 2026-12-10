const crypto = require("crypto");

const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

initializeApp();
const db = getFirestore();

const DEVICE_SECRET = defineSecret("DEVICE_SECRET");

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const DOOR_OPEN_ALERT_MS = 2 * 60 * 1000;

// Backend threshold check (checkTelemetryThresholds below) - independent of
// whatever the device's own firmware does, and re-alerts on every run while
// a reading stays out of range, rather than firing once and going quiet.
const TEMP_MIN_C = 2;
const TEMP_MAX_C = 10;
const HUM_MAX_PCT = 50;
const TELEMETRY_STALE_MS = 5 * 60 * 1000;

// Looks up the device's owner and sends a push notification to every token
// they've registered. Swallows lookup/delivery failures - a missing owner or
// a dead push token should never fail the Firestore write that triggered it.
async function notifyOwner(deviceId, title, body) {
  const deviceSnap = await db.collection("devices").doc(deviceId).get();
  const ownerUid = deviceSnap.data()?.ownerUid;
  if (!ownerUid) {
    return;
  }

  const userSnap = await db.collection("users").doc(ownerUid).get();
  const userData = userSnap.data();
  if (userData?.notificationsMuted) {
    return;
  }

  const tokens = userData?.pushTokens;
  if (!Array.isArray(tokens) || tokens.length === 0) {
    return;
  }

  const messages = tokens.map((to) => ({ to, title, body, sound: "default" }));
  await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(messages),
  });
}

// Maps the device's event "type" to the Firestore subcollection it's
// stored in under devices/{deviceId}. Keys match firebase_publish_event()'s
// "type" argument in the firmware 1:1 (see exam/exam/src/firebase.c).
const SUBCOLLECTION_BY_TYPE = {
  telemetry: "telemetry",
  door: "doorEvents",
  alert: "alerts",
  alarm: "alarms",
};

function secretsMatch(provided, expected) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);

  // Buffers of different length would throw in timingSafeEqual; comparing
  // against a fixed-length buffer first avoids leaking the length
  // difference through an early return.
  if (a.length !== b.length) {
    crypto.timingSafeEqual(b, b);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

exports.ingest = onRequest({ secrets: [DEVICE_SECRET] }, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("Method not allowed");
    return;
  }

  const authHeader = req.get("Authorization") || "";
  const provided = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

  if (!secretsMatch(provided, DEVICE_SECRET.value())) {
    res.status(401).send("Unauthorized");
    return;
  }

  const { deviceId, type, payload } = req.body || {};
  const subcollection = SUBCOLLECTION_BY_TYPE[type];

  if (
    typeof deviceId !== "string" ||
    deviceId.length === 0 ||
    !subcollection ||
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    console.log("ingest rejected: bad request", JSON.stringify({ deviceId, type }));
    res.status(400).send("Bad request");
    return;
  }

  const deviceRef = db.collection("devices").doc(deviceId);
  const batch = db.batch();

  batch.set(
    deviceRef.collection(subcollection).doc(),
    { ...payload, receivedAt: FieldValue.serverTimestamp() }
  );

  const deviceUpdate = { lastSeen: FieldValue.serverTimestamp() };

  if (type === "telemetry") {
    // Mirrors the latest reading onto the device doc so
    // checkTelemetryThresholds can check it with one cheap query per device,
    // instead of a collection-group query across every device's telemetry
    // subcollection.
    deviceUpdate.lastTelemetry = {
      temp_c: payload.temp_c,
      hum_pct: payload.hum_pct,
      ts: payload.ts,
    };
  }

  // Dotted keys like "currentState.armed" are NOT treated as nested field
  // paths by set(..., {merge: true}) (that's an update()-only behavior) -
  // they'd be stored as a literal field named "currentState.armed" instead.
  // So currentState is read back and merged in JS, then written as a whole
  // object, same as before.
  if (type === "door" || (type === "alarm" && (payload.event === "armed" || payload.event === "disarmed"))) {
    const existingSnap = await deviceRef.get();
    const existingState = existingSnap.data()?.currentState ?? {};

    if (type === "door") {
      // currentState.armed is intentionally left untouched here - the door
      // payload's own "armed" field doesn't reliably track whether the
      // system is armed (e.g. it can read false while an intrusion is still
      // unresolved). The "armed"/"disarmed" alarm events below are the
      // single source of truth for that field instead.
      deviceUpdate.currentState = { ...existingState, door: payload.state, ts: payload.ts };
      if (payload.state === "closed") {
        // Clears the "already notified" flag from checkDoorLeftOpen so the
        // next time the door is left open past the threshold, it alerts again.
        deviceUpdate.doorAlertSent = false;
      }
    } else {
      deviceUpdate.currentState = { ...existingState, armed: payload.event === "armed" };
    }
  }

  // merge:true only ever touches the fields above - it never overwrites
  // ownerUid, which only the app's "claim" write (see firestore.rules) is
  // allowed to set.
  batch.set(deviceRef, deviceUpdate, { merge: true });

  await batch.commit();
  res.status(204).send();
});

// Covers temp/humidity-high (and any other threshold) alerts: the firmware
// already writes one of these whenever a sensor crosses its threshold.
exports.onAlertCreated = onDocumentCreated(
  "devices/{deviceId}/alerts/{alertId}",
  async (event) => {
    const data = event.data?.data();
    if (!data) {
      return;
    }

    const value =
      data.value_c != null
        ? `${data.value_c.toFixed(1)}°C`
        : data.value_pct != null
          ? `${data.value_pct.toFixed(0)}%`
          : "";

    await notifyOwner(
      event.params.deviceId,
      "Fridge alert",
      `${data.sensor} ${data.state}${value ? ` (${value})` : ""}`
    );
  }
);

// Covers intrusion and other discrete alarm events written by the firmware.
exports.onAlarmCreated = onDocumentCreated(
  "devices/{deviceId}/alarms/{alarmId}",
  async (event) => {
    const data = event.data?.data();
    if (!data) {
      return;
    }

    await notifyOwner(event.params.deviceId, "Fridge alarm", data.event ?? "Alarm triggered");
  }
);

// Covers "door left open": there's no firmware event for this, so it's
// detected here by polling currentState.door against DOOR_OPEN_ALERT_MS.
// doorAlertSent dedupes repeat notifications for the same open door, and is
// cleared by the ingest handler above as soon as the door closes again.
exports.checkDoorLeftOpen = onSchedule("every 1 minutes", async () => {
  const snap = await db.collection("devices").where("currentState.door", "==", "open").get();
  const now = Date.now();

  await Promise.all(
    snap.docs.map(async (deviceDoc) => {
      const data = deviceDoc.data();
      if (data.doorAlertSent) {
        return;
      }

      const openedAtMs = (data.currentState?.ts ?? 0) * 1000;
      if (!openedAtMs || now - openedAtMs < DOOR_OPEN_ALERT_MS) {
        return;
      }

      await deviceDoc.ref.set({ doorAlertSent: true }, { merge: true });
      await notifyOwner(
        deviceDoc.id,
        "Fridge door open",
        "The fridge door has been open for a while."
      );
    })
  );
});

// Backend-side temperature/humidity threshold check, independent of the
// device's own (edge-triggered, fire-once) alert logic: this re-alerts on
// every run while a reading stays out of range, instead of going quiet after
// the first crossing.
exports.checkTelemetryThresholds = onSchedule("every 2 minutes", async () => {
  const snap = await db.collection("devices").get();
  const nowMs = Date.now();
  const nowSeconds = Math.floor(nowMs / 1000);

  await Promise.all(
    snap.docs.map(async (deviceDoc) => {
      const data = deviceDoc.data();
      const lastTelemetry = data.lastTelemetry;
      if (!lastTelemetry) {
        return;
      }

      // lastSeen is a server-side timestamp set by ingest on every event, so
      // (unlike the device's own self-reported "ts") it can't be wrong due
      // to a device clock that hasn't synced yet. If the device has gone
      // quiet, stop alerting on its last known reading instead of re-firing
      // on stale data forever.
      const lastSeenMs = data.lastSeen?.toMillis?.() ?? 0;
      if (!lastSeenMs || nowMs - lastSeenMs > TELEMETRY_STALE_MS) {
        return;
      }

      const alerts = [];

      if (typeof lastTelemetry.temp_c === "number") {
        if (lastTelemetry.temp_c > TEMP_MAX_C) {
          alerts.push({ sensor: "temp", state: "high", value_c: lastTelemetry.temp_c });
        } else if (lastTelemetry.temp_c < TEMP_MIN_C) {
          alerts.push({ sensor: "temp", state: "low", value_c: lastTelemetry.temp_c });
        }
      }

      if (typeof lastTelemetry.hum_pct === "number" && lastTelemetry.hum_pct > HUM_MAX_PCT) {
        alerts.push({ sensor: "humidity", state: "high", value_pct: lastTelemetry.hum_pct });
      }

      await Promise.all(
        alerts.map(async (alert) => {
          await deviceDoc.ref.collection("alerts").add({
            ...alert,
            ts: nowSeconds,
            receivedAt: FieldValue.serverTimestamp(),
          });
          // onAlertCreated (above) picks up this new document and sends the
          // push notification - no need to call notifyOwner directly here.
        })
      );
    })
  );
});
