# Fridge Monitor

An IoT fridge monitoring and security app built with Expo/React Native and
Firebase. A Zephyr-based device (ESP32-S3) reports temperature, humidity,
door state, and alarm events to a Firebase backend, which notifies the
owner by push notification and shows live status in the mobile app.

## Project structure

- `src/app` — screens, routed with `expo-router` (login, device linking, dashboard).
- `src/components` — `Dashboard` and `LinkDevice`.
- `src/lib` — Firebase client setup (`firebase.ts`) and push notification registration (`notifications.ts`).
- `functions` — Firebase Cloud Functions: `ingest` (receives device events), `onAlertCreated`/`onAlarmCreated` (push notifications), `checkDoorLeftOpen` and `checkTelemetryThresholds` (scheduled checks).
- `firestore.rules` — security rules for the Firestore data model.
- `rapport` — exam report chapters (LaTeX).

## Running the app

1. Copy `.env.example` to `.env.local` and fill in your Firebase web app config.
2. `npm install`
3. `npx expo start` (or `--web` / `--android` / `--ios`)

Push notifications require a native build (not Expo Go/web) and an EAS
project linked via `npx eas init`.

## Deploying the backend

```bash
npx firebase deploy --only firestore:rules,functions
```

`functions` requires a `DEVICE_SECRET` secret configured in Firebase
(`firebase functions:secrets:set DEVICE_SECRET`) — this is the bearer
token the device authenticates to `ingest` with.

## Building for Android (Play Store)

```bash
npx eas build --platform android --profile production
```

Produces a signed `.aab` for upload to Google Play Console. Requires
`npx eas init` once, and an Android keystore (EAS will prompt to
generate one on first build).
