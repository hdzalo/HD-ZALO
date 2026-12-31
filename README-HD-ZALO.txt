AutoZaloSMS — Chrome Extension
==========================

Branding changes in this package:
- Extension name: AutoZaloSMS
- Icon: white “HD” on black background (16/48/128 px)
- New local cache namespace: hdzalo-store
- Legacy Firebase project configuration removed.
- Firebase config is now loaded from firebase-config.js.

INSTALL
1. Extract this ZIP to a folder.
2. Open chrome://extensions/ and enable Developer mode.
3. Choose “Load unpacked” and select this folder (the folder containing manifest.json).

FIREBASE STATUS
The extension is intentionally NOT connected to the old Firebase project.
Edit firebase-config.js with the Web app config from a NEW Firebase project.
Do not put service-account private keys in this file.

IMPORTANT SECURITY AUDIT
The supplied built bundle implements its own user lookup against Firestore and
compares a password field stored in each users/{uid} document. It creates user
UIDs in the client and writes user records directly. This is not Firebase Auth,
and copying it unchanged to a new database would expose member passwords or
allow privilege escalation if permissive Firestore rules were used. The bundle
also contains no source project, so a secure replacement backend cannot be
reliably implemented from the supplied ZIP alone.

The UI and existing extension workflows are retained in this branded build,
but Admin/Member login and management must NOT be enabled against a production
Firebase project until the authentication and Firestore rules are redesigned
(e.g. Firebase Authentication + trusted Cloud Functions/role claims + restrictive
Firestore Security Rules). This avoids copying the old security weakness.

No old Firebase project IDs, API config, users, or credentials are included.
