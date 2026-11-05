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
    #hdz-license-shield{position:fixed;inset:0;z-index:2147483647;background:radial-gradient(circle at 50% 0%,#252525 0,#101010 46%,#050505 100%);color:#f5f5f5;display:flex;align-items:center;justify-content:center;padding:18px;font:13px Inter,Segoe UI,Arial,sans-serif}
    #hdz-license-shield *{box-sizing:border-box}
    #hdz-license-card{width:min(760px,calc(100vw - 36px));max-width:760px;background:#111;border:1px solid #3a3a3a;border-radius:20px;padding:30px 34px;box-shadow:0 24px 70px #000b;position:relative;overflow:hidden;display:grid;grid-template-columns:minmax(230px,.9fr) minmax(320px,1.1fr);column-gap:34px;align-items:center}
    #hdz-license-card:before{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,#fff,#555,transparent)}
    #hdz-license-brand{grid-column:1;display:flex;align-items:center;gap:15px;margin:0 0 18px}
    #hdz-license-logo{font-size:40px;line-height:1;font-weight:950;font-style:italic;letter-spacing:-5px;color:#080808;background:#f5f5f5;border-radius:10px;padding:8px 14px 10px 10px;box-shadow:5px 5px 0 #555}
    #hdz-license-card h2{margin:0;font-size:25px;letter-spacing:1.5px;font-weight:900;color:#fff}
    #hdz-license-tagline{font-size:12px;color:#aaa;letter-spacing:.2px;margin-top:4px}
    #hdz-license-card p{grid-column:1;color:#aaa;line-height:1.7;margin:0;max-width:290px}
    #hdz-license-form{grid-column:2;grid-row:1 / span 2;display:grid;grid-template-columns:1fr 1fr;gap:12px;align-self:center}
    #hdz-license-card input{width:100%;min-width:0;margin:0;padding:14px;border-radius:10px;border:1px solid #3b3b3b;background:#090909;color:#fff;font:inherit;outline:none}
    #hdz-license-card input:focus{border-color:#eee;box-shadow:0 0 0 3px #fff1}
    #hdz-license-card button{grid-column:1 / -1;width:100%;margin-top:2px;padding:14px;border:1px solid #fff;border-radius:10px;background:#f4f4f4;color:#090909;font-weight:800;cursor:pointer}
    #hdz-license-card button:hover{background:#d5d5d5}
    #hdz-license-card button:disabled{opacity:.55;cursor:wait}
    #hdz-license-msg{grid-column:2;min-height:22px;color:#eee;margin-top:8px;line-height:1.4}
    #hdz-license-meta{grid-column:2;font-size:11px;color:#888;margin-top:4px;line-height:1.5}
    @media(max-width:620px){#hdz-license-card{width:min(480px,calc(100vw - 28px));grid-template-columns:1fr;padding:25px 22px;row-gap:15px}#hdz-license-brand,#hdz-license-card p,#hdz-license-form,#hdz-license-msg,#hdz-license-meta{grid-column:1;grid-row:auto}#hdz-license-brand{margin-bottom:0}#hdz-license-card p{max-width:none}#hdz-license-form{grid-template-columns:1fr;gap:10px}#hdz-license-card button{grid-column:1}}
  `;
  document.documentElement.append(style);
  const shield = document.createElement("div");
  shield.id = "hdz-license-shield";
  shield.innerHTML = '<div id="hdz-license-card"><div id="hdz-license-brand"><div id="hdz-license-logo">HD</div><div><h2>HD ZALO</h2><div id="hdz-license-tagline">Tool Zalo Liên Hệ Telegram hdtoolv1</div></div></div><p>ĐĂNG NHẬP HỆ THỐNG<br>Liên hệ Telegram @hdtoolv1 nhận tài khoản được phê duyệt mới có quyền truy cập!</p><form id="hdz-license-form"><input id="hdz-license-email" type="email" placeholder="Email tài khoản" autocomplete="username" required><input id="hdz-license-password" type="password" placeholder="Mật khẩu" autocomplete="current-password" required><button type="submit">Đăng nhập và kiểm tra hạn</button></form><div id="hdz-license-msg" role="status"></div><div id="hdz-license-meta"></div></div>';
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
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const audio = new AudioCtx();
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.12, audio.currentTime + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.16);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start();
        oscillator.stop(audio.currentTime + 0.17);
        oscillator.onended = () => audio.close();
      }
    } catch (soundError) { console.debug("[HD ZALO] Login sound unavailable:", soundError); }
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