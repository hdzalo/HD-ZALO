(() => {
  const API = "https://hd-zalo.onrender.com";
  const TOKEN_KEY = "hdz_license_token";
  const REFRESH_KEY = "hdz_license_refresh";
  // Shared authenticated API client used by the legacy dashboard data layer.
  window.HDZ_API = async (path, options = {}) => {
    const saved = await chrome.storage.local.get([TOKEN_KEY, REFRESH_KEY]);
    let token = saved[TOKEN_KEY];
    if (!token) throw new Error("Phiên HD ZALO đã hết hạn. Vui lòng đăng nhập lại.");
    const send = async current => fetch(API + path, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: "Bearer " + current,
        ...(options.body && typeof options.body !== "string" ? {"Content-Type":"application/json"} : {}) },
      body: options.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body
    });
    let response = await send(token);
    if (response.status === 401 && saved[REFRESH_KEY]) {
      const rr = await fetch(API + "/auth/refresh", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken:saved[REFRESH_KEY]})});
      const refreshed = await rr.json().catch(()=>({}));
      if (rr.ok && refreshed.token) {
        token = refreshed.token;
        await chrome.storage.local.set({[TOKEN_KEY]:token,[REFRESH_KEY]:refreshed.refreshToken || saved[REFRESH_KEY]});
        response = await send(token);
      }
    }
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || "Yêu cầu máy chủ thất bại.");
    return data;
  };
  const style = document.createElement("style");
  style.textContent = `
    #hdz-license-shield{position:fixed;inset:0;z-index:2147483647;background:linear-gradient(145deg,#eef6ff,#f8fbff);color:#17365d;display:flex;align-items:center;justify-content:center;padding:22px;font:14px system-ui,sans-serif}
    #hdz-license-shield *{box-sizing:border-box}
    #hdz-license-card{width:100%;max-width:390px;background:#fff;border:1px solid #d8e6f5;border-radius:16px;padding:24px;box-shadow:0 22px 65px rgba(28,83,145,.16)}
    #hdz-license-card h2{margin:0 0 7px;font-size:21px}
    #hdz-license-card p{color:#607b99;line-height:1.5}
    #hdz-license-card input{width:100%;margin:7px 0;padding:12px;border-radius:9px;border:1px solid #d4e2f1;background:#f9fcff;color:#17365d;font:inherit}
    #hdz-license-card button{width:100%;margin-top:10px;padding:12px;border:0;border-radius:9px;background:linear-gradient(135deg,#2387df,#1263b5);color:#fff;font-weight:700;cursor:pointer}
    #hdz-license-msg{min-height:22px;color:#d23d55;margin-top:10px;line-height:1.4}
    #hdz-license-meta{font-size:12px;color:#7188a3;margin-top:12px}
  `;
  document.documentElement.append(style);
  const shield = document.createElement("div");
  shield.id = "hdz-license-shield";
  shield.innerHTML = '<div id="hdz-license-card"><h2>HD ZALO</h2><p>Đăng nhập tài khoản Member hoặc Admin để sử dụng tiện ích.</p><form id="hdz-license-form"><input id="hdz-license-email" type="email" placeholder="Email tài khoản" autocomplete="username" required><input id="hdz-license-password" type="password" placeholder="Mật khẩu" autocomplete="current-password" required><button type="submit">Đăng nhập và kiểm tra hạn</button></form><div id="hdz-license-msg" role="status"></div><div id="hdz-license-meta"></div></div>';
  document.documentElement.append(shield);
  const $ = id => document.getElementById(id);
  const say = value => { $("hdz-license-msg").textContent = value || ""; };
  const meta = user => {
    const expiry = user && user.expiresAt ? (" • Hết hạn: " + new Date(user.expiresAt).toLocaleString("vi-VN")) : (user && user.owner ? " • Không giới hạn" : "");
    $("hdz-license-meta").textContent = user ? (user.email + " • " + user.role + (user.owner ? " • Chủ sở hữu" : "") + expiry) : "";
  };
  async function getMe(token) {
    const r = await fetch(API + "/auth/me", {headers:{Authorization:"Bearer " + token}});
    const d = await r.json().catch(()=>({}));
    if (!r.ok) throw new Error(d.error || "Phiên đăng nhập không hợp lệ.");
    return d.user;
  }
  async function validateSaved() {
    const saved = await chrome.storage.local.get([TOKEN_KEY, REFRESH_KEY]);
    if (!saved[TOKEN_KEY]) return false;
    try {
      const user = await getMe(saved[TOKEN_KEY]);
      meta(user); shield.remove(); return true;
    } catch (first) {
      if (saved[REFRESH_KEY]) {
        try {
          const r = await fetch(API + "/auth/refresh", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken:saved[REFRESH_KEY]})});
          const d = await r.json().catch(()=>({}));
          if (r.ok && d.token) {
            await chrome.storage.local.set({[TOKEN_KEY]:d.token,[REFRESH_KEY]:d.refreshToken || saved[REFRESH_KEY]});
            const user = await getMe(d.token); meta(user); shield.remove(); return true;
          }
          throw new Error(d.error || "Tài khoản đã hết hạn hoặc bị khóa.");
        } catch (e) { await chrome.storage.local.remove([TOKEN_KEY,REFRESH_KEY]); say(e.message); return false; }
      }
      await chrome.storage.local.remove([TOKEN_KEY,REFRESH_KEY]);
      say(first.message); return false;
    }
  }
  $("hdz-license-form").addEventListener("submit", async e => {
    e.preventDefault();
    const button = $("hdz-license-form").querySelector("button");
    button.disabled = true; say("Đang xác thực tài khoản...");
    try {
      const r = await fetch(API + "/auth/login", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("hdz-license-email").value.trim(),password:$("hdz-license-password").value})});
      const d = await r.json().catch(()=>({}));
      if (!r.ok) throw new Error(d.error || "Đăng nhập thất bại.");
      await chrome.storage.local.set({[TOKEN_KEY]:d.token,[REFRESH_KEY]:d.refreshToken});
      const user = await getMe(d.token);
      meta(user); shield.remove();
    } catch (error) { say(error.message || "Không thể kết nối máy chủ."); }
    finally { button.disabled = false; }
  });
  validateSaved().catch(error => say(error.message || "Không thể kiểm tra tài khoản."));
})();