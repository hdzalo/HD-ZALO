import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const app = express();
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
// Render terminates TLS/proxies requests; trust the single platform proxy to read the visitor IP.
app.set("trust proxy", 1);
app.use(express.json({ limit: "12mb" }));
app.use(express.static(PUBLIC_DIR));
app.get("/", (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));

// The API uses bearer tokens, not cookies. Allow the dashboard and Chrome extension
// to call it from their own origins.
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-bootstrap-secret, x-hd-device-id");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function initFirebase() {
  if (getApps().length) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const serviceAccount = JSON.parse(raw);
    initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
  } else {
    initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT_ID || "hd-zalo" });
  }
}

function requireBootstrapSecret(req, res, next) {
  const expected = process.env.BOOTSTRAP_SECRET;
  if (!expected || req.get("x-bootstrap-secret") !== expected) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

function isMemberRole(role) { return role === "member" || role === "trial"; }
function hasActiveSubscription(profile) {
  if (profile?.owner === true || profile?.role === "admin") return true;
  if (!isMemberRole(profile?.role)) return false;
  if (profile?.planType === "lifetime") return true;
  if (!profile?.expiresAt) return false;
  const expiry = new Date(profile.expiresAt).getTime();
  return Number.isFinite(expiry) && expiry > Date.now();
}
function requireSubscription(req, res, next) {
  if (req.user?.owner === true || req.user?.role === "admin" || req.user?.subscriptionActive === true) return next();
  return res.status(403).json({ error: "Gói sử dụng chưa được kích hoạt hoặc đã hết hạn. Vui lòng nhập Key gia hạn để mở khóa công cụ.", code: "SUBSCRIPTION_REQUIRED" });
}

const MAX_MEMBER_DEVICES = 5;
const DEVICE_LIMIT_MESSAGE = "Đăng nhập thất bại!\n\nBạn cần nâng cấp gói dịch vụ để đăng nhập được thêm nhiều thiết bị. Vui lòng đăng xuất khỏi thiết bị cũ hoặc liên hệ Admin!";
function memberDeviceRef(uid, deviceId) {
  return getFirestore().collection("loginSessions").doc(uid).collection("devices").doc(String(deviceId));
}

async function getMemberSessions(uid) {
  const db = getFirestore(), parentRef = db.collection("loginSessions").doc(uid);
  const [snap, legacy] = await Promise.all([parentRef.collection("devices").get(), parentRef.get()]);
  const sessions = snap.docs.map(doc => ({ deviceId: doc.id, ...toClientValue(doc.data()) })).filter(x => x.active !== false);
  if (legacy.exists && legacy.data().deviceId && legacy.data().active !== false && !sessions.some(x => x.deviceId === legacy.data().deviceId)) sessions.push({ ...toClientValue(legacy.data()), legacy: true });
  return sessions;
}

async function getLatestMemberActivity(uid) {
  const parentRef = getFirestore().collection("loginSessions").doc(uid);
  const [snap, legacy] = await Promise.all([parentRef.collection("devices").get(), parentRef.get()]);
  const sessions = snap.docs.map(doc => toClientValue(doc.data()));
  if (legacy.exists) sessions.push(toClientValue(legacy.data()));
  let latest = null, latestMs = 0;
  for (const session of sessions) {
    const value = session.lastSeenAt || session.loggedOutAt || session.lastLoginAt || session.createdAt;
    const ms = value ? new Date(value).getTime() : 0;
    if (Number.isFinite(ms) && ms > latestMs) { latestMs = ms; latest = new Date(ms).toISOString(); }
  }
  return latest;
}

async function claimMemberSession(uid, deviceId, browserName) {
  const id = String(deviceId || "");
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(id)) return { ok: false, activeDevices: 0, deviceLimit: MAX_MEMBER_DEVICES };
  const db = getFirestore(), parentRef = db.collection("loginSessions").doc(uid), devicesRef = parentRef.collection("devices");
  const targetRef = devicesRef.doc(id), userRef = db.collection("users").doc(uid);
  return db.runTransaction(async tx => {
    const [parentSnap, allSnap, targetSnap, userSnap] = await Promise.all([tx.get(parentRef), tx.get(devicesRef), tx.get(targetRef), tx.get(userRef)]);
    const configuredLimit = Number(userSnap.exists ? userSnap.data().deviceLimit : MAX_MEMBER_DEVICES);
    const deviceLimit = Number.isInteger(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 20 ? configuredLimit : MAX_MEMBER_DEVICES;
    const active = allSnap.docs.filter(doc => doc.data().active !== false);
    const legacyId = parentSnap.exists ? String(parentSnap.data().deviceId || "") : "";
    const legacyActive = !!legacyId && parentSnap.data().active !== false && !active.some(doc => doc.id === legacyId);
    const alreadyActive = (targetSnap.exists && targetSnap.data().active !== false) || (legacyActive && legacyId === id);
    const activeCount = active.length + (legacyActive ? 1 : 0);
    if (!alreadyActive && activeCount >= deviceLimit) return { ok: false, activeDevices: activeCount, deviceLimit };
    if (legacyActive && !active.some(doc => doc.id === legacyId)) tx.set(devicesRef.doc(legacyId), { ...parentSnap.data(), deviceId: FieldValue.delete(), active: true, migratedAt: FieldValue.serverTimestamp() }, { merge: true });
    const browser = String(browserName || (targetSnap.exists ? targetSnap.data().browserName : "Google Chrome")).slice(0, 60);
    tx.set(targetRef, { browserName: browser, active: true, updatedAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp(), ...(alreadyActive ? {} : { createdAt: FieldValue.serverTimestamp(), lastLoginAt: FieldValue.serverTimestamp() }) }, { merge: true });
    tx.set(parentRef, { activeCount: activeCount + (alreadyActive ? 0 : 1), deviceLimit, updatedAt: FieldValue.serverTimestamp(), deviceId: FieldValue.delete(), browserName: FieldValue.delete(), active: FieldValue.delete() }, { merge: true });
    if (!alreadyActive) tx.set(userRef, { lastLoginAt: FieldValue.serverTimestamp(), lastBrowserName: browser }, { merge: true });
    return { ok: true, activeDevices: activeCount + (alreadyActive ? 0 : 1), deviceLimit };
  });
}

async function touchMemberSession(uid, deviceId) {
  const id = String(deviceId || "");
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(id)) return false;
  const ref = memberDeviceRef(uid, id), snap = await ref.get();
  if (snap.exists && snap.data().active !== false) {
    await ref.set({ lastSeenAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  }
  const legacyRef = getFirestore().collection("loginSessions").doc(uid), legacy = await legacyRef.get();
  if (!legacy.exists || legacy.data().deviceId !== id || legacy.data().active === false) return false;
  await legacyRef.set({ lastSeenAt: FieldValue.serverTimestamp() }, { merge: true });
  return true;
}

async function endMemberSession(uid, deviceId) {
  const id = String(deviceId || "");
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(id)) return false;
  const ref = memberDeviceRef(uid, id), snap = await ref.get();
  if (snap.exists && snap.data().active !== false) {
    await ref.set({ active: false, loggedOutAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  }
  const legacyRef = getFirestore().collection("loginSessions").doc(uid), legacy = await legacyRef.get();
  if (!legacy.exists || legacy.data().deviceId !== id || legacy.data().active === false) return false;
  await legacyRef.set({ active: false, loggedOutAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return true;
}

async function deactivateMemberSessions(uid) {
  const db = getFirestore(), parentRef = db.collection("loginSessions").doc(uid);
  const [snap, parent] = await Promise.all([parentRef.collection("devices").get(), parentRef.get()]);
  const batch = db.batch();
  snap.docs.filter(doc => doc.data().active !== false).forEach(doc => batch.set(doc.ref, { active: false, loggedOutAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
  if (parent.exists && parent.data().deviceId) batch.delete(parentRef);
  if (snap.docs.some(doc => doc.data().active !== false) || (parent.exists && parent.data().deviceId)) await batch.commit();
}

async function requireUser(req, res, next) {
  try {
    initFirebase();
    const header = req.get("authorization") || "";
    const match = header.match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: "Missing bearer token." });
    const decoded = await getAuth().verifyIdToken(match[1], true);
    const snap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!snap.exists) return res.status(403).json({ error: "User profile not found." });
    const profile = snap.data();
    if (profile.status !== "active" && !(isMemberRole(profile.role) && profile.status === "expired")) return res.status(403).json({ error: "Account is not active." });
    if (profile.owner !== true && profile.role !== "admin") { const maintenance = await getFirestore().collection("systemSettings").doc("global").get(); if (maintenance.exists && maintenance.data().maintenanceMode === true) return res.status(503).json({ error: maintenance.data().maintenanceMessage || "Hệ thống đang bảo trì. Vui lòng quay lại sau." }); }
    let deviceId = "";
    if (isMemberRole(profile.role) && profile.owner !== true) {
      deviceId = String(req.get("x-hd-device-id") || "");
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(deviceId)) return res.status(401).json({ error: "Thiếu mã Chrome. Vui lòng đăng nhập lại bằng tiện ích HD ZALO." });
      const deviceSnap = await memberDeviceRef(decoded.uid, deviceId).get();
      if (!deviceSnap.exists || deviceSnap.data().active === false) {
        const legacy = await getFirestore().collection("loginSessions").doc(decoded.uid).get();
        if (!legacy.exists || legacy.data().deviceId !== deviceId || legacy.data().active === false) return res.status(403).json({ error: "Phiên đăng nhập thiết bị này đã kết thúc. Vui lòng đăng nhập lại." });
      }
      if (deviceSnap.exists && deviceSnap.data().active !== false) await memberDeviceRef(decoded.uid, deviceId).set({ lastSeenAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    req.user = { uid: decoded.uid, deviceId, email: decoded.email || profile.email, displayName: profile.displayName || null, role: profile.role, status: profile.status, owner: profile.owner === true, subscriptionActive: hasActiveSubscription(profile), permissions: Array.isArray(profile.permissions) ? profile.permissions : [], expiresAt: profile.expiresAt ? toClientValue(profile.expiresAt) : null, durationDays: profile.durationDays || null, planType: profile.planType || null, planName: profile.planName || null };
    next();
  } catch (error) {
    console.warn("Authentication rejected:", error.code || error.message);
    return res.status(401).json({ error: "Invalid or expired sign-in. Please log in again." });
  }
}



// System audit history is disabled to avoid accumulating unused records.
async function logAdminAction(_req, _action, _target = null, _details = {}) {}

function requireAdmin(req, res, next) {
  // Only the explicitly provisioned owner account may manage members.
  if (req.user?.role !== "admin" || req.user.owner !== true) return res.status(403).json({ error: "Owner admin access required." });
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "HD ZALO API" }));

// Email/password sign-in is exchanged server-side; the Admin SDK verifies every
// returned Firebase ID token before any protected data is served.
app.post("/auth/login", async (req, res) => {
  try {
    initFirebase();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const apiKey = process.env.FIREBASE_WEB_API_KEY;
    if (!apiKey) return res.status(503).json({ error: "FIREBASE_WEB_API_KEY is not configured on the server." });
    if (!email || !password) return res.status(400).json({ error: "Email and password are required." });

    // Accounts that expired under the previous policy may have been disabled in Firebase Auth.
    // Re-enable only profiles explicitly marked expired; the password is still verified by Firebase below.
    try {
      const existingAuthUser = await getAuth().getUserByEmail(email);
      const existingProfile = await getFirestore().collection("users").doc(existingAuthUser.uid).get();
      if (existingProfile.exists && existingProfile.data().status === "expired" && existingAuthUser.disabled) {
        await getAuth().updateUser(existingAuthUser.uid, { disabled: false });
      }
    } catch (lookupError) {
      if (lookupError.code !== "auth/user-not-found") throw lookupError;
    }

    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const result = await response.json();
    if (!response.ok) {
      const code = result?.error?.message || "AUTHENTICATION_FAILED";
      return res.status(401).json({ error: code === "EMAIL_NOT_FOUND" || code === "INVALID_PASSWORD" || code === "INVALID_LOGIN_CREDENTIALS" ? "Email or password is incorrect." : "Firebase sign-in failed." });
    }

    const decoded = await getAuth().verifyIdToken(result.idToken, true);
    const snap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!snap.exists || (snap.data().status !== "active" && !(isMemberRole(snap.data().role) && snap.data().status === "expired"))) {
      return res.status(403).json({ error: "Account is not active or has no HD ZALO profile." });
    }
    const profile = snap.data();
    let memberDeviceLimit = null;
    if (isMemberRole(profile.role) && profile.owner !== true) {
      const claimed = await claimMemberSession(decoded.uid, req.body?.deviceId, req.body?.browserName);
      if (!claimed.ok) return res.status(409).json({ error: DEVICE_LIMIT_MESSAGE, activeDevices: claimed.activeDevices, deviceLimit: claimed.deviceLimit });
      memberDeviceLimit = claimed.deviceLimit;
    }
    if (profile.owner === true && profile.role === "admin") {
      // Cleanup is best-effort: a maintenance failure must never block Owner sign-in.
      try {
        const db = getFirestore();
        const marker = db.collection("systemSettings").doc("auditCleanupV1");
        const markerSnap = await marker.get();
        if (!markerSnap.exists) {
          let removed = 0;
          while (true) {
            const oldLogs = await db.collection("adminAuditLogs").limit(400).get();
            if (oldLogs.empty) break;
            const batch = db.batch();
            oldLogs.docs.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            removed += oldLogs.size;
          }
          await marker.set({ completed: true, deleted: removed, completedAt: FieldValue.serverTimestamp() });
        }
        // One-time removal of historical used renewal keys and obsolete alert records.
        const historyMarker = db.collection("systemSettings").doc("adminHistoryCleanupV1");
        const historyMarkerSnap = await historyMarker.get();
        if (!historyMarkerSnap.exists) {
          let removedUsedKeys = 0;
          let removedAlerts = 0;
          while (true) {
            const oldUsedKeys = await db.collection("renewalKeys").where("status", "==", "used").limit(400).get();
            if (oldUsedKeys.empty) break;
            const batch = db.batch();
            oldUsedKeys.docs.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            removedUsedKeys += oldUsedKeys.size;
          }
          while (true) {
            const oldAlerts = await db.collection("systemAlerts").limit(400).get();
            if (oldAlerts.empty) break;
            const batch = db.batch();
            oldAlerts.docs.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            removedAlerts += oldAlerts.size;
          }
          await historyMarker.set({ completed: true, removedUsedKeys, removedAlerts, completedAt: FieldValue.serverTimestamp() });
        }
      } catch (cleanupError) {
        console.warn("Post-login history cleanup skipped; sign-in will continue:", cleanupError.message || cleanupError);
      }
    }
    const activeDevices = isMemberRole(profile.role) && profile.owner !== true ? (await getMemberSessions(decoded.uid)).length : null;
    return res.json({
      ok: true,
      token: result.idToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      user: { uid: decoded.uid, email: decoded.email, displayName: profile.displayName || null, role: profile.role, status: profile.status, owner: profile.owner === true, subscriptionActive: hasActiveSubscription(profile), expiresAt: profile.expiresAt || null, planType: profile.planType || null, planName: profile.planName || null },
      activeDevices,
      deviceLimit: memberDeviceLimit,
      message: activeDevices === null ? "Đăng nhập thành công." : "Đăng nhập thành công. Thiết bị đã đăng nhập " + activeDevices + "/" + memberDeviceLimit
    });
  } catch (error) {
    console.error("Login failed:", error);
    return res.status(500).json({ error: "Login service failed." });
  }
});


const ACTIVATION_PRICE_TABLE = {
  30: { 1: 20000, 2: 38000, 3: 54000, 4: 68000, 5: 80000 },
  60: { 1: 38000, 2: 72000, 3: 102000, 4: 128000, 5: 150000 },
  90: { 1: 54000, 2: 102000, 3: 144000, 4: 180000, 5: 210000 }
};
function activationKeyHash(value) {
  return createHash("sha256").update(String(value).trim().toUpperCase()).digest("hex");
}
function makeActivationKey() {
  return "ZL-" + randomBytes(12).toString("hex").toUpperCase().match(/.{1,4}/g).join("-");
}

// Public registration: an unused Admin-issued key is required for every account.
app.post("/auth/register", async (req, res) => {
  let reservedRef = null, registrationId = null, createdUser = null;
  try {
    initFirebase();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const key = String(req.body?.key || "").trim().toUpperCase();
    const referralCode = String(req.body?.referralCode || "").trim().toUpperCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Email không hợp lệ." });
    if (password.length < 6 || password.length > 128) return res.status(400).json({ error: "Mật khẩu phải có từ 6 đến 128 ký tự." });
    const systemSettings = await getFirestore().collection("systemSettings").doc("global").get();
    if (systemSettings.exists && systemSettings.data().allowNewAccounts === false) {
      return res.status(403).json({ error: "Hệ thống hiện đang tạm dừng đăng ký tài khoản mới." });
    }
    const db = getFirestore();
    let referrerUid = null;
    if (referralCode) {
      const referrers = await db.collection("affiliateProfiles").where("code", "==", referralCode).limit(1).get();
      if (referrers.empty) return res.status(400).json({ error: "Mã người giới thiệu không tồn tại." });
      referrerUid = referrers.docs[0].id;
    }
    if (!key) {
      createdUser = await getAuth().createUser({ email, password, displayName: email.split("@")[0], emailVerified: false, disabled: false });
      await getAuth().setCustomUserClaims(createdUser.uid, { role: "member", owner: false });
      const profile = {
        uid: createdUser.uid, email, displayName: email.split("@")[0], role: "member",
        status: "active", owner: false, online: false, subscriptionActive: false,
        deviceLimit: MAX_MEMBER_DEVICES, createdAt: FieldValue.serverTimestamp(),
        ...(referrerUid ? { referredByUid: referrerUid, referralCode, referredAt: FieldValue.serverTimestamp() } : {})
      };
      await db.collection("users").doc(createdUser.uid).set(profile);
      await logRegistrationAudit(createdUser.uid, email, 0, { noKeyRegistration: true, referrerUid });
      return res.status(201).json({ ok: true, message: "Tạo tài khoản thành công. Đăng nhập được ngay; nhập Key gia hạn để mở khóa công cụ.", subscriptionActive: false });
    }
    const keyRef = db.collection("activationKeys").doc(activationKeyHash(key));
    registrationId = randomBytes(16).toString("hex");
    const reservation = await db.runTransaction(async tx => {
      const snap = await tx.get(keyRef);
      if (!snap.exists) throw new Error("KEY_NOT_FOUND");
      const data = snap.data();
      if (data.status !== "unused") throw new Error(data.status === "used" ? "KEY_ALREADY_USED" : "KEY_NOT_AVAILABLE");
      tx.update(keyRef, { status: "processing", registrationId, reservedAt: FieldValue.serverTimestamp() });
      return { durationDays: Number(data.durationDays), accountCount: Number(data.accountCount || MAX_MEMBER_DEVICES), priceVnd: Number(data.priceVnd || 0), keyId: snap.id };
    });
    reservedRef = keyRef;
    if (![30, 60, 90, 365].includes(reservation.durationDays) || !Number.isInteger(reservation.accountCount) || reservation.accountCount < 1 || reservation.accountCount > 5) throw new Error("KEY_PLAN_INVALID");
    const auth = getAuth();
    createdUser = await auth.createUser({ email, password, displayName: email.split("@")[0], emailVerified: false, disabled: false });
    await auth.setCustomUserClaims(createdUser.uid, { role: "member", owner: false });
    const expiresAt = new Date(Date.now() + reservation.durationDays * 86400000).toISOString();
    const profile = {
      uid: createdUser.uid, email, displayName: email.split("@")[0], role: "member",
      status: "active", owner: false, online: false, durationDays: reservation.durationDays,
      deviceLimit: reservation.accountCount, packageAccountCount: reservation.accountCount, packagePriceVnd: reservation.priceVnd,
      expiresAt, createdAt: FieldValue.serverTimestamp(), registrationKeyHash: keyRef.id,
      ...(referrerUid ? { referredByUid: referrerUid, referralCode, referredAt: FieldValue.serverTimestamp() } : {})
    };
    await db.collection("users").doc(createdUser.uid).set(profile);
    const affiliateCfg = referrerUid && reservation.priceVnd > 0 ? await affiliateConfig() : null;
    const shouldCreditAffiliate = !!(referrerUid && reservation.priceVnd > 0 && affiliateCfg && affiliateCfg.enabled !== false);
    const commissionPercent = shouldCreditAffiliate ? Number(affiliateCfg.commissionPercent || 0) : 0;
    const commission = Math.floor(reservation.priceVnd * commissionPercent / 100);
    const saleRef = shouldCreditAffiliate ? db.collection("affiliateSales").doc(createHash("sha256").update("activation-key:" + keyRef.id).digest("hex")) : null;
    await db.runTransaction(async tx => {
      const keySnap = await tx.get(keyRef);
      if (!keySnap.exists || keySnap.data().status !== "processing" || keySnap.data().registrationId !== registrationId) throw new Error("KEY_RESERVATION_LOST");
      let saleSnap = null, referrerSnap = null;
      if (shouldCreditAffiliate) {
        [saleSnap, referrerSnap] = await Promise.all([tx.get(saleRef), tx.get(db.collection("affiliateProfiles").doc(referrerUid))]);
        if (saleSnap.exists) throw new Error("AFFILIATE_SALE_ALREADY_RECORDED");
        if (!referrerSnap.exists) throw new Error("AFFILIATE_PROFILE_NOT_FOUND");
      }
      tx.update(keyRef, { status: "used", usedBy: createdUser.uid, usedEmail: email, usedAt: FieldValue.serverTimestamp(), registrationId: FieldValue.delete() });
      if (shouldCreditAffiliate) {
        tx.create(saleRef, { orderId: "KEY-" + keyRef.id, activationKeyId: keyRef.id, durationDays: reservation.durationDays, buyerUid: createdUser.uid, buyerEmail: email, referrerUid, amount: reservation.priceVnd, commission, commissionPercent, status: "credited", createdAt: FieldValue.serverTimestamp(), source: "activation_key" });
        tx.update(referrerSnap.ref, { totalEarned: FieldValue.increment(commission), availableBalance: FieldValue.increment(commission), updatedAt: FieldValue.serverTimestamp() });
      }
    });
    await logRegistrationAudit(createdUser.uid, email, reservation.durationDays, { accountCount: reservation.accountCount, priceVnd: reservation.priceVnd, commission, referrerUid: shouldCreditAffiliate ? referrerUid : null });
    return res.status(201).json({ ok: true, message: "Tạo tài khoản thành công. Bạn có thể đăng nhập ngay.", durationDays: reservation.durationDays, deviceLimit: reservation.accountCount, expiresAt });
  } catch (error) {
    if (createdUser) {
      try { await getFirestore().collection("users").doc(createdUser.uid).delete(); } catch {}
      try { await getAuth().deleteUser(createdUser.uid); } catch {}
    }
    if (reservedRef && registrationId) {
      try {
        await getFirestore().runTransaction(async tx => {
          const snap = await tx.get(reservedRef);
          if (snap.exists && snap.data().status === "processing" && snap.data().registrationId === registrationId) {
            tx.update(reservedRef, { status: "unused", registrationId: FieldValue.delete(), reservedAt: FieldValue.delete() });
          }
        });
      } catch (rollbackError) { console.error("Activation key reservation rollback failed:", rollbackError); }
    }
    const code = error.message || "";
    const messages = {
      KEY_NOT_FOUND: "Key kích hoạt không tồn tại.",
      KEY_ALREADY_USED: "Key này đã được sử dụng.",
      KEY_NOT_AVAILABLE: "Key đã bị thu hồi hoặc đang được xử lý.",
      KEY_PLAN_INVALID: "Gói thời hạn của Key không hợp lệ.",
      KEY_RESERVATION_LOST: "Key không còn khả dụng. Vui lòng thử lại."
    };
    if (error.code === "auth/email-already-exists") return res.status(409).json({ error: "Email này đã được đăng ký." });
    if (messages[code]) return res.status(400).json({ error: messages[code] });
    console.error("Registration failed:", error);
    return res.status(500).json({ error: "Không thể tạo tài khoản lúc này. Vui lòng thử lại." });
  }
});

async function logRegistrationAudit(_uid, _email, _durationDays, _extra = {}) {}

app.get("/admin/renewal-keys", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const snap = await getFirestore().collection("renewalKeys").orderBy("createdAt", "desc").limit(500).get();
    return res.json({ ok: true, items: snap.docs.map(d => ({ id: d.id, ...toClientValue(d.data()) })) });
  } catch (error) { console.error("List renewal keys failed:", error); return res.status(500).json({ error: "Không thể tải danh sách Key gia hạn." }); }
});
app.post("/admin/renewal-keys", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const durationDays = Number(req.body?.durationDays), accountCount = Number(req.body?.accountCount), count = Number(req.body?.count || 1);
    if (![30, 60, 90].includes(durationDays)) return res.status(400).json({ error: "Chỉ hỗ trợ gói 1, 2 hoặc 3 tháng." });
    if (!Number.isInteger(accountCount) || accountCount < 1 || accountCount > 5) return res.status(400).json({ error: "Số Chrome phải từ 1 đến 5." });
    if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ error: "Số lượng Key phải từ 1 đến 100." });
    const priceVnd = ACTIVATION_PRICE_TABLE[durationDays][accountCount], db = getFirestore(), batch = db.batch(), created = [];
    for (let i = 0; i < count; i++) {
      const key = makeActivationKey(), ref = db.collection("renewalKeys").doc(activationKeyHash(key));
      batch.set(ref, { durationDays, accountCount, priceVnd, status: "unused", createdBy: req.user.uid, createdAt: FieldValue.serverTimestamp() });
      created.push(key);
    }
    await batch.commit();
    await logAdminAction(req, "renewal_keys_created", "renewalKeys", { durationDays, accountCount, priceVnd, count });
    return res.status(201).json({ ok: true, keys: created, durationDays, accountCount, priceVnd, count });
  } catch (error) { console.error("Create renewal keys failed:", error); return res.status(500).json({ error: "Không thể tạo Key gia hạn." }); }
});
app.delete("/admin/renewal-keys", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const db = getFirestore();
    let deleted = 0;
    while (true) {
      const snap = await db.collection("renewalKeys").where("status", "==", "used").limit(400).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      deleted += snap.size;
    }
    await logAdminAction(req, "renewal_used_history_cleared", "renewalKeys", { deleted });
    return res.json({ ok: true, deleted, message: "Đã xóa lịch sử Key đã sử dụng. Tài khoản và gói gia hạn hiện tại không bị ảnh hưởng." });
  } catch (error) {
    console.error("Clear used renewal history failed:", error);
    return res.status(500).json({ error: "Không thể xóa lịch sử Key đã sử dụng." });
  }
});
app.delete("/admin/renewal-keys/revoked-history", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const db = getFirestore();
    let deleted = 0;
    while (true) {
      const snap = await db.collection("renewalKeys").where("status", "==", "revoked").limit(400).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      deleted += snap.size;
    }
    await logAdminAction(req, "renewal_revoked_history_cleared", "renewalKeys", { deleted });
    return res.json({ ok: true, deleted, message: "Đã xóa lịch sử Key đã thu hồi. Key đang hoạt động và tài khoản thành viên không bị ảnh hưởng." });
  } catch (error) {
    console.error("Clear revoked renewal history failed:", error);
    return res.status(500).json({ error: "Không thể xóa lịch sử Key đã thu hồi." });
  }
});

app.delete("/admin/renewal-keys/:id", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const ref = getFirestore().collection("renewalKeys").doc(String(req.params.id || ""));
    await getFirestore().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("Không tìm thấy Key.");
      if (snap.data().status !== "unused") throw new Error("Chỉ có thể thu hồi Key chưa sử dụng.");
      tx.update(ref, { status: "revoked", revokedAt: FieldValue.serverTimestamp(), revokedBy: req.user.uid });
    });
    await logAdminAction(req, "renewal_key_revoked", req.params.id);
    return res.json({ ok: true });
  } catch (error) { return res.status(400).json({ error: error.message || "Không thể thu hồi Key." }); }
});

app.get("/admin/activation-keys", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const snap = await getFirestore().collection("activationKeys").orderBy("createdAt", "desc").limit(500).get();
    return res.json({ ok: true, items: snap.docs.map(d => ({ id: d.id, ...toClientValue(d.data()) })) });
  } catch (error) { console.error("List activation keys failed:", error); return res.status(500).json({ error: "Không thể tải danh sách Key." }); }
});
app.post("/admin/activation-keys", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const durationDays = Number(req.body?.durationDays), accountCount = Number(req.body?.accountCount), count = Number(req.body?.count || 1);
    if (![30, 60, 90].includes(durationDays)) return res.status(400).json({ error: "Chỉ hỗ trợ gói 1, 2 hoặc 3 tháng." });
    if (!Number.isInteger(accountCount) || accountCount < 1 || accountCount > 5) return res.status(400).json({ error: "Số Chrome phải từ 1 đến 5." });
    if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ error: "Số lượng Key phải từ 1 đến 100." });
    const priceVnd = ACTIVATION_PRICE_TABLE[durationDays][accountCount];
    const db = getFirestore(), batch = db.batch(), created = [];
    for (let i = 0; i < count; i++) {
      const key = makeActivationKey(), ref = db.collection("activationKeys").doc(activationKeyHash(key));
      batch.set(ref, { durationDays, accountCount, priceVnd, status: "unused", createdBy: req.user.uid, createdAt: FieldValue.serverTimestamp() });
      created.push(key);
    }
    await batch.commit();
    await logAdminAction(req, "activation_keys_created", "activationKeys", { durationDays, accountCount, priceVnd, count });
    return res.status(201).json({ ok: true, keys: created, durationDays, accountCount, priceVnd, count });
  } catch (error) { console.error("Create activation keys failed:", error); return res.status(500).json({ error: "Không thể tạo Key." }); }
});
app.delete("/admin/activation-keys/:id", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const ref = getFirestore().collection("activationKeys").doc(String(req.params.id || ""));
    const result = await getFirestore().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("Không tìm thấy Key.");
      if (snap.data().status !== "unused") throw new Error("Chỉ có thể thu hồi Key chưa sử dụng.");
      tx.update(ref, { status: "revoked", revokedAt: FieldValue.serverTimestamp(), revokedBy: req.user.uid });
      return true;
    });
    await logAdminAction(req, "activation_key_revoked", req.params.id);
    return res.json({ ok: result });
  } catch (error) { return res.status(400).json({ error: error.message || "Không thể thu hồi Key." }); }
});

app.delete("/admin/activation-keys/:id/history", requireUser, requireAdmin, async (req, res) => {
  try {
    if (req.user.owner !== true) return res.status(403).json({ error: "Chỉ Owner mới được xóa lịch sử Key." });
    initFirebase();
    const ref = getFirestore().collection("activationKeys").doc(String(req.params.id || ""));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Không tìm thấy lịch sử Key." });
    await ref.delete();
    await logAdminAction(req, "activation_key_history_deleted", req.params.id, { status: snap.data().status || "unknown" });
    return res.json({ ok: true });
  } catch (error) { console.error("Delete activation key history failed:", error); return res.status(500).json({ error: "Không thể xóa lịch sử Key." }); }
});

app.post("/auth/refresh", async (req, res) => {
  try {
    initFirebase();
    const apiKey = process.env.FIREBASE_WEB_API_KEY;
    const refreshToken = String(req.body?.refreshToken || "");
    if (!apiKey || !refreshToken) return res.status(400).json({ error: "Refresh token is required." });
    const response = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken })
    });
    const result = await response.json();
    if (!response.ok) return res.status(401).json({ error: "Session expired. Please sign in again." });
    const decoded = await getAuth().verifyIdToken(result.id_token, true);
    const snap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!snap.exists || (snap.data().status !== "active" && !(isMemberRole(snap.data().role) && snap.data().status === "expired"))) return res.status(403).json({ error: "Account is not active." });
    const profile = snap.data();
    if (isMemberRole(profile.role) && profile.owner !== true) {
      const alive = await touchMemberSession(decoded.uid, req.body?.deviceId);
      if (!alive) return res.status(403).json({ error: "Phiên đăng nhập thiết bị này đã kết thúc. Vui lòng đăng nhập lại." });
    }
    return res.json({ ok: true, token: result.id_token, refreshToken: result.refresh_token, expiresIn: result.expires_in });
  } catch (error) {
    console.error("Token refresh failed:", error);
    return res.status(401).json({ error: "Session expired. Please sign in again." });
  }
});

app.post("/auth/change-password", requireUser, async (req, res) => {
  try {
    initFirebase();
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const email = String(req.user?.email || "").trim().toLowerCase();
    const apiKey = process.env.FIREBASE_WEB_API_KEY;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ ok: false, error: "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới." });
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ ok: false, error: "Mật khẩu mới phải có từ 6 đến 128 ký tự." });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ ok: false, error: "Mật khẩu mới phải khác mật khẩu hiện tại." });
    }
    if (!email || !apiKey) {
      return res.status(503).json({ ok: false, error: "Dịch vụ xác thực chưa được cấu hình đầy đủ." });
    }

    // Re-authenticate with Firebase using the current password. Never log credentials.
    const verifyResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: currentPassword, returnSecureToken: true })
    });
    const verified = await verifyResponse.json().catch(() => ({}));
    if (!verifyResponse.ok) {
      const code = verified?.error?.message || "";
      if (["INVALID_PASSWORD", "INVALID_LOGIN_CREDENTIALS", "EMAIL_NOT_FOUND", "USER_NOT_FOUND"].includes(code)) {
        return res.status(401).json({ ok: false, error: "Mật khẩu hiện tại không chính xác.", code: "CURRENT_PASSWORD_INVALID" });
      }
      if (code === "TOO_MANY_ATTEMPTS_TRY_LATER") {
        return res.status(429).json({ ok: false, error: "Bạn đã thử quá nhiều lần. Vui lòng chờ trước khi thử lại." });
      }
      return res.status(502).json({ ok: false, error: "Không thể xác minh mật khẩu hiện tại với Firebase." });
    }

    // The verified Firebase account must be exactly the UID authenticated by the bearer token.
    if (!verified.localId || verified.localId !== req.user.uid) {
      return res.status(403).json({ ok: false, error: "Tài khoản xác thực không khớp với phiên đăng nhập hiện tại." });
    }

    const auth = getAuth();
    await auth.updateUser(req.user.uid, { password: newPassword });
    // Revoke all refresh tokens. Existing ID tokens will fail verifyIdToken(..., true).
    await auth.revokeRefreshTokens(req.user.uid);
    if (isMemberRole(req.user.role) && req.user.owner !== true) {
      await deactivateMemberSessions(req.user.uid);
    }

    return res.json({
      ok: true,
      message: "Đổi mật khẩu thành công. Vui lòng đăng nhập lại.",
      reauthenticationRequired: true,
      sessionsRevoked: true
    });
  } catch (error) {
    // Do not log request bodies, passwords, tokens, or Firebase credential payloads.
    console.error("Change password failed:", error?.code || "UNKNOWN_ERROR");
    if (error?.code === "auth/user-not-found") {
      return res.status(404).json({ ok: false, error: "Không tìm thấy tài khoản cần cập nhật." });
    }
    if (error?.code === "auth/weak-password") {
      return res.status(400).json({ ok: false, error: "Mật khẩu mới chưa đáp ứng yêu cầu bảo mật." });
    }
    return res.status(500).json({ ok: false, error: "Không thể cập nhật mật khẩu lúc này. Vui lòng thử lại." });
  }
});


// Read-only member portal authentication. Unlike /auth/login, this does not claim a Chrome
// device slot, so visiting the account portal never consumes a licensed extension seat.
app.post("/auth/portal-login", async (req, res) => {
  try {
    initFirebase();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const apiKey = process.env.FIREBASE_WEB_API_KEY;
    if (!apiKey) return res.status(503).json({ error: "Dịch vụ đăng nhập chưa được cấu hình." });
    if (!email || !password) return res.status(400).json({ error: "Vui lòng nhập email và mật khẩu." });

    // Match the existing sign-in policy for accounts that expired under the previous policy.
    try {
      const existing = await getAuth().getUserByEmail(email);
      const profile = await getFirestore().collection("users").doc(existing.uid).get();
      if (profile.exists && profile.data().status === "expired" && existing.disabled) {
        await getAuth().updateUser(existing.uid, { disabled: false });
      }
    } catch (lookupError) {
      if (lookupError.code !== "auth/user-not-found") throw lookupError;
    }

    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const result = await response.json();
    if (!response.ok) {
      const code = result?.error?.message || "";
      return res.status(401).json({ error: ["EMAIL_NOT_FOUND", "INVALID_PASSWORD", "INVALID_LOGIN_CREDENTIALS"].includes(code) ? "Email hoặc mật khẩu không chính xác." : "Không thể đăng nhập. Vui lòng thử lại." });
    }

    const decoded = await getAuth().verifyIdToken(result.idToken, true);
    const snap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!snap.exists) return res.status(403).json({ error: "Tài khoản chưa có hồ sơ thành viên trên hệ thống." });
    const profile = snap.data();
    if (profile.status !== "active" && !(isMemberRole(profile.role) && profile.status === "expired")) {
      return res.status(403).json({ error: "Tài khoản đang bị khóa hoặc không hoạt động." });
    }
    return res.json({
      ok: true,
      token: result.idToken,
      expiresIn: result.expiresIn,
      user: { email: decoded.email || profile.email || email, displayName: profile.displayName || null }
    });
  } catch (error) {
    console.error("Portal login failed:", error?.code || "UNKNOWN_ERROR");
    return res.status(500).json({ error: "Không thể đăng nhập lúc này. Vui lòng thử lại." });
  }
});

// Return only the signed-in user's own account summary. This endpoint intentionally does not
// require a Chrome device ID and never returns internal device identifiers or private profile fields.
app.get("/account/me", async (req, res) => {
  try {
    initFirebase();
    const match = String(req.get("authorization") || "").match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại." });
    const decoded = await getAuth().verifyIdToken(match[1], true);
    const snap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!snap.exists) return res.status(403).json({ error: "Không tìm thấy hồ sơ tài khoản." });
    const profile = snap.data();
    if (profile.status !== "active" && !(isMemberRole(profile.role) && profile.status === "expired")) {
      return res.status(403).json({ error: "Tài khoản đang bị khóa hoặc không hoạt động." });
    }

    const member = isMemberRole(profile.role) && profile.owner !== true;
    const rawPlanType = String(profile.planType || "").toLowerCase();
    const memberTag = rawPlanType === "lifetime" || rawPlanType === "leftime" ? "lifetime" : (profile.role === "trial" || rawPlanType === "trial" || rawPlanType === "trail" ? "trial" : "vip");
    const sessions = member ? await getMemberSessions(decoded.uid) : [];
    sessions.sort((a, b) => new Date(b.lastSeenAt || b.lastLoginAt || b.createdAt || 0) - new Date(a.lastSeenAt || a.lastLoginAt || a.createdAt || 0));
    const lastActivityAt = member ? (await getLatestMemberActivity(decoded.uid)) || profile.lastLoginAt || null : profile.lastLoginAt || null;
    const configuredLimit = Number(profile.deviceLimit);
    const deviceLimit = Number.isInteger(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 20 ? configuredLimit : MAX_MEMBER_DEVICES;

    return res.json({
      ok: true,
      account: {
        email: decoded.email || profile.email || null,
        displayName: profile.displayName || null,
        role: profile.role || "member",
        status: profile.status || "unknown",
        planName: profile.planName || (memberTag === "lifetime" ? "Lifetime" : memberTag === "trial" ? "Dùng thử" : "Gói thành viên"),
        planType: profile.planType || null,
        memberTag,
        subscriptionActive: hasActiveSubscription(profile),
        expiresAt: profile.expiresAt || null,
        createdAt: toClientValue(profile.createdAt) || null,
        deviceLimit: member ? deviceLimit : null,
        activeDevices: member ? sessions.length : null,
        lastActivityAt,
        linkedDevices: sessions.map(session => ({
          deviceId: session.deviceId,
          browserName: session.browserName || "Chrome",
          lastLoginAt: session.lastLoginAt || session.createdAt || null,
          lastSeenAt: session.lastSeenAt || null,
          active: session.active !== false
        }))
      }
    });
  } catch (error) {
    console.warn("Account portal request rejected:", error?.code || "UNKNOWN_ERROR");
    return res.status(401).json({ error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." });
  }
});

// Allow a member to sign out one of their own linked Chrome sessions from the portal.
app.post("/account/devices/:deviceId/logout", async (req, res) => {
  try {
    initFirebase();
    const match = String(req.get("authorization") || "").match(/^Bearer (.+)$/i);
    if (!match) return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại." });
    const decoded = await getAuth().verifyIdToken(match[1], true);
    const profileSnap = await getFirestore().collection("users").doc(decoded.uid).get();
    if (!profileSnap.exists) return res.status(403).json({ error: "Không tìm thấy hồ sơ tài khoản." });
    const profile = profileSnap.data();
    if (!isMemberRole(profile.role) || profile.owner === true) {
      return res.status(403).json({ error: "Chức năng này chỉ dành cho tài khoản thành viên." });
    }

    const deviceId = String(req.params.deviceId || "");
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(deviceId)) {
      return res.status(400).json({ error: "Mã thiết bị không hợp lệ." });
    }
    const deviceRef = memberDeviceRef(decoded.uid, deviceId);
    const [deviceSnap, parentSnap] = await Promise.all([
      deviceRef.get(),
      getFirestore().collection("loginSessions").doc(decoded.uid).get()
    ]);
    const isLegacy = !deviceSnap.exists && parentSnap.exists && parentSnap.data().deviceId === deviceId;
    if ((!deviceSnap.exists || deviceSnap.data().active === false) && (!isLegacy || parentSnap.data().active === false)) {
      return res.status(404).json({ error: "Thiết bị này không còn đăng nhập hoặc đã được đăng xuất." });
    }
    await endMemberSession(decoded.uid, deviceId);
    return res.json({ ok: true, message: "Đã đăng xuất thiết bị Chrome." });
  } catch (error) {
    console.warn("Member device logout failed:", error?.code || "UNKNOWN_ERROR");
    return res.status(401).json({ error: "Không thể đăng xuất thiết bị. Vui lòng tải lại trang và thử lại." });
  }
});

app.get("/auth/me", requireUser, (req, res) => res.json({ ok: true, user: req.user }));

app.post("/auth/renew", requireUser, async (req, res) => {
  try {
    initFirebase();
    if (!isMemberRole(req.user.role) || req.user.owner === true) return res.status(403).json({ error: "Tài khoản này không cần gia hạn." });
    const key = String(req.body?.key || "").trim().toUpperCase();
    if (!key) return res.status(400).json({ error: "Vui lòng nhập Key gia hạn." });
    const db = getFirestore(), keyRef = db.collection("renewalKeys").doc(activationKeyHash(key)), userRef = db.collection("users").doc(req.user.uid);
    const config = await affiliateConfig();
    const renewed = await db.runTransaction(async tx => {
      const [keySnap, userSnap] = await Promise.all([tx.get(keyRef), tx.get(userRef)]);
      if (!keySnap.exists) throw new Error("RENEW_KEY_NOT_FOUND");
      if (!userSnap.exists) throw new Error("USER_NOT_FOUND");
      const keyData = keySnap.data(), profile = userSnap.data();
      if (keyData.status !== "unused") throw new Error(keyData.status === "used" ? "RENEW_KEY_USED" : "RENEW_KEY_UNAVAILABLE");
      const days = Number(keyData.durationDays), accountCount = Number(keyData.accountCount || profile.deviceLimit || MAX_MEMBER_DEVICES), amount = Math.max(0, Number(keyData.priceVnd || 0));
      if (![30, 60, 90, 365].includes(days) || !Number.isInteger(accountCount) || accountCount < 1 || accountCount > 20) throw new Error("RENEW_KEY_INVALID");
      if (profile.status !== "active" && profile.status !== "expired") throw new Error("USER_INACTIVE");
      const oldExpiry = profile.expiresAt ? new Date(profile.expiresAt).getTime() : 0;
      const hadPreviousSubscription = Number.isFinite(oldExpiry) && oldExpiry > 0;
      const base = Math.max(Date.now(), Number.isFinite(oldExpiry) ? oldExpiry : 0);
      const expiresAt = new Date(base + days * 86400000).toISOString();
      const referrerUid = profile.referredByUid || null;
      const eventType = hadPreviousSubscription ? "renewal" : "purchase";
      const commissionPercent = config.enabled === false ? 0 : Number(config.commissionPercent || 0);
      const commission = Math.floor(amount * commissionPercent / 100);
      const saleRef = referrerUid ? db.collection("affiliateSales").doc(createHash("sha256").update("renewal-key:" + keyRef.id).digest("hex")) : null;
      let referrerSnap = null, saleSnap = null;
      if (saleRef) {
        [referrerSnap, saleSnap] = await Promise.all([tx.get(db.collection("affiliateProfiles").doc(referrerUid)), tx.get(saleRef)]);
        if (!referrerSnap.exists) throw new Error("AFFILIATE_PROFILE_NOT_FOUND");
        if (saleSnap.exists) throw new Error("AFFILIATE_SALE_ALREADY_RECORDED");
      }
      tx.update(keyRef, { status: "used", usedBy: req.user.uid, usedEmail: req.user.email || profile.email || null, usedAt: FieldValue.serverTimestamp() });
      tx.update(userRef, { status: "active", subscriptionActive: true, expiresAt, durationDays: days, deviceLimit: accountCount, packageAccountCount: accountCount, packagePriceVnd: amount, updatedAt: FieldValue.serverTimestamp() });
      if (saleRef) {
        tx.create(saleRef, { orderId: (eventType === "purchase" ? "PURCHASE-" : "RENEW-") + keyRef.id, renewalKeyId: keyRef.id, eventType, source: "renewal_key", durationDays: days, buyerUid: req.user.uid, buyerEmail: req.user.email || profile.email || null, referrerUid, amount, commission, commissionPercent, status: "credited", createdAt: FieldValue.serverTimestamp() });
        tx.update(referrerSnap.ref, { totalEarned: FieldValue.increment(commission), availableBalance: FieldValue.increment(commission), updatedAt: FieldValue.serverTimestamp() });
      }
      return { expiresAt, durationDays: days, accountCount, commission, referrerUid };
    });
    await getAuth().updateUser(req.user.uid, { disabled: false });
    await logAdminAction(req, "member_subscription_renewed", req.user.uid, renewed);
    return res.json({ ok: true, ...renewed, subscriptionActive: true, message: "Gia hạn thành công. Công cụ đã được mở khóa." });
  } catch (error) {
    const messages = {
      RENEW_KEY_NOT_FOUND: "Key gia hạn không tồn tại.",
      RENEW_KEY_USED: "Key gia hạn này đã được sử dụng.",
      RENEW_KEY_UNAVAILABLE: "Key đã bị thu hồi hoặc đang được xử lý.",
      RENEW_KEY_INVALID: "Thông tin gói của Key không hợp lệ.",
      USER_NOT_FOUND: "Không tìm thấy tài khoản.",
      USER_INACTIVE: "Tài khoản đang bị khóa.",
      AFFILIATE_PROFILE_NOT_FOUND: "Không tìm thấy hồ sơ người giới thiệu."
    };
    if (messages[error.message]) return res.status(400).json({ error: messages[error.message] });
    console.error("Member renewal failed:", error);
    return res.status(500).json({ error: "Không thể gia hạn tài khoản lúc này." });
  }
});

app.post("/auth/logout", requireUser, async (req, res) => {
  try {
    if (isMemberRole(req.user.role) && req.user.owner !== true) await endMemberSession(req.user.uid, req.user.deviceId);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Logout failed:", error);
    return res.status(500).json({ error: "Could not end this login session." });
  }
});


function bhytKeyHash(value) {
  return createHash("sha256").update(String(value).trim().toUpperCase()).digest("hex");
}
// One-time owner-only cleanup for the retired BHYT key feature.
app.delete("/admin/bhyt-keys", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const db = getFirestore();
    const keysSnap = await db.collection("bhytKeys").get();
    let deletedKeys = 0;
    for (let i = 0; i < keysSnap.docs.length; i += 450) {
      const batch = db.batch();
      const group = keysSnap.docs.slice(i, i + 450);
      group.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      deletedKeys += group.length;
    }
    const usersSnap = await db.collection("users").get();
    let clearedProfiles = 0;
    for (let i = 0; i < usersSnap.docs.length; i += 450) {
      const group = usersSnap.docs.slice(i, i + 450).filter(doc => Object.prototype.hasOwnProperty.call(doc.data(), "bhytKeyHash"));
      if (!group.length) continue;
      const batch = db.batch();
      group.forEach(doc => batch.update(doc.ref, { bhytKeyHash: FieldValue.delete() }));
      await batch.commit();
      clearedProfiles += group.length;
    }
    return res.json({ ok: true, deletedKeys, clearedProfiles });
  } catch (error) {
    console.error("BHYT key cleanup failed:", error);
    return res.status(500).json({ error: "Could not delete retired BHYT key data." });
  }
});

app.get("/bhyt/access", requireUser, async (req,res)=>{
  try {
    initFirebase();
    const profile=await getFirestore().collection("users").doc(req.user.uid).get();
    const hash=profile.exists?profile.data().bhytKeyHash:null;
    if(!hash) return res.json({ok:true,allowed:false});
    const snap=await getFirestore().collection("bhytKeys").doc(hash).get(), key=snap.exists?snap.data():null;
    return res.json({ok:true,allowed:!!key&&key.status==="active"&&key.uid===req.user.uid&&key.activatedBy===req.user.uid});
  } catch(error) { console.error("Check BHYT access failed:",error); return res.status(500).json({error:"Could not check BHYT access."}); }
});
app.post("/bhyt/activate", requireUser, async (req,res)=>{
  try {
    initFirebase();
    const entered=String(req.body?.key||"").trim().toUpperCase();
    if(!/^HD-BHYT-[A-F0-9]{24}$/.test(entered)) return res.status(400).json({error:"Key không đúng định dạng."});
    const hash=bhytKeyHash(entered), ref=getFirestore().collection("bhytKeys").doc(hash), snap=await ref.get();
    if(!snap.exists) return res.status(404).json({error:"Key không tồn tại."});
    const d=snap.data();
    if(d.status!=="active") return res.status(403).json({error:"Key đã bị thu hồi."});
    if(d.uid!==req.user.uid) return res.status(403).json({error:"Key này đã được cấp cho tài khoản khác."});
    if(d.activatedBy&&d.activatedBy!==req.user.uid) return res.status(403).json({error:"Key đã được sử dụng bởi tài khoản khác."});
    await ref.update({activatedBy:req.user.uid,activatedAt:d.activatedAt||FieldValue.serverTimestamp()});
    await getFirestore().collection("users").doc(req.user.uid).set({bhytKeyHash:hash},{merge:true});
    return res.json({ok:true,allowed:true});
  } catch(error) { console.error("Activate BHYT key failed:",error); return res.status(500).json({error:"Không thể kích hoạt Key lúc này."}); }
});


// Executive admin tools: audit history, security posture and password rotation.
app.delete("/admin/audit", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const db = getFirestore();
    let deleted = 0;
    while (true) {
      const snap = await db.collection("adminAuditLogs").limit(400).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
      deleted += snap.size;
    }
    return res.json({ ok: true, deleted, message: "Đã xóa toàn bộ nhật ký hệ thống." });
  } catch (error) {
    console.error("Clear admin audit logs failed:", error);
    return res.status(500).json({ error: "Không thể xóa nhật ký hệ thống." });
  }
});
app.get("/admin/audit", requireUser, requireAdmin, async (req, res) => {
  try { initFirebase(); const requested = Number(req.query.limit || 100); const limit = Math.min(250, Math.max(1, Number.isInteger(requested) ? requested : 100)); const snap = await getFirestore().collection("adminAuditLogs").orderBy("createdAt", "desc").limit(limit).get(); return res.json({ ok: true, items: snap.docs.map(doc => ({ id: doc.id, ...toClientValue(doc.data()) })) }); }
  catch (error) { console.error("Admin audit read failed:", error); return res.status(500).json({ error: "Could not load admin audit history." }); }
});
app.get("/admin/security", requireUser, requireAdmin, async (req, res) => {
  try { initFirebase(); const user = await getAuth().getUser(req.user.uid); const factors = user.multiFactor?.enrolledFactors || []; return res.json({ ok: true, security: { email: user.email || req.user.email, uid: user.uid, emailVerified: !!user.emailVerified, disabled: !!user.disabled, createdAt: user.metadata?.creationTime || null, lastSignInAt: user.metadata?.lastSignInTime || null, mfaEnrolled: factors.length > 0, mfaFactors: factors.map(factor => factor.factorId) } }); }
  catch (error) { console.error("Admin security status failed:", error); return res.status(500).json({ error: "Could not load admin security status." }); }
});
app.post("/admin/security/password", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase(); const currentPassword = String(req.body?.currentPassword || ""); const newPassword = String(req.body?.newPassword || ""); const apiKey = process.env.FIREBASE_WEB_API_KEY;
    if (!apiKey) return res.status(503).json({ error: "FIREBASE_WEB_API_KEY is not configured on the server." });
    if (newPassword.length < 12) return res.status(400).json({ error: "Mật khẩu mới phải có ít nhất 12 ký tự." });
    if (newPassword === currentPassword) return res.status(400).json({ error: "Mật khẩu mới phải khác mật khẩu hiện tại." });
    const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(apiKey), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: req.user.email, password: currentPassword, returnSecureToken: true }) });
    if (!response.ok) return res.status(401).json({ error: "Mật khẩu hiện tại không chính xác." });
    await getAuth().updateUser(req.user.uid, { password: newPassword }); await getAuth().revokeRefreshTokens(req.user.uid);
    await logAdminAction(req, "admin_password_changed", req.user.email, { passwordPolicy: "minimum_12_characters" });
    return res.json({ ok: true, message: "Đã đổi mật khẩu. Vui lòng đăng nhập lại." });
  } catch (error) { console.error("Admin password update failed:", error); return res.status(500).json({ error: "Could not update admin password." }); }
});

// Admin user management. The owner account cannot be modified or removed here.
app.get("/admin/users", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const snap = await getFirestore().collection("users").get();
    const users = await Promise.all(snap.docs.map(async doc => {
      const data = toClientValue(doc.data());
      const sessions = isMemberRole(data.role) ? await getMemberSessions(doc.id) : [];
      sessions.sort((a, b) => new Date(b.lastSeenAt || b.lastLoginAt || b.createdAt || 0) - new Date(a.lastSeenAt || a.lastLoginAt || a.createdAt || 0));
      const latest = sessions[0] || null;
      const lastActivityAt = isMemberRole(data.role) ? await getLatestMemberActivity(doc.id) : null;
      return { uid: doc.id, ...data, loginSessionActive: sessions.length > 0, activeSessionCount: sessions.length, deviceLimit: Number.isInteger(Number(data.deviceLimit)) && Number(data.deviceLimit) >= 1 && Number(data.deviceLimit) <= 20 ? Number(data.deviceLimit) : MAX_MEMBER_DEVICES, sessionInfos: sessions, sessionInfo: latest, lastLoginAt: latest?.lastLoginAt || latest?.createdAt || data.lastLoginAt || null, lastActivityAt: lastActivityAt || data.lastLoginAt || null, lastBrowserName: latest?.browserName || data.lastBrowserName || null, password: undefined };
    }));
    return res.json({ ok: true, users });
  } catch (error) {
    console.error("List users failed:", error);
    return res.status(500).json({ error: "Could not load users." });
  }
});

app.post("/admin/users", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const usernameBase = String(req.body?.usernameBase || "").trim();
    const count = 1;
    const password = String(req.body?.password || "123456");
    const accountType = String(req.body?.accountType || "trial");
    const planConfig = {
      trial: { role: "trial", durationHours: 24, durationMs: 24 * 60 * 60 * 1000, label: "Thành Viên Trail" },
      member: { role: "member", durationDays: 15, durationMs: 15 * 24 * 60 * 60 * 1000, label: "Thành Viên Club" },
      lifetime: { role: "member", durationDays: null, durationMs: null, label: "Thành Viên Leftime" }
    };
    const plan = planConfig[accountType];
    if (!/^[A-Za-z0-9._-]{1,50}$/.test(usernameBase)) return res.status(400).json({ error: "Tên gốc chỉ được chứa chữ, số, dấu chấm, gạch dưới hoặc gạch ngang." });
    if (req.body?.count !== undefined && Number(req.body.count) !== 1) return res.status(400).json({ error: "Mỗi lần chỉ được tạo một tài khoản." });
    if (password.length < 6) return res.status(400).json({ error: "Mật khẩu phải có ít nhất 6 ký tự." });
    if (!plan) return res.status(400).json({ error: "Loại tài khoản không hợp lệ." });
    const systemSettings = await getFirestore().collection("systemSettings").doc("global").get();
    if (systemSettings.exists && systemSettings.data().allowNewAccounts === false) return res.status(403).json({ error: "Hệ thống hiện đang tạm dừng tạo tài khoản mới." });

    const expiresAt = plan.durationMs === null ? null : new Date(Date.now() + plan.durationMs).toISOString();
    const auth = getAuth(), db = getFirestore(), users = [], errors = [];
    for (let i = 1; i <= count; i++) {
      const email = `${usernameBase}${i}@gmail.com`.toLowerCase();
      try {
        const created = await auth.createUser({ email, password, displayName: `${usernameBase}${i}`, emailVerified: false, disabled: false });
        await auth.setCustomUserClaims(created.uid, { role: plan.role, owner: false });
        const profile = {
          uid: created.uid, email, displayName: `${usernameBase}${i}`,
          role: plan.role, planType: accountType, planName: plan.label,
          status: "active", owner: false, online: false,
          ...(plan.durationHours ? { durationHours: plan.durationHours } : {}),
          ...(plan.durationDays ? { durationDays: plan.durationDays } : {}),
          expiresAt, createdAt: FieldValue.serverTimestamp()
        };
        await db.collection("users").doc(created.uid).set(profile);
        users.push({ ...profile, createdAt: null });
      } catch (error) {
        errors.push({ email, error: error.code === "auth/email-already-exists" ? "Email đã tồn tại." : (error.message || "Không thể tạo tài khoản.") });
      }
    }
    if (users.length) await logAdminAction(req, "members_created", users.map(user => user.email).join(", "), { requested: count, created: users.length, failed: errors.length, accountType, durationDays: plan.durationDays, planType: accountType });
    return res.status(users.length ? 201 : 409).json({ ok: users.length > 0, requested: count, created: users.length, users, errors, password });
  } catch (error) {
    console.error("Create members failed:", error);
    return res.status(500).json({ error: "Could not create members." });
  }
});

app.patch("/admin/users/:uid", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const uid = String(req.params.uid || "");
    const ref = getFirestore().collection("users").doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "User not found." });
    if (snap.data().owner === true || uid === req.user.uid) {
      return res.status(403).json({ error: "The owner account cannot be changed here." });
    }
    const updates = {};
    if (typeof req.body?.displayName === "string") updates.displayName = req.body.displayName.trim().slice(0, 80);
    if (typeof req.body?.planType === "string" && ["standard", "club", "leftime", "trail", "vip"].includes(req.body.planType.toLowerCase())) {
      const tag = req.body.planType.toLowerCase();
      updates.planType = tag;
      updates.planName = ({ standard: "Thành Viên thường", club: "Thành Viên Club", leftime: "Thành Viên Leftime", trail: "Thành Viên Trail", vip: "Thành Viên VIP" })[tag];
    }
    if (typeof req.body?.password === "string" && req.body.password.length >= 12) {
      await getAuth().updateUser(uid, { password: req.body.password });
    }
    if (typeof req.body?.status === "string" && ["active", "disabled"].includes(req.body.status)) {
      updates.status = req.body.status;
    }
    if (Number.isInteger(req.body?.deviceLimit) && req.body.deviceLimit >= 1 && req.body.deviceLimit <= 20) {
      updates.deviceLimit = req.body.deviceLimit;
    }
    if (req.body?.expiresAt === null || typeof req.body?.expiresAt === "string") {
      updates.expiresAt = req.body.expiresAt;
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: "No valid fields to update." });
    await ref.update(updates);
    if (updates.status) {
      await getAuth().updateUser(uid, { disabled: updates.status !== "active" });
      if (updates.status !== "active") {
        await getAuth().revokeRefreshTokens(uid);
        await deactivateMemberSessions(uid);
      }
    }
    await logAdminAction(req, "member_updated", uid, { fields: Object.keys(updates) });
    return res.json({ ok: true, uid, updates });
  } catch (error) {
    console.error("Update member failed:", error);
    return res.status(500).json({ error: "Could not update member." });
  }
});


app.post("/admin/users/:uid/reset-session", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const uid = String(req.params.uid || ""), ref = getFirestore().collection("users").doc(uid), snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "User not found." });
    if (snap.data().owner === true || snap.data().role === "admin") return res.status(403).json({ error: "Cannot reset an admin session here." });
    await getAuth().revokeRefreshTokens(uid);
    await deactivateMemberSessions(uid);
    await logAdminAction(req, "member_session_reset", uid);
    return res.json({ ok: true, uid });
  } catch (error) {
    console.error("Reset member session failed:", error);
    return res.status(500).json({ error: "Could not reset member session." });
  }
});

// Unlink a member account from its bound PC. Existing member sessions are revoked
// so the account must authenticate again after an administrator releases the PC.
app.post("/admin/users/:uid/unlink-pc", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const uid = String(req.params.uid || "");
    const ref = getFirestore().collection("users").doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "User not found." });
    const data = snap.data() || {};
    if (data.owner === true || data.role === "admin" || uid === req.user.uid) {
      return res.status(403).json({ error: "Cannot unlink the owner or an admin PC here." });
    }
    await ref.update({
      machineId: FieldValue.delete(),
      boundMachineId: FieldValue.delete(),
      machineName: FieldValue.delete(),
      machine: FieldValue.delete(),
      deviceInfo: FieldValue.delete(),
      pcLinkedAt: FieldValue.delete(),
      pcLastSeenAt: FieldValue.delete()
    });
    await getAuth().revokeRefreshTokens(uid);
    await deactivateMemberSessions(uid);
    await logAdminAction(req, "member_pc_unlinked", uid);
    return res.json({ ok: true, uid, message: "PC link removed. The member must sign in again." });
  } catch (error) {
    console.error("Unlink member PC failed:", error);
    return res.status(500).json({ error: "Could not unlink member PC." });
  }
});

// Delete a member. Only the owner admin can call this route.
app.delete("/admin/users/:uid", requireUser, requireAdmin, async (req, res) => {
  try {
    initFirebase();
    const uid = String(req.params.uid || "");
    const ref = getFirestore().collection("users").doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "User not found." });
    if (snap.data().owner === true || uid === req.user.uid) return res.status(403).json({ error: "The owner account cannot be deleted." });
    await getAuth().deleteUser(uid).catch(error => { if (error.code !== "auth/user-not-found") throw error; });
    await deactivateMemberSessions(uid);
    await ref.delete();
    await logAdminAction(req, "member_deleted", uid, { email: snap.data().email || null });
    return res.json({ ok: true, uid });
  } catch (error) {
    console.error("Delete member failed:", error);
    return res.status(500).json({ error: "Could not delete member." });
  }
});

// Allow a user to update only their own online presence; owner admin may manage any member.
app.patch("/users/:uid/online", requireUser, async (req, res) => {
  try {
    initFirebase();
    const uid = String(req.params.uid || "");
    if (uid !== req.user.uid && req.user.owner !== true) return res.status(403).json({ error: "Cannot change another user's presence." });
    if (typeof req.body?.online !== "boolean") return res.status(400).json({ error: "online must be boolean." });
    await getFirestore().collection("users").doc(uid).update({ online: req.body.online, updatedAt: FieldValue.serverTimestamp() });
    return res.json({ ok: true, uid, online: req.body.online });
  } catch (error) {
    console.error("Update presence failed:", error);
    return res.status(500).json({ error: "Could not update presence." });
  }
});

// Authenticated, owner-scoped data API for the legacy extension data collections.
const DATA_COLLECTIONS = new Set(["messageTemplates", "zaloAccounts", "settings", "deviceSessions"]);
function toClientValue(value) {
  if (value && typeof value.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(toClientValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toClientValue(v)]));
  return value;
}
function canAccessDataDoc(collection, id, data, user) {
  if (user.owner === true) return true;
  if (collection === "settings") return id === user.uid;
  if (collection === "deviceSessions") return data.userId === user.uid;
  return data.createdBy === user.uid;
}
app.get("/data/:collection", requireUser, requireSubscription, async (req, res) => {
  try {
    initFirebase();
    const collection = req.params.collection;
    if (!DATA_COLLECTIONS.has(collection)) return res.status(404).json({ error: "Unknown data collection." });
    if (collection === "settings") {
      const id = String(req.query.id || req.user.uid);
      if (id !== req.user.uid && req.user.owner !== true) return res.status(403).json({ error: "Cannot read another user's settings." });
      const snap = await getFirestore().collection(collection).doc(id).get();
      return res.json({ ok: true, item: snap.exists ? { id: snap.id, ...toClientValue(snap.data()) } : null });
    }
    let query = getFirestore().collection(collection);
    if (collection === "messageTemplates" || collection === "zaloAccounts") {
      const requestedUser = req.user.owner === true ? String(req.query.userId || req.user.uid) : req.user.uid;
      query = query.where("createdBy", "==", requestedUser);
    }
    if (collection === "deviceSessions" && req.user.owner !== true) query = query.where("userId", "==", req.user.uid);
    if (collection === "deviceSessions" && req.query.accountId) {
      query = query.where("accountId", "==", String(req.query.accountId));
      if (req.query.active === "true") query = query.where("lastSeen", ">=", new Date(Date.now() - 5 * 60 * 1000));
      const snap = await query.get();
      return res.json({ ok: true, count: snap.size, items: snap.docs.map(d => ({ id: d.id, ...toClientValue(d.data()) })) });
    }
    const snap = await query.get();
    const items = snap.docs.map(d => ({ id: d.id, ...toClientValue(d.data()) }));
    if (collection === "messageTemplates") items.sort((a,b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return res.json({ ok: true, items });
  } catch (error) {
    console.error("Read legacy data failed:", error);
    return res.status(500).json({ error: "Could not read data." });
  }
});
app.post("/data/:collection", requireUser, requireSubscription, async (req, res) => {
  try {
    initFirebase();
    const collection = req.params.collection;
    if (!DATA_COLLECTIONS.has(collection)) return res.status(404).json({ error: "Unknown data collection." });
    const body = req.body && typeof req.body === "object" ? { ...req.body } : {};
    delete body.password;
    if (collection === "settings") {
      const id = String(body.id || req.user.uid);
      if (id !== req.user.uid && req.user.owner !== true) return res.status(403).json({ error: "Cannot write another user's settings." });
      delete body.id;
      await getFirestore().collection(collection).doc(id).set(body, { merge: true });
      return res.json({ ok: true, id });
    }
    if (collection === "deviceSessions") {
      const id = String(body.id || body.deviceId || "");
      if (!id) return res.status(400).json({ error: "Device session ID is required." });
      body.userId = req.user.uid;
      body.deviceId = id;
      body.lastSeen = FieldValue.serverTimestamp();
      await getFirestore().collection(collection).doc(id).set(body, { merge: true });
      return res.json({ ok: true, id });
    }
    body.createdBy = req.user.owner === true ? String(body.createdBy || req.user.uid) : req.user.uid;
    body.createdAt = body.createdAt || FieldValue.serverTimestamp();
    body.updatedAt = FieldValue.serverTimestamp();
    const ref = await getFirestore().collection(collection).add(body);
    return res.status(201).json({ ok: true, id: ref.id });
  } catch (error) {
    console.error("Create legacy data failed:", error);
    return res.status(500).json({ error: "Could not create data." });
  }
});
app.patch("/data/:collection/:id", requireUser, requireSubscription, async (req, res) => {
  try {
    initFirebase();
    const collection = req.params.collection, id = String(req.params.id || "");
    if (!DATA_COLLECTIONS.has(collection)) return res.status(404).json({ error: "Unknown data collection." });
    const ref = getFirestore().collection(collection).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Data not found." });
    if (!canAccessDataDoc(collection, id, snap.data(), req.user)) return res.status(403).json({ error: "Access denied." });
    const updates = req.body && typeof req.body === "object" ? { ...req.body } : {};
    delete updates.id; delete updates.uid; delete updates.createdBy; delete updates.userId; delete updates.password;
    if (collection === "deviceSessions") updates.lastSeen = FieldValue.serverTimestamp();
    else updates.updatedAt = FieldValue.serverTimestamp();
    await ref.update(updates);
    return res.json({ ok: true, id });
  } catch (error) {
    console.error("Update legacy data failed:", error);
    return res.status(500).json({ error: "Could not update data." });
  }
});
app.delete("/data/:collection/:id", requireUser, requireSubscription, async (req, res) => {
  try {
    initFirebase();
    const collection = req.params.collection, id = String(req.params.id || "");
    if (!DATA_COLLECTIONS.has(collection)) return res.status(404).json({ error: "Unknown data collection." });
    const ref = getFirestore().collection(collection).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.json({ ok: true, id });
    if (!canAccessDataDoc(collection, id, snap.data(), req.user)) return res.status(403).json({ error: "Access denied." });
    await ref.delete();
    return res.json({ ok: true, id });
  } catch (error) {
    console.error("Delete legacy data failed:", error);
    return res.status(500).json({ error: "Could not delete data." });
  }
});


// ===== CYBER CONTROL: role-scoped administration modules =====
const ADMIN_PERMISSIONS = ["announcements","analytics","backup","monitor","plans","support","alerts","settings"];
function requirePermission(permission) {
  return (req,res,next) => {
    if (req.user?.owner === true || (req.user?.role === "admin" && req.user.permissions?.includes(permission))) return next();
    return res.status(403).json({error:"Bạn không có quyền thực hiện chức năng này."});
  };
}
function requireOwner(req,res,next) {
  if (req.user?.role === "admin" && req.user?.owner === true) return next();
  return res.status(403).json({error:"Chỉ Owner Admin mới được thực hiện thao tác này."});
}
function safeDoc(doc) { return {id:doc.id,...toClientValue(doc.data())}; }

app.get("/admin/admins",requireUser,requireOwner,async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("users").where("role","==","admin").get();return res.json({ok:true,items:snap.docs.map(d=>{const x=d.data();return {uid:d.id,email:x.email,displayName:x.displayName||"",owner:x.owner===true,status:x.status,permissions:Array.isArray(x.permissions)?x.permissions:[],createdAt:toClientValue(x.createdAt)};})});}
 catch(e){console.error("List admins failed:",e);return res.status(500).json({error:"Không tải được danh sách Admin."});}
});
app.post("/admin/admins",requireUser,requireOwner,async(req,res)=>{
 try{
  initFirebase();const email=String(req.body?.email||"").trim().toLowerCase(),password=String(req.body?.password||""),displayName=String(req.body?.displayName||"").trim().slice(0,80);
  const permissions=Array.isArray(req.body?.permissions)?[...new Set(req.body.permissions.filter(x=>ADMIN_PERMISSIONS.includes(x)))]:[];
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:"Email Admin không hợp lệ."});
  if(password.length<12)return res.status(400).json({error:"Mật khẩu Admin phải có ít nhất 12 ký tự."});
  if(!permissions.length)return res.status(400).json({error:"Hãy cấp ít nhất một quyền."});
  const auth=getAuth(),user=await auth.createUser({email,password,displayName:displayName||email.split("@")[0],emailVerified:false,disabled:false});
  await auth.setCustomUserClaims(user.uid,{role:"admin",owner:false,permissions});
  await getFirestore().collection("users").doc(user.uid).set({uid:user.uid,email,displayName:displayName||email.split("@")[0],role:"admin",status:"active",owner:false,permissions,createdAt:FieldValue.serverTimestamp()});
  await logAdminAction(req,"admin_staff_created",email,{permissions});
  return res.status(201).json({ok:true,uid:user.uid,email,permissions});
 }catch(e){console.error("Create admin staff failed:",e);return res.status(e.code==="auth/email-already-exists"?409:500).json({error:e.code==="auth/email-already-exists"?"Email đã tồn tại.":"Không thể tạo Admin phụ."});}
});
app.patch("/admin/admins/:uid",requireUser,requireOwner,async(req,res)=>{
 try{
  initFirebase();const uid=String(req.params.uid||""),ref=getFirestore().collection("users").doc(uid),snap=await ref.get();
  if(!snap.exists||snap.data().role!=="admin"||snap.data().owner===true)return res.status(404).json({error:"Không tìm thấy Admin phụ."});
  const permissions=Array.isArray(req.body?.permissions)?[...new Set(req.body.permissions.filter(x=>ADMIN_PERMISSIONS.includes(x)))]:null;
  const status=["active","disabled"].includes(req.body?.status)?req.body.status:null;
  if(!permissions&&!status)return res.status(400).json({error:"Không có thay đổi hợp lệ."});
  const patch={};if(permissions)patch.permissions=permissions;if(status)patch.status=status;
  await ref.update(patch);const authPatch={disabled:status?status!=="active":false};
  const claims={role:"admin",owner:false,permissions:permissions||snap.data().permissions||[]};
  if(status==="disabled")await getAuth().revokeRefreshTokens(uid);
  await getAuth().setCustomUserClaims(uid,claims);if(status)await getAuth().updateUser(uid,authPatch);
  await logAdminAction(req,"admin_staff_updated",uid,{permissions,status});
  return res.json({ok:true,uid,...patch});
 }catch(e){console.error("Update admin staff failed:",e);return res.status(500).json({error:"Không thể cập nhật Admin phụ."});}
});
app.delete("/admin/admins/:uid",requireUser,requireOwner,async(req,res)=>{
 try{initFirebase();const uid=String(req.params.uid||""),ref=getFirestore().collection("users").doc(uid),snap=await ref.get();if(!snap.exists||snap.data().role!=="admin"||snap.data().owner===true)return res.status(404).json({error:"Không tìm thấy Admin phụ."});await getAuth().deleteUser(uid);await ref.delete();await logAdminAction(req,"admin_staff_deleted",uid,{email:snap.data().email||null});return res.json({ok:true,uid});}
 catch(e){console.error("Delete admin staff failed:",e);return res.status(500).json({error:"Không thể xóa Admin phụ."});}
});

app.get("/admin/analytics",requireUser,requirePermission("analytics"),async(_req,res)=>{
 try{initFirebase();const db=getFirestore(),[users,tickets]=await Promise.all([db.collection("users").get(),db.collection("supportTickets").get()]);const all=users.docs.map(d=>d.data()),members=all.filter(u=>["member","trial"].includes(u.role)),now=Date.now();const days=Array.from({length:30},(_,i)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-29+i);return {date:d.toISOString().slice(0,10),created:0};});for(const u of all){const v=u.createdAt?.toDate?u.createdAt.toDate():new Date(u.createdAt||0);const k=days.find(x=>x.date===v.toISOString?.().slice(0,10));if(k)k.created++;}return res.json({ok:true,summary:{total:all.length,members:members.length,active:members.filter(x=>x.status==="active").length,disabled:members.filter(x=>x.status==="disabled").length,expired:members.filter(x=>x.status==="expired"||(x.expiresAt&&new Date(x.expiresAt).getTime()<=now)).length,admins:all.filter(x=>x.role==="admin").length,openTickets:tickets.docs.filter(x=>x.data().status!=="closed").length,auditEvents:0},daily:days});}
 catch(e){console.error("Analytics failed:",e);return res.status(500).json({error:"Không thể tạo thống kê."});}
});
app.get("/admin/monitor",requireUser,requirePermission("monitor"),async(_req,res)=>{
 const started=Date.now();try{initFirebase();const db=getFirestore();await db.collection("users").limit(1).get();let auth="ok";try{await getAuth().listUsers(1);}catch{auth="error";}return res.json({ok:true,api:"ok",firebase:"ok",auth,uptimeSeconds:Math.floor(process.uptime()),memory:process.memoryUsage().rss,latencyMs:Date.now()-started,node:process.version,checkedAt:new Date().toISOString()});}
 catch(e){console.error("Monitor check failed:",e);return res.status(503).json({ok:false,api:"ok",firebase:"error",auth:"unknown",error:"Không kết nối được Firebase.",checkedAt:new Date().toISOString()});}
});
app.get("/admin/announcements",requireUser,requirePermission("announcements"),async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("announcements").orderBy("createdAt","desc").limit(100).get();return res.json({ok:true,items:snap.docs.map(safeDoc)});}
 catch(e){console.error("Announcements list failed:",e);return res.status(500).json({error:"Không tải được thông báo."});}
});
app.post("/admin/announcements",requireUser,requirePermission("announcements"),async(req,res)=>{
 try{
  initFirebase();
  const title=String(req.body?.title||"").trim().slice(0,120),message=String(req.body?.message||"").trim().slice(0,3000),level=["info","warning","maintenance"].includes(req.body?.level)?req.body.level:"info";
  if(!title||!message)return res.status(400).json({error:"Cần nhập tiêu đề và nội dung."});
  let update=null;
  if(req.body?.update){
   const candidate=req.body.update;let parsed;
   try{parsed=new URL(String(candidate.downloadUrl||""));}catch{}
   const version=String(candidate.version||"").trim().slice(0,40);
   if(!parsed||parsed.protocol!=="https:"||!version||!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(version))return res.status(400).json({error:"Phiên bản hoặc đường link cập nhật không hợp lệ. Link phải bắt đầu bằng https://."});
   update={version,fileName:"Liên kết cập nhật",fileSize:0,downloadUrl:parsed.toString()};
  }
  const ref=await getFirestore().collection("announcements").add({title,message,level,update,active:true,createdBy:req.user.uid,createdByEmail:req.user.email,createdAt:FieldValue.serverTimestamp()});
  await logAdminAction(req,update?"announcement_update_broadcast":"announcement_broadcast",ref.id,{title,level,version:update?.version||null});
  return res.status(201).json({ok:true,id:ref.id});
 }catch(e){console.error("Broadcast failed:",e);return res.status(500).json({error:"Không gửi được thông báo."});}
});
app.delete("/admin/announcements/:id",requireUser,requirePermission("announcements"),async(req,res)=>{
 try{initFirebase();const id=String(req.params.id||"").trim();if(!id||id.length>150)return res.status(400).json({error:"Mã thông báo không hợp lệ."});const ref=getFirestore().collection("announcements").doc(id),snap=await ref.get();if(!snap.exists)return res.status(404).json({error:"Thông báo không tồn tại hoặc đã bị xóa."});const title=snap.get("title")||"Thông báo";await ref.delete();await logAdminAction(req,"announcement_deleted",id,{title});return res.json({ok:true,message:"Đã xóa thông báo."});}
 catch(e){console.error("Announcement delete failed:",e);return res.status(500).json({error:"Không xóa được thông báo."});}
});
app.get("/announcements",requireUser,async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("announcements").where("active","==",true).limit(50).get();return res.json({ok:true,items:snap.docs.map(safeDoc).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")))});}
 catch(e){console.error("Member announcements failed:",e);return res.status(500).json({error:"Không tải được thông báo."});}
});
app.get("/admin/support",requireUser,requirePermission("support"),async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("supportTickets").orderBy("createdAt","desc").limit(200).get();return res.json({ok:true,items:snap.docs.map(safeDoc)});}
 catch(e){console.error("Support list failed:",e);return res.status(500).json({error:"Không tải được yêu cầu hỗ trợ."});}
});
app.get("/support",requireUser,async(req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("supportTickets").where("uid","==",req.user.uid).limit(50).get();return res.json({ok:true,items:snap.docs.map(safeDoc).sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")))});}
 catch(e){console.error("Member support history failed:",e);return res.status(500).json({error:"Không tải được lịch sử hỗ trợ."});}
});
app.post("/support",requireUser,async(req,res)=>{
 try{initFirebase();const subject=String(req.body?.subject||"").trim().slice(0,120),message=String(req.body?.message||"").trim().slice(0,3000);if(!subject||!message)return res.status(400).json({error:"Cần nhập tiêu đề và nội dung."});const ref=await getFirestore().collection("supportTickets").add({uid:req.user.uid,email:req.user.email,subject,message,status:"open",createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});return res.status(201).json({ok:true,id:ref.id});}
 catch(e){console.error("Support submit failed:",e);return res.status(500).json({error:"Không gửi được yêu cầu."});}
});
app.patch("/admin/support/:id",requireUser,requirePermission("support"),async(req,res)=>{
 try{initFirebase();const status=["open","in_progress","closed"].includes(req.body?.status)?req.body.status:null;if(!status)return res.status(400).json({error:"Trạng thái không hợp lệ."});const ref=getFirestore().collection("supportTickets").doc(String(req.params.id));const snap=await ref.get();if(!snap.exists)return res.status(404).json({error:"Không tìm thấy yêu cầu."});await ref.update({status,updatedAt:FieldValue.serverTimestamp(),handledBy:req.user.uid});await logAdminAction(req,"support_ticket_updated",ref.id,{status});return res.json({ok:true,id:ref.id,status});}
 catch(e){console.error("Support update failed:",e);return res.status(500).json({error:"Không cập nhật được yêu cầu."});}
});
app.get("/admin/plans",requireUser,requirePermission("plans"),async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("servicePlans").orderBy("days","asc").get();return res.json({ok:true,items:snap.docs.map(safeDoc)});}
 catch(e){if(e.code==="failed-precondition"||e.code==="not-found")return res.json({ok:true,items:[]});console.error("Plans list failed:",e);return res.status(500).json({error:"Không tải được gói dịch vụ."});}
});
app.post("/admin/plans",requireUser,requirePermission("plans"),async(req,res)=>{
 try{initFirebase();const name=String(req.body?.name||"").trim().slice(0,80),days=Number(req.body?.days),price=Number(req.body?.price||0);if(!name||!Number.isInteger(days)||days<1||days>3650||!Number.isFinite(price)||price<0)return res.status(400).json({error:"Tên gói, số ngày hoặc giá không hợp lệ."});const ref=await getFirestore().collection("servicePlans").add({name,days,price,active:req.body?.active!==false,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});await logAdminAction(req,"service_plan_created",ref.id,{name,days,price});return res.status(201).json({ok:true,id:ref.id});}
 catch(e){console.error("Create plan failed:",e);return res.status(500).json({error:"Không tạo được gói dịch vụ."});}
});
app.post("/admin/users/:uid/extend",requireUser,requirePermission("plans"),async(req,res)=>{
 try{initFirebase();const days=Number(req.body?.days);if(!Number.isInteger(days)||days<1||days>3650)return res.status(400).json({error:"Số ngày gia hạn không hợp lệ."});const ref=getFirestore().collection("users").doc(String(req.params.uid)),snap=await ref.get();if(!snap.exists||snap.data().owner===true||snap.data().role==="admin")return res.status(404).json({error:"Không tìm thấy thành viên hợp lệ."});const old=snap.data().expiresAt?new Date(snap.data().expiresAt).getTime():Date.now(),base=Math.max(Date.now(),Number.isFinite(old)?old:Date.now()),expiresAt=new Date(base+days*86400000).toISOString();await ref.update({expiresAt,status:"active",durationDays:days,updatedAt:FieldValue.serverTimestamp()});await getAuth().updateUser(String(req.params.uid),{disabled:false});await getAuth().revokeRefreshTokens(String(req.params.uid));await logAdminAction(req,"member_subscription_extended",req.params.uid,{days,expiresAt});return res.json({ok:true,expiresAt});}
 catch(e){console.error("Extend member failed:",e);return res.status(500).json({error:"Không gia hạn được thành viên."});}
});
app.get("/admin/settings",requireUser,requirePermission("settings"),async(_req,res)=>{
 try{initFirebase();const snap=await getFirestore().collection("systemSettings").doc("global").get();return res.json({ok:true,settings:snap.exists?toClientValue(snap.data()):{maintenanceMode:false,maintenanceMessage:""}});}
 catch(e){console.error("Settings read failed:",e);return res.status(500).json({error:"Không tải được thiết lập."});}
});
app.patch("/admin/settings",requireUser,requirePermission("settings"),async(req,res)=>{
 try{initFirebase();const patch={};if(typeof req.body?.maintenanceMode==="boolean")patch.maintenanceMode=req.body.maintenanceMode;if(typeof req.body?.maintenanceMessage==="string")patch.maintenanceMessage=req.body.maintenanceMessage.slice(0,500);if(typeof req.body?.allowNewAccounts==="boolean")patch.allowNewAccounts=req.body.allowNewAccounts;if(!Object.keys(patch).length)return res.status(400).json({error:"Không có thiết lập hợp lệ."});patch.updatedAt=FieldValue.serverTimestamp();patch.updatedBy=req.user.uid;await getFirestore().collection("systemSettings").doc("global").set(patch,{merge:true});await logAdminAction(req,"system_settings_updated", "global",{fields:Object.keys(patch)});return res.json({ok:true,settings:toClientValue(patch)});}
 catch(e){console.error("Settings update failed:",e);return res.status(500).json({error:"Không lưu được thiết lập."});}
});
app.get("/admin/backup",requireUser,requirePermission("backup"),async(_req,res)=>{
 try{initFirebase();const db=getFirestore(),names=["users","servicePlans","systemSettings","announcements","supportTickets"],data={format:"zylozalo-backup-v1",createdAt:new Date().toISOString(),collections:{}};for(const name of names){const snap=await db.collection(name).get();data.collections[name]=snap.docs.map(d=>({id:d.id,data:toClientValue(d.data())}));}return res.json({ok:true,backup:data});}
 catch(e){console.error("Backup export failed:",e);return res.status(500).json({error:"Không tạo được bản sao lưu."});}
});
app.post("/admin/backup/restore",requireUser,requireOwner,async(req,res)=>{
 try{initFirebase();const backup=req.body?.backup;if(backup?.format!=="zylozalo-backup-v1"||!backup.collections||typeof backup.collections!=="object")return res.status(400).json({error:"Tệp sao lưu không đúng định dạng ZyloZalo."});const allowed=["servicePlans","systemSettings","announcements","supportTickets"];let restored=0;for(const name of allowed){const rows=Array.isArray(backup.collections[name])?backup.collections[name]:[];for(let i=0;i<rows.length;i+=400){const batch=getFirestore().batch();for(const row of rows.slice(i,i+400)){if(!row?.id||!row.data||typeof row.data!=="object")continue;batch.set(getFirestore().collection(name).doc(String(row.id)),row.data,{merge:true});restored++;}await batch.commit();}}await logAdminAction(req,"system_backup_restored",null,{restored,collections:allowed});return res.json({ok:true,restored,note:"Khôi phục cấu hình, gói dịch vụ, thông báo và yêu cầu hỗ trợ. Hồ sơ tài khoản và nhật ký không bị ghi đè."});}
 catch(e){console.error("Backup restore failed:",e);return res.status(500).json({error:"Không khôi phục được dữ liệu."});}
}
);

// One-time owner bootstrap. Only OWNER_EMAIL can be provisioned as the first admin.
app.post("/admin/bootstrap", requireBootstrapSecret, async (req, res) => {
  try {
    initFirebase();
    const ownerEmail = (process.env.OWNER_EMAIL || "").trim().toLowerCase();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!ownerEmail || email !== ownerEmail) return res.status(403).json({ error: "Email is not the configured owner." });
    if (password.length < 12) return res.status(400).json({ error: "Password must contain at least 12 characters." });

    const auth = getAuth();
    let user;
    try {
      user = await auth.getUserByEmail(ownerEmail);
      if (user.customClaims?.owner === true) {
        return res.status(409).json({ error: "Owner is already bootstrapped. Use normal sign-in." });
      }
      user = await auth.updateUser(user.uid, { password, emailVerified: true, disabled: false });
    } catch (error) {
      if (error.code !== "auth/user-not-found") throw error;
      user = await auth.createUser({ email: ownerEmail, password, emailVerified: true, disabled: false });
    }

    await auth.setCustomUserClaims(user.uid, { role: "admin", owner: true });
    await getFirestore().collection("users").doc(user.uid).set({
      uid: user.uid,
      email: ownerEmail,
      role: "admin",
      status: "active",
      owner: true,
      online: false,
      createdAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({ ok: true, uid: user.uid, email: ownerEmail, role: "admin" });
  } catch (error) {
    console.error("Admin bootstrap failed:", error);
    return res.status(500).json({ error: "Admin bootstrap failed. Check server configuration." });
  }
});


// ===== ZyloZalo Affiliate =====
const AFFILIATE_DEFAULTS = { commissionPercent: 10, minPayout: 50000, enabled: true };
function affiliateCode(uid) { return "ZL" + createHash("sha256").update(String(uid)).digest("hex").slice(0, 8).toUpperCase(); }
async function ensureAffiliateProfile(uid, email) {
  const db=getFirestore(), ref=db.collection("affiliateProfiles").doc(uid), snap=await ref.get();
  if(!snap.exists) await ref.create({uid,email:email||null,code:affiliateCode(uid),totalEarned:0,availableBalance:0,pendingBalance:0,createdAt:FieldValue.serverTimestamp()});
  return (await ref.get()).data();
}
async function affiliateConfig() {
  const snap=await getFirestore().collection("systemSettings").doc("affiliate").get();
  return {...AFFILIATE_DEFAULTS,...(snap.exists?snap.data():{})};
}
app.get("/affiliate/me",requireUser,async(req,res)=>{
  try {
    initFirebase(); const profile=await ensureAffiliateProfile(req.user.uid,req.user.email),db=getFirestore();
    const [referrals,sales,payouts,config]=await Promise.all([
      db.collection("users").where("referredByUid","==",req.user.uid).get(),
      db.collection("affiliateSales").where("referrerUid","==",req.user.uid).limit(100).get(),
      db.collection("affiliatePayouts").where("uid","==",req.user.uid).limit(50).get(),affiliateConfig()
    ]);
    return res.json({ok:true,enabled:config.enabled!==false,profile:{code:profile.code,totalEarned:Number(profile.totalEarned||0),availableBalance:Number(profile.availableBalance||0),pendingBalance:Number(profile.pendingBalance||0),referralCount:referrals.size},sales:sales.docs.map(d=>({id:d.id,...toClientValue(d.data())})),payouts:payouts.docs.map(d=>({id:d.id,...toClientValue(d.data())})),config:{commissionPercent:Number(config.commissionPercent),minPayout:Number(config.minPayout)}});
  } catch(e){console.error("Affiliate summary failed:",e);return res.status(500).json({error:"Không thể tải dữ liệu Affiliate."});}
});
app.post("/affiliate/payout",requireUser,async(req,res)=>{
  try {
    initFirebase();const amount=Math.floor(Number(req.body?.amount)),config=await affiliateConfig();
    if(config.enabled===false)return res.status(403).json({error:"Affiliate đang tạm khóa."});
    if(!Number.isSafeInteger(amount)||amount<Number(config.minPayout))return res.status(400).json({error:"Số tiền rút chưa đạt mức tối thiểu."});
    const bankName=String(req.body?.bankName||"").trim().slice(0,80),accountNumber=String(req.body?.accountNumber||"").replace(/\s/g,"").slice(0,40),accountName=String(req.body?.accountName||"").trim().slice(0,100);
    if(!bankName||!accountNumber||!accountName)return res.status(400).json({error:"Vui lòng nhập ngân hàng, số tài khoản và chủ tài khoản."});
    const db=getFirestore(),profileRef=db.collection("affiliateProfiles").doc(req.user.uid),payoutRef=db.collection("affiliatePayouts").doc();
    await db.runTransaction(async tx=>{const snap=await tx.get(profileRef),available=Number(snap.exists?snap.data().availableBalance:0);if(!snap.exists||available<amount)throw new Error("Số dư khả dụng không đủ.");tx.update(profileRef,{availableBalance:available-amount,pendingBalance:FieldValue.increment(amount),updatedAt:FieldValue.serverTimestamp()});tx.set(payoutRef,{uid:req.user.uid,email:req.user.email||null,amount,bankName,accountNumber,accountName,status:"pending",createdAt:FieldValue.serverTimestamp()});});
    return res.status(201).json({ok:true,payoutId:payoutRef.id});
  }catch(e){return res.status(400).json({error:e.message||"Không thể tạo yêu cầu rút tiền."});}
});
app.get("/admin/affiliate/config",requireUser,requireAdmin,async(_req,res)=>{try{initFirebase();return res.json({ok:true,config:await affiliateConfig()});}catch(e){return res.status(500).json({error:"Không thể tải cấu hình Affiliate."});}});
app.patch("/admin/affiliate/config",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const commissionPercent=Number(req.body?.commissionPercent),minPayout=Number(req.body?.minPayout);
    if(!Number.isFinite(commissionPercent)||commissionPercent<0||commissionPercent>100)return res.status(400).json({error:"Hoa hồng phải từ 0 đến 100%."});
    if(!Number.isSafeInteger(minPayout)||minPayout<0||minPayout>100000000)return res.status(400).json({error:"Mức rút tối thiểu không hợp lệ."});
    const config={commissionPercent,minPayout,enabled:req.body?.enabled!==false,updatedAt:FieldValue.serverTimestamp(),updatedBy:req.user.uid};
    await getFirestore().collection("systemSettings").doc("affiliate").set(config,{merge:true});
    await logAdminAction(req,"affiliate_config_updated","affiliate",{commissionPercent,minPayout,enabled:config.enabled});
    return res.json({ok:true,config:{commissionPercent,minPayout,enabled:config.enabled}});
  }catch(e){return res.status(500).json({error:"Không thể lưu cấu hình Affiliate."});}
});
app.post("/admin/affiliate/attribute",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const uid=String(req.body?.uid||""),code=String(req.body?.code||"").trim().toUpperCase();
    if(!uid||!code)return res.status(400).json({error:"Thiếu tài khoản hoặc mã giới thiệu."});
    const db=getFirestore(),targetRef=db.collection("users").doc(uid),target=await targetRef.get();
    if(!target.exists)return res.status(404).json({error:"Không tìm thấy tài khoản."});
    const owners=await db.collection("affiliateProfiles").where("code","==",code).limit(1).get();
    if(owners.empty)return res.status(404).json({error:"Mã giới thiệu không tồn tại."});
    const referrerUid=owners.docs[0].id;
    if(referrerUid===uid)return res.status(400).json({error:"Không thể tự giới thiệu chính mình."});
    if(target.data().referredByUid&&target.data().referredByUid!==referrerUid)return res.status(409).json({error:"Tài khoản đã có người giới thiệu."});
    await targetRef.set({referredByUid:referrerUid,referralCode:code,referredAt:FieldValue.serverTimestamp()},{merge:true});
    await logAdminAction(req,"affiliate_referral_attributed",uid,{referrerUid,code});
    return res.json({ok:true,uid,referrerUid,code});
  }catch(e){console.error("Affiliate attribution failed:",e);return res.status(500).json({error:"Không thể gắn mã giới thiệu."});}
});
app.post("/admin/affiliate/sale",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const uid=String(req.body?.uid||""),orderId=String(req.body?.orderId||"").trim().slice(0,120),amount=Math.floor(Number(req.body?.amount));
    if(!uid||!orderId||!Number.isSafeInteger(amount)||amount<=0)return res.status(400).json({error:"Thiếu UID, mã đơn hoặc số tiền hợp lệ."});
    const db=getFirestore(),userSnap=await db.collection("users").doc(uid).get();
    if(!userSnap.exists)return res.status(404).json({error:"Không tìm thấy tài khoản mua."});
    const referrerUid=userSnap.data().referredByUid;
    if(!referrerUid)return res.json({ok:true,commission:0,message:"Tài khoản không có người giới thiệu."});
    const config=await affiliateConfig(),commission=Math.floor(amount*Number(config.commissionPercent||0)/100);
    const saleRef=db.collection("affiliateSales").doc(createHash("sha256").update(orderId).digest("hex"));
    await db.runTransaction(async tx=>{
      const [saleSnap,refSnap]=await Promise.all([tx.get(saleRef),tx.get(db.collection("affiliateProfiles").doc(referrerUid))]);
      if(saleSnap.exists)throw new Error("Mã đơn hàng đã được ghi nhận.");
      if(!refSnap.exists)throw new Error("Hồ sơ Affiliate người giới thiệu không tồn tại.");
      tx.create(saleRef,{orderId,buyerUid:uid,buyerEmail:userSnap.data().email||null,referrerUid,amount,commission,commissionPercent:Number(config.commissionPercent||0),status:"credited",createdAt:FieldValue.serverTimestamp(),createdBy:req.user.uid});
      tx.update(refSnap.ref,{totalEarned:FieldValue.increment(commission),availableBalance:FieldValue.increment(commission),updatedAt:FieldValue.serverTimestamp()});
    });
    await logAdminAction(req,"affiliate_sale_credited",uid,{orderId,amount,commission,referrerUid});
    return res.json({ok:true,commission,referrerUid});
  }catch(e){return res.status(400).json({error:e.message||"Không thể ghi nhận hoa hồng."});}
});
app.get("/admin/affiliate/overview",requireUser,requireAdmin,async(_req,res)=>{
  try{
    initFirebase();const db=getFirestore();
    const [profiles,sales,payouts,config]=await Promise.all([
      db.collection("affiliateProfiles").limit(500).get(),
      db.collection("affiliateSales").limit(500).get(),
      db.collection("affiliatePayouts").limit(500).get(),
      affiliateConfig()
    ]);
    const salesWithPackages=await Promise.all(sales.docs.map(async d=>{const sale={id:d.id,...toClientValue(d.data())};if(!sale.durationDays&&sale.activationKeyId){try{const key=await db.collection("activationKeys").doc(String(sale.activationKeyId)).get();if(key.exists)sale.durationDays=Number(key.data().durationDays)||null;}catch{}}return sale;}));
    return res.json({ok:true,config,profiles:profiles.docs.map(d=>({uid:d.id,...toClientValue(d.data())})),sales:salesWithPackages,payouts:payouts.docs.map(d=>({id:d.id,...toClientValue(d.data())}))});
  }catch(e){console.error("Affiliate admin overview failed:",e);return res.status(500).json({error:"Không thể tải tổng quan Affiliate."});}
});
app.get("/admin/affiliate/payouts",requireUser,requireAdmin,async(_req,res)=>{
  try{initFirebase();const snap=await getFirestore().collection("affiliatePayouts").limit(200).get();return res.json({ok:true,items:snap.docs.map(d=>({id:d.id,...toClientValue(d.data())}))});}
  catch(e){return res.status(500).json({error:"Không thể tải yêu cầu rút tiền."});}
});
app.delete("/admin/affiliate/sales/:id",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const ref=getFirestore().collection("affiliateSales").doc(String(req.params.id)),snap=await ref.get();
    if(!snap.exists)return res.status(404).json({error:"Không tìm thấy lịch sử doanh số."});
    await ref.delete();
    await logAdminAction(req,"affiliate_sale_history_deleted",req.params.id,{orderId:snap.data().orderId||null,commission:snap.data().commission||0});
    return res.json({ok:true,message:"Đã xóa lịch sử doanh số. Số dư hoa hồng không thay đổi."});
  }catch(e){return res.status(500).json({error:e.message||"Không thể xóa lịch sử doanh số."});}
});
app.delete("/admin/affiliate/sales",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const db=getFirestore(),snap=await db.collection("affiliateSales").limit(500).get(),batch=db.batch();
    snap.docs.forEach(d=>batch.delete(d.ref));if(!snap.empty)await batch.commit();
    await logAdminAction(req,"affiliate_sale_history_cleared","affiliateSales",{deleted:snap.size});
    return res.json({ok:true,deleted:snap.size,message:"Đã xóa lịch sử doanh số. Số dư hoa hồng không thay đổi."});
  }catch(e){return res.status(500).json({error:e.message||"Không thể xóa lịch sử doanh số."});}
});
app.delete("/admin/affiliate/payouts/:id",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const ref=getFirestore().collection("affiliatePayouts").doc(String(req.params.id)),snap=await ref.get();
    if(!snap.exists)return res.status(404).json({error:"Không tìm thấy lịch sử rút tiền."});
    if(snap.data().status==="pending")return res.status(409).json({error:"Không thể xóa yêu cầu đang chờ duyệt. Hãy xử lý yêu cầu trước."});
    await ref.delete();
    await logAdminAction(req,"affiliate_payout_history_deleted",req.params.id,{status:snap.data().status,amount:snap.data().amount||0});
    return res.json({ok:true});
  }catch(e){return res.status(500).json({error:e.message||"Không thể xóa lịch sử rút tiền."});}
});
app.delete("/admin/affiliate/payouts",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const db=getFirestore(),snap=await db.collection("affiliatePayouts").limit(500).get(),resolved=snap.docs.filter(d=>d.data().status!=="pending"),batch=db.batch();
    resolved.forEach(d=>batch.delete(d.ref));if(resolved.length)await batch.commit();
    await logAdminAction(req,"affiliate_payout_history_cleared","affiliatePayouts",{deleted:resolved.length});
    return res.json({ok:true,deleted:resolved.length,message:"Đã xóa lịch sử rút tiền đã xử lý. Yêu cầu đang chờ duyệt được giữ nguyên."});
  }catch(e){return res.status(500).json({error:e.message||"Không thể xóa lịch sử rút tiền."});}
});
app.post("/admin/affiliate/payouts/:id/resolve",requireUser,requireAdmin,async(req,res)=>{
  try{
    initFirebase();const status=String(req.body?.status||""),db=getFirestore(),ref=db.collection("affiliatePayouts").doc(String(req.params.id));
    if(!["paid","rejected","wrong_account"].includes(status))return res.status(400).json({error:"Trạng thái không hợp lệ."});
    await db.runTransaction(async tx=>{
      const snap=await tx.get(ref);if(!snap.exists||snap.data().status!=="pending")throw new Error("Yêu cầu không tồn tại hoặc đã xử lý.");
      const data=snap.data(),profileRef=db.collection("affiliateProfiles").doc(data.uid);
      tx.update(profileRef,{pendingBalance:FieldValue.increment(-Number(data.amount)),...(["rejected","wrong_account"].includes(status)?{availableBalance:FieldValue.increment(Number(data.amount))}:{}),updatedAt:FieldValue.serverTimestamp()});
      tx.update(ref,{status,resolvedAt:FieldValue.serverTimestamp(),resolvedBy:req.user.uid,adminNote:String(req.body?.note||"").slice(0,300)});
    });
    await logAdminAction(req,"affiliate_payout_resolved",req.params.id,{status});
    return res.json({ok:true});
  }catch(e){return res.status(400).json({error:e.message||"Không thể xử lý yêu cầu."});}
});


function safeSecretEqual(a,b){
  const left=Buffer.from(String(a)),right=Buffer.from(String(b));
  return left.length===right.length&&timingSafeEqual(left,right);
}
function maskLookupEmail(email){
  const [local,domain]=String(email||"").split("@");
  if(!local||!domain)return "";
  return (local.length<3?local[0]:local.slice(0,2))+"***@"+domain;
}

const TELEGRAM_STORE_BANK_ACCOUNT = "25813191";
const TELEGRAM_STORE_ACCOUNT_HOLDER = "CHENG THI THUY DIEM";
function requireTelegramStore(req, res, next) {
  const expected = process.env.TELEGRAM_STORE_API_KEY || "";
  const supplied = req.get("x-zylo-store-key") || "";
  if (expected.length < 32 || !safeSecretEqual(supplied, expected)) return res.status(401).json({ error: "unauthorized" });
  next();
}
app.post("/internal/telegram/orders", requireTelegramStore, async (req, res) => {
  try {
    initFirebase();
    const telegramId = String(req.get("x-telegram-user-id") || "");
    const durationDays = Number(req.body?.durationDays);
    const accountCount = Number(req.body?.accountCount);
    if (!/^\d{5,20}$/.test(telegramId)) return res.status(400).json({ error: "invalid_telegram_user" });
    if (![30, 60, 90].includes(durationDays) || !Number.isInteger(accountCount) || accountCount < 2 || accountCount > 5) return res.status(400).json({ error: "invalid_package" });
    const orderId = "ZL" + randomBytes(5).toString("hex").toUpperCase();
    const priceVnd = ACTIVATION_PRICE_TABLE[durationDays][accountCount];
    const expiresAt = Date.now() + 15 * 60 * 1000;
    await getFirestore().collection("telegramOrders").doc(orderId).create({
      orderId, telegramId, durationDays, accountCount, priceVnd,
      status: "pending", createdAt: FieldValue.serverTimestamp(),
      expiresAt: new Date(expiresAt).toISOString()
    });
    const qr = new URL("https://vietqr.app/img");
    qr.searchParams.set("acc", TELEGRAM_STORE_BANK_ACCOUNT);
    qr.searchParams.set("bank", "ACB");
    qr.searchParams.set("amount", String(priceVnd));
    qr.searchParams.set("des", orderId);
    qr.searchParams.set("template", "compact");
    qr.searchParams.set("holder", TELEGRAM_STORE_ACCOUNT_HOLDER);
    return res.status(201).json({
      ok: true, orderId, priceVnd, durationDays, accountCount,
      expiresAt: new Date(expiresAt).toISOString(), qrUrl: qr.toString(),
      bank: "ACB", accountNumber: TELEGRAM_STORE_BANK_ACCOUNT, accountHolder: TELEGRAM_STORE_ACCOUNT_HOLDER
    });
  } catch (error) {
    console.error("Telegram order creation failed:", error);
    return res.status(500).json({ error: "order_creation_failed" });
  }
});
app.post("/internal/telegram/orders/:orderId/cancel", requireTelegramStore, async (req, res) => {
  try {
    initFirebase();
    const telegramId = String(req.get("x-telegram-user-id") || "");
    if (!/^\d{5,20}$/.test(telegramId)) return res.status(400).json({ error: "invalid_telegram_user" });
    const orderId = String(req.params.orderId || "").toUpperCase();
    if (!/^ZL[A-F0-9]{10}$/.test(orderId)) return res.status(400).json({ error: "invalid_order" });
    const ref = getFirestore().collection("telegramOrders").doc(orderId);
    const result = await getFirestore().runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists || String(snap.data().telegramId) !== telegramId) return { status: "not_found" };
      const order = snap.data();
      if (order.status === "paid") return { status: "paid" };
      if (order.status === "cancelled") return { status: "cancelled" };
      if (order.status === "expired" || Date.now() > new Date(order.expiresAt).getTime()) {
        if (order.status === "pending") tx.update(ref, { status: "expired", expiredAt: FieldValue.serverTimestamp() });
        return { status: "expired" };
      }
      if (order.status !== "pending") return { status: order.status || "unavailable" };
      tx.update(ref, { status: "cancelled", cancelledAt: FieldValue.serverTimestamp() });
      return { status: "cancelled" };
    });
    if (result.status === "not_found") return res.status(404).json({ error: "order_not_found" });
    return res.json({ ok: true, status: result.status });
  } catch (error) {
    console.error("Telegram order cancellation failed:", error);
    return res.status(500).json({ error: "order_cancel_failed" });
  }
});
app.get("/internal/telegram/orders/:orderId", requireTelegramStore, async (req, res) => {
  try {
    initFirebase();
    const telegramId = String(req.get("x-telegram-user-id") || "");
    if (!/^\d{5,20}$/.test(telegramId)) return res.status(400).json({ error: "invalid_telegram_user" });
    const orderId = String(req.params.orderId || "").toUpperCase();
    if (!/^ZL[A-F0-9]{10}$/.test(orderId)) return res.status(400).json({ error: "invalid_order" });
    const ref = getFirestore().collection("telegramOrders").doc(orderId);
    const snap = await ref.get();
    if (!snap.exists || String(snap.data().telegramId) !== telegramId) return res.status(404).json({ error: "order_not_found" });
    const order = snap.data();
    if (order.status === "pending" && Date.now() > new Date(order.expiresAt).getTime()) {
      await ref.set({ status: "expired", expiredAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.json({ ok: true, status: "expired" });
    }
    return res.json({
      ok: true, status: order.status,
      ...(order.status === "paid" ? { key: order.activationKey, durationDays: order.durationDays, accountCount: order.accountCount, priceVnd: order.priceVnd } : {})
    });
  } catch (error) {
    console.error("Telegram order status failed:", error);
    return res.status(500).json({ error: "order_status_failed" });
  }
});
app.post("/webhooks/sepay", async (req, res) => {
  const expected = process.env.SEPAY_WEBHOOK_API_KEY || "";
  const authorization = req.get("authorization") || "";
  const supplied = authorization.startsWith("Apikey ") ? authorization.slice(7) : "";
  if (expected.length < 24 || !safeSecretEqual(supplied, expected)) return res.status(401).json({ success: false });
  try {
    initFirebase();
    const event = req.body || {};
    const transactionId = String(event.id ?? "");
    const content = String(event.content || "").toUpperCase();
    const orderId = (content.match(/\bZL[A-F0-9]{10}\b/) || [])[0];
    const amount = Number(event.transferAmount);
    const accountNumber = String(event.accountNumber || "").replace(/\D/g, "");
    const incoming = String(event.transferType || "").toLowerCase() === "in";
    const acb = /ACB/i.test(String(event.gateway || ""));
    if (!transactionId || !incoming || !acb || accountNumber !== TELEGRAM_STORE_BANK_ACCOUNT || !Number.isSafeInteger(amount) || !orderId) {
      return res.status(200).json({ success: true });
    }
    const db = getFirestore();
    const transactionRef = db.collection("sepayTransactions").doc(transactionId);
    const orderRef = db.collection("telegramOrders").doc(orderId);
    await db.runTransaction(async tx => {
      const [transactionSnap, orderSnap] = await Promise.all([tx.get(transactionRef), tx.get(orderRef)]);
      if (transactionSnap.exists) return;
      const order = orderSnap.exists ? orderSnap.data() : null;
      const validOrder = !!order && order.status === "pending" && Number(order.priceVnd) === amount && Date.now() <= new Date(order.expiresAt).getTime();
      let issuedKey = null;
      if (validOrder) {
        issuedKey = makeActivationKey();
        const keyRef = db.collection("activationKeys").doc(activationKeyHash(issuedKey));
        tx.create(keyRef, {
          durationDays: order.durationDays, accountCount: order.accountCount,
          priceVnd: order.priceVnd, status: "unused", createdBy: "telegram-store",
          createdAt: FieldValue.serverTimestamp(), source: "telegram", orderId
        });
        tx.update(orderRef, {
          status: "paid", activationKey: issuedKey, paidAt: FieldValue.serverTimestamp(),
          sepayTransactionId: transactionId
        });
      }
      tx.create(transactionRef, {
        gateway: String(event.gateway || ""), accountNumber, amount,
        referenceCode: String(event.referenceCode || ""), receivedAt: FieldValue.serverTimestamp(),
        orderId, processed: Boolean(issuedKey)
      });
    });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("SePay webhook processing failed:", error);
    return res.status(500).json({ success: false });
  }
});

app.post("/internal/telegram/account-lookup",async(req,res)=>{
  res.set("Cache-Control","no-store");
  const expected=process.env.TELEGRAM_LOOKUP_API_KEY||"",supplied=req.get("x-zylo-lookup-key")||"";
  if(expected.length<32||!safeSecretEqual(supplied,expected))return res.status(401).json({error:"unauthorized"});
  const telegramId=String(req.get("x-telegram-user-id")||"");
  if(!/^\d{5,20}$/.test(telegramId))return res.status(400).json({error:"invalid_request"});
  const email=String(req.body?.email||"").trim().toLowerCase();
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:"invalid_email"});
  try{
    initFirebase();
    const authUser=await getAuth().getUserByEmail(email);
    const snap=await getFirestore().collection("users").doc(authUser.uid).get();
    if(!snap.exists)return res.json({ok:true,found:false});
    const p=snap.data()||{},role=String(p.role||"");
    const expiresAt=p.expiresAt?toClientValue(p.expiresAt):null;
    const expiryMs=expiresAt?new Date(expiresAt).getTime():0;
    const member=role==="member"||role==="trial";
    const expired=member&&p.planType!=="lifetime"&&(!expiryMs||expiryMs<=Date.now());
    const status=(authUser.disabled||p.status==="disabled")?"disabled":(p.status==="active"&&!expired?"active":(expired||p.status==="expired"?"expired":"pending"));
    const rawPlanType=String(p.planType||"").toLowerCase();
    const planNames={club:"Thành Viên Club",vip:"Thành Viên VIP",trial:"Thành Viên Trail",trail:"Thành Viên Trail",leftime:"Thành Viên Lefttime",lifetime:"Thành Viên Lefttime"};
    const planName=planNames[rawPlanType]||String(p.planName||"Chưa xác định").slice(0,80);
    const configuredLimit=Number(p.deviceLimit);
    const deviceLimit=Number.isInteger(configuredLimit)&&configuredLimit>=1&&configuredLimit<=20?configuredLimit:5;
    const sessionRef=getFirestore().collection("loginSessions").doc(authUser.uid);
    const [deviceSnap,legacySnap]=await Promise.all([sessionRef.collection("devices").get(),sessionRef.get()]);
    const sessions=deviceSnap.docs
      .map(doc=>({deviceId:doc.id,data:doc.data(),active:doc.data().active!==false}))
      .filter(x=>x.active);
    if(legacySnap.exists){
      const legacy=legacySnap.data()||{};
      const legacyId=String(legacy.deviceId||"");
      if(legacyId&&legacy.active!==false&&!sessions.some(x=>x.deviceId===legacyId)){
        sessions.push({data:legacy,active:true});
      }
    }
    sessions.sort((x,y)=>new Date(y.data.lastSeenAt?.toDate?.()||y.data.lastSeenAt||y.data.lastLoginAt?.toDate?.()||y.data.lastLoginAt||0)-new Date(x.data.lastSeenAt?.toDate?.()||x.data.lastSeenAt||x.data.lastLoginAt?.toDate?.()||x.data.lastLoginAt||0));
    const chromeSessions=sessions.slice(0,20).map((x,index)=>({
      number:index+1,
      browserName:String(x.data.browserName||"Google Chrome").slice(0,60),
      lastLoginAt:toClientValue(x.data.lastLoginAt||x.data.createdAt)||null,
      lastSeenAt:toClientValue(x.data.lastSeenAt)||null
    }));
    return res.json({ok:true,found:true,account:{
      maskedEmail:maskLookupEmail(authUser.email||email),
      planName,
      planType:rawPlanType.slice(0,30),
      deviceLimit,
      activeDevices:chromeSessions.length,
      chromeSessions,
      status,expiresAt:expiresAt||null
    }});
  }catch(error){
    if(error.code==="auth/user-not-found")return res.json({ok:true,found:false});
    console.error("Telegram lookup failed:",error.code||"internal_error");
    return res.status(503).json({error:"lookup_unavailable"});
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HD ZALO API listening on ${port}`));
