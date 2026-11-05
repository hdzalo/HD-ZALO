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
    #hdz-license-shield{position:fixed;inset:0;z-index:2147483647;background:radial-gradient(ellipse at 50% 18%,#303030 0%,#111 55%,#050505 100%);color:#f7f7f7;display:flex;align-items:center;justify-content:center;padding:14px;font:13px Inter,Segoe UI,Arial,sans-serif}
    #hdz-license-shield *{box-sizing:border-box}
    #hdz-license-card{width:100%;max-width:330px;background:linear-gradient(155deg,#181818,#090909);border:1px solid #e8e8e8;border-radius:18px;padding:22px 20px;box-shadow:0 0 7px #fff9,0 0 20px #fff4,0 18px 55px #000d,inset 0 0 18px #fff08;position:relative;overflow:hidden}
    #hdz-license-card:before{content:"";position:absolute;top:0;left:18%;right:18%;height:2px;background:#fff;box-shadow:0 0 8px #fff,0 0 18px #fff}
    #hdz-license-brand{display:flex;align-items:center;gap:13px;margin-bottom:12px}
    #hdz-license-logo{font-size:37px;line-height:1;font-weight:950;font-style:italic;letter-spacing:-5px;color:#080808;background:#fff;border:1px solid #fff;border-radius:9px;padding:7px 13px 9px 9px;box-shadow:0 0 7px #fff,0 0 16px #fff8}
    #hdz-license-card h2{margin:0;font-size:22px;letter-spacing:1.5px;font-weight:900;color:#fff;text-shadow:0 0 8px #fff8}
    #hdz-license-tagline{font-size:11px;color:#bbb;letter-spacing:.2px;margin-top:3px}
    #hdz-license-card p{color:#ccc;line-height:1.6;margin:0 0 14px}
    #hdz-license-card input{width:100%;margin:6px 0;padding:12px 13px;border-radius:10px;border:1px solid #666;background:#080808;color:#fff;font:inherit;outline:none;transition:.18s}
    #hdz-license-card input:focus{border-color:#fff;box-shadow:0 0 0 2px #fff3,0 0 12px #fff6}
    #hdz-license-card button{width:100%;margin-top:10px;padding:12px;border:1px solid #fff;border-radius:10px;background:#f5f5f5;color:#090909;font-weight:850;cursor:pointer;box-shadow:0 0 7px #fff9,0 0 16px #fff4;transition:.18s}
    #hdz-license-card button:hover{background:#fff;box-shadow:0 0 10px #fff,0 0 23px #fff8;transform:translateY(-1px)}
    #hdz-license-card button:disabled{opacity:.55;cursor:wait;transform:none}
    #hdz-license-msg{min-height:22px;color:#eee;margin-top:10px;line-height:1.4}
    #hdz-license-meta{font-size:11px;color:#aaa;margin-top:12px;line-height:1.5}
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
        oscillator.frequency.setValueAtTime(660, audio.currentTime);
        oscillator.frequency.exponentialRampToValueAtTime(880, audio.currentTime + 0.11);
        gain.gain.setValueAtTime(0.0001, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.065, audio.currentTime + 0.025);
        gain.gain.setValueAtTime(0.065, audio.currentTime + 0.12);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.24);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start();
        oscillator.stop(audio.currentTime + 0.25);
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