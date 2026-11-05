# HD ZALO

Chrome extension package branded as **HD ZALO**, prepared from the supplied Zalo extension build.

## Current package status
- Branding: HD ZALO; black icon with white HD lettering.
- Legacy Firebase project configuration has been removed from the prepared package.
- `firebase-config.js` is intentionally blank until a separate HD ZALO Firebase project is created.
- The supplied archive is a built extension bundle, not the original source project. Admin/Member authentication and management must be securely rebuilt and tested before production use.

## Install (once the extension files are added)
1. Open `chrome://extensions/` in Chrome and enable Developer mode.
2. Click **Load unpacked** and select the folder containing `manifest.json`.

## Firebase security
Create a completely separate Firebase project for HD ZALO. Do not reuse the old project's credentials or database. Never put service-account private keys in browser code. Before enabling Admin/Member access, replace the legacy Firestore password lookup with Firebase Authentication, trusted server-side role assignment (for example, Cloud Functions/custom claims), and restrictive Firestore Security Rules.

## Original build limitation
The provided ZIP contains compiled JavaScript bundles and extension runtime files, but no editable source project. Feature parity and secure Admin/Member behavior therefore require auditing and rebuilding the backend/authentication layer; this README does not claim that those flows are already operational.
