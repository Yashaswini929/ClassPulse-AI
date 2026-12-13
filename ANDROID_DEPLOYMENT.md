# ClassPulse AI — Android Mobile Packaging Guide

ClassPulse AI is built with a mobile-first responsive layout, Web App Manifest (`/public/manifest.json`), and Capacitor configuration (`/capacitor.config.ts`) so it can be installed directly as a Progressive Web App (PWA) or compiled into a native Android APK / Google Play AAB.

## Prerequisites
- Node.js 20+
- Android Studio (with Android SDK & Platform Tools)
- Production URL (`APP_URL`) deployed over HTTPS with Firebase Auth authorized domains configured

## Option 1: Native Android APK / AAB via Capacitor
1. Build the production web bundle:
   ```bash
   npm run build
   ```
2. Install Capacitor CLI & Android runtime locally:
   ```bash
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npx cap add android
   ```
3. Sync web assets & open Android Studio:
   ```bash
   npx cap sync android
   npx cap open android
   ```
4. Add camera/microphone permissions in `android/app/src/main/AndroidManifest.xml` for online video classrooms:
   ```xml
   <uses-permission android:name="android.permission.INTERNET" />
   <uses-permission android:name="android.permission.CAMERA" />
   <uses-permission android:name="android.permission.RECORD_AUDIO" />
   <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
   ```
5. Build a signed APK or Android App Bundle (`.aab`) in Android Studio via **Build > Generate Signed Bundle / APK**.

## Option 2: Android TWA / Chrome Installable PWA
Open the deployed HTTPS URL in Chrome on Android and tap **Install App** / **Add to Home screen** using `/public/manifest.json`.
