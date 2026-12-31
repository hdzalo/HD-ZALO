# AutoZaloSMS

Chrome extension package branded as **AutoZaloSMS**, prepared from the supplied Zalo extension build.

## Current package status
- Branding: AutoZaloSMS; black icon with white HD lettering.
- Legacy Firebase project configuration has been removed from the prepared package.
- `firebase-config.js` is intentionally blank until a separate AutoZaloSMS Firebase project is created.
- The supplied archive is a built extension bundle, not the original source project. Admin/Member authentication and management must be securely rebuilt and tested before production use.

## Install (once the extension files are added)
1. Open `chrome://extensions/` in Chrome and enable Developer mode.
2. Click **Load unpacked** and select the folder containing `manifest.json`.

## Firebase security
Create a completely separate Firebase project for AutoZaloSMS. Do not reuse the old project's credentials or database. Never put service-account private keys in browser code. Before enabling Admin/Member access, replace the legacy Firestore password lookup with Firebase Authentication, trusted server-side role assignment (for example, Cloud Functions/custom claims), and restrictive Firestore Security Rules.

## Original build limitation
The provided ZIP contains compiled JavaScript bundles and extension runtime files, but no editable source project. Feature parity and secure Admin/Member behavior therefore require auditing and rebuilding the backend/authentication layer; this README does not claim that those flows are already operational.


## Windows LAN IP binding
- Member accounts are bound to one private LAN IPv4 address read by the Windows native helper (for example, `192.168.1.25`); the public internet IP and Machine ID are not used for this binding.
- The extension ZIP includes `install-native-host.ps1` and `native-host.ps1`. First load the extension in Chrome, open `chrome://extensions`, copy the AutoZaloSMS extension ID, then run `install-native-host.ps1` with PowerShell and paste that ID.
- Fully close and reopen Chrome after installing the helper. Member login then reads the LAN IP from Windows and sends it to the API.
- Admin can use **Xóa khóa IP** to release the saved LAN IP and revoke current sessions.
- A LAN IP is not a permanent hardware identity. If the router changes the PC's DHCP address, Admin must release the old IP binding before the member signs in again. Two PCs on the same LAN can share the same LAN network context, so this method is a network-address lock, not cryptographic proof of a physical PC.
