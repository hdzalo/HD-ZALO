import express from "express";
import { createHash, randomBytes } from "node:crypto";
import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const app = express();
app.use(express.json({ limit: "32kb" }));
app.use(express.static("public"));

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
    if (profile.status !== "active") return res.status(403).json({ error: "Account is not active." });
    if (profile.owner !== true && profile.expiresAt) {
      const expiry = new Date(profile.expiresAt).getTime();
      if (Number.isFinite(expiry) && expiry <= Date.now()) {
        await snap.ref.update({ status: "expired" });
        await getAuth().updateUser(decoded.uid, { disabled: true });
        return res.status(403).json({ error: "Member account has expired." });
      }
    }
    if (isMemberRole(profile.role) && profile.owner !== true) {
      const deviceId = String(req.get("x-hd-device-id") || "");
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(deviceId)) return res.status(401).json({ error: "Thiếu mã Chrome. Vui lòng đăng nhập lại bằng tiện ích HD ZALO." });
      const sessionSnap = await getFirestore().collection("loginSessions").doc(decoded.uid).get();
      if (!sessionSnap.exists || sessionSnap.data().deviceId !== deviceId) return res.status(403).json({ error: "Tài khoản đang được sử dụng trên Chrome khác. Hãy đăng xuất Chrome cũ hoặc liên hệ Admin để đặt lại phiên." });
    }
    req.user = { uid: decoded.uid, email: decoded.email || profile.email, displayName: profile.displayName || null, role: profile.role, status: profile.status, owner: profile.owner === true, expiresAt: profile.expiresAt ? toClientValue(profile.expiresAt) : null, durationDays: profile.durationDays || null };
    next();
  } catch (error) {
    console.warn("Authentication rejected:", error.code || error.message);
    return res.status(401).json({ error: "Invalid or expired sign-in. Please log in again." });
  }
}

function requireAdmin(req, res, next) {
  // Only the explicitly provisioned owner account may manage members.
  if (req.user?.role !== "admin" || req.user.owner !== true) return res.status(403).json({ error: "Owner admin access required." });
  next();
}

async function claimMemberSession(uid, deviceId, browserName) {
  const id = String(deviceId || "");
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(id)) return false;
  const db = getFirestore(), ref = db.collection("loginSessions").doc(uid), userRef = db.collection("users").doc(uid);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().deviceId !== id) return false;
    const browser = String(browserName || (snap.exists ? snap.data().browserName : "Google Chrome")).slice(0, 60);
    tx.set(ref, { deviceId: id, browserName: browser, updatedAt: FieldValue.serverTimestamp(), lastSeenAt: FieldValue.serverTimestamp(), ...(snap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), lastLoginAt: FieldValue.serverTimestamp() }) }, { merge: true });
    if (!snap.exists) tx.set(userRef, { lastLoginAt: FieldValue.serverTimestamp(), lastBrowserName: browser }, { merge: true });
    return true;
  });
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
    if (!snap.exists || snap.data().status !== "active") {
      return res.status(403).json({ error: "Account is not active or has no HD ZALO profile." });
    }
    const profile = snap.data();
    if (profile.owner !== true && profile.expiresAt && new Date(profile.expiresAt).getTime() <= Date.now()) {
      await snap.ref.update({ status: "expired" });
      await getAuth().updateUser(decoded.uid, { disabled: true });
      return res.status(403).json({ error: "Member account has expired." });
    }
    if (isMemberRole(profile.role) && profile.owner !== true) {
      const claimed = await claimMemberSession(decoded.uid, req.body?.deviceId, req.body?.browserName);
      if (!claimed) return res.status(409).json({ error: "Tài khoản này đang đăng nhập trên Chrome khác. Hãy đăng xuất Chrome cũ hoặc liên hệ Admin để đặt lại phiên." });
    }
    return res.json({
      ok: true,
      token: result.idToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      user: { uid: decoded.uid, email: decoded.email, role: profile.role, status: profile.status, owner: profile.owner === true }
    });
  } catch (error) {
    console.error("Login failed:", error);
    return res.status(500).json({ error: "Login service failed." });
  }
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
    if (!snap.exists || snap.data().status !== "active") return res.status(403).json({ error: "Account is not active." });
    const profile = snap.data();
    if (profile.owner !== true && profile.expiresAt && new Date(profile.expiresAt).getTime() <= Date.now()) {
      await snap.ref.update({ status: "expired" });
      await getAuth().updateUser(decoded.uid, { disabled: true });
      return res.status(403).json({ error: "Member account has expired." });
    }
    if (isMemberRole(profile.role) && profile.owner !== true) {
      const claimed = await claimMemberSession(decoded.uid, req.body?.deviceId, req.body?.browserName);
      if (!claimed) return res.status(409).json({ error: "Tài khoản này đang đăng nhập trên Chrome khác. Hãy đăng xuất Chrome cũ hoặc liên hệ Admin để đặt lại phiên." });
    }
    return res.json({ ok: true, token: result.id_token, refreshToken: result.refresh_token, expiresIn: result.expires_in });
  } catch (error) {
    console.error("Token refresh failed:", error);
    return res.status(401).json({ error: "Session expired. Please sign in again." });
  }
});

app.get("/auth/me", requireUser, (req, res) => res.json({ ok: true, user: req.user }));

app.post("/auth/logout", requireUser, async (req, res) => {
  try {
    if (isMemberRole(req.user.role) && req.user.owner !== true) {
      await getAuth().revokeRefreshTokens(req.user.uid);
      await getFirestore().collection("loginSessions").doc(req.user.uid).delete();
    }
    return res.json({ ok: true });
  } catch (error) {
    console.error("Logout failed:", error);
    return res.status(500).json({ error: "Could not end this login session." });
  }
});


function bhytKeyHash(value) {
  return createHash("sha256").update(String(value).trim().toUpperCase()).digest("hex");
}
app.get("/admin/bhyt-keys", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const snap = await getFirestore().collection("bhytKeys").get();
    const keys = snap.docs.map(doc => { const d=toClientValue(doc.data()); return {id:doc.id,uid:d.uid,email:d.email,status:d.status,createdAt:d.createdAt,activatedAt:d.activatedAt}; })
      .sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
    return res.json({ok:true,keys});
  } catch(error) { console.error("List BHYT keys failed:",error); return res.status(500).json({error:"Could not load BHYT keys."}); }
});
app.post("/admin/bhyt-keys", requireUser, requireAdmin, async (req,res)=>{
  try {
    initFirebase();
    const uid=String(req.body?.uid||"").trim();
    if(!uid) return res.status(400).json({error:"Choose a member account."});
    const userSnap=await getFirestore().collection("users").doc(uid).get();
    if(!userSnap.exists || userSnap.data().owner===true || userSnap.data().role==="admin")
      return res.status(400).json({error:"Only a member account can be assigned a BHYT key."});
    const plainKey="HD-BHYT-"+randomBytes(12).toString("hex").toUpperCase();
    const keyHash=bhytKeyHash(plainKey);
    await getFirestore().collection("bhytKeys").doc(keyHash).set({
      uid,email:userSnap.data().email||"",status:"active",createdBy:req.user.uid,
      createdAt:FieldValue.serverTimestamp(),activatedBy:null,activatedAt:null
    });
    return res.status(201).json({ok:true,key:plainKey,email:userSnap.data().email||""});
  } catch(error) { console.error("Create BHYT key failed:",error); return res.status(500).json({error:"Could not create BHYT key."}); }
});
app.patch("/admin/bhyt-keys/:id", requireUser, requireAdmin, async (req,res)=>{
  try {
    initFirebase();
    const id=String(req.params.id||"");
    if(!/^[a-f0-9]{64}$/.test(id)||req.body?.status!=="revoked") return res.status(400).json({error:"Invalid key update."});
    const ref=getFirestore().collection("bhytKeys").doc(id), snap=await ref.get();
    if(!snap.exists) return res.status(404).json({error:"Key not found."});
    await ref.update({status:"revoked",revokedAt:FieldValue.serverTimestamp(),revokedBy:req.user.uid});
    return res.json({ok:true});
  } catch(error) { console.error("Revoke BHYT key failed:",error); return res.status(500).json({error:"Could not revoke BHYT key."}); }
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

// Admin user management. The owner account cannot be modified or removed here.
app.get("/admin/users", requireUser, requireAdmin, async (_req, res) => {
  try {
    initFirebase();
    const snap = await getFirestore().collection("users").get();
    const users = await Promise.all(snap.docs.map(async doc => {
      const data = toClientValue(doc.data());
      const session = isMemberRole(data.role) ? await getFirestore().collection("loginSessions").doc(doc.id).get() : null;
      return { uid: doc.id, ...data, loginSessionActive: !!session?.exists, sessionInfo: session?.exists ? toClientValue(session.data()) : null, lastLoginAt: session?.exists ? toClientValue(session.data().lastLoginAt || session.data().createdAt) : data.lastLoginAt || null, lastBrowserName: session?.exists ? (session.data().browserName || data.lastBrowserName || "Google Chrome") : data.lastBrowserName || null, password: undefined };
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
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const accountType = String(req.body?.accountType || "member");
    const durationDays = Number(req.body?.durationDays);
    if (!email || password.length < 12) {
      return res.status(400).json({ error: "A valid email and password of at least 12 characters are required." });
    }
    if (!["member", "trial"].includes(accountType)) return res.status(400).json({ error: "Invalid account role." });
    if (accountType === "member" && ![30, 90, 120].includes(durationDays)) {
      return res.status(400).json({ error: "Choose an account duration of 30, 90, or 120 days." });
    }
    const expiresAt = new Date(Date.now() + (accountType === "trial" ? 12 * 60 * 60 * 1000 : durationDays * 24 * 60 * 60 * 1000)).toISOString();
    const auth = getAuth();
    const uid = String(req.body?.uid || "").trim();
    const displayName = String(req.body?.displayName || "").trim();
    const created = await auth.createUser({ ...(uid ? { uid } : {}), email, password, displayName: displayName || undefined, emailVerified: false, disabled: false });
    await auth.setCustomUserClaims(created.uid, { role: accountType, owner: false });
    const profile = {
      uid: created.uid,
      email,
      displayName: displayName || email.split("@")[0],
      role: accountType,
      status: "active",
      owner: false,
      online: false,
      ...(accountType === "trial" ? { durationHours: 12 } : { durationDays }),
      expiresAt,
      createdAt: FieldValue.serverTimestamp()
    };
    await getFirestore().collection("users").doc(created.uid).set(profile);
    return res.status(201).json({ ok: true, user: { ...profile, createdAt: null } });
  } catch (error) {
    if (error.code === "auth/email-already-exists") return res.status(409).json({ error: "Email already exists." });
    console.error("Create member failed:", error);
    return res.status(500).json({ error: "Could not create member." });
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
        await getFirestore().collection("loginSessions").doc(uid).delete();
      }
    }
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
    await getFirestore().collection("loginSessions").doc(uid).delete();
    return res.json({ ok: true, uid });
  } catch (error) {
    console.error("Reset member session failed:", error);
    return res.status(500).json({ error: "Could not reset member session." });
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
    await getFirestore().collection("loginSessions").doc(uid).delete();
    await ref.delete();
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
app.get("/data/:collection", requireUser, async (req, res) => {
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
app.post("/data/:collection", requireUser, async (req, res) => {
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
app.patch("/data/:collection/:id", requireUser, async (req, res) => {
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
app.delete("/data/:collection/:id", requireUser, async (req, res) => {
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

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`HD ZALO API listening on ${port}`));
