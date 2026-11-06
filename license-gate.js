(() => {
  const API = "https://hd-zalo.onrender.com";
  const TOKEN_KEY = "hdz_license_token";
  const REFRESH_KEY = "hdz_license_refresh";
  const DEVICE_KEY = "zalo_device_id";
  async function getDeviceId() {
    const saved = await chrome.storage.local.get(DEVICE_KEY);
    if (saved[DEVICE_KEY]) return saved[DEVICE_KEY];
    const id = "hdz-" + crypto.randomUUID();
    await chrome.storage.local.set({[DEVICE_KEY]:id});
    return id;
  }
  // Shared authenticated API client used by the legacy dashboard data layer.
  window.HDZ_API = async (path, options = {}) => {
    const saved = await chrome.storage.local.get([TOKEN_KEY, REFRESH_KEY]);
    const deviceId = await getDeviceId();
    let token = saved[TOKEN_KEY];
    if (!token) throw new Error("Phiên HD ZALO đã hết hạn. Vui lòng đăng nhập lại.");
    const send = async current => fetch(API + path, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: "Bearer " + current, "X-HD-Device-ID": deviceId,
        ...(options.body && typeof options.body !== "string" ? {"Content-Type":"application/json"} : {}) },
      body: options.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body
    });
    let response = await send(token);
    if (response.status === 401 && saved[REFRESH_KEY]) {
      const rr = await fetch(API + "/auth/refresh", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken:saved[REFRESH_KEY],deviceId})});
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

  style.textContent += `
    /* HD ZALO Admin – compact Black Glass table polish */
    body:has(table thead th:nth-child(7)) table{border-collapse:separate;border-spacing:0;min-width:900px}
    body:has(table thead th:nth-child(7)) table thead{background:rgba(255,255,255,.035)}
    body:has(table thead th:nth-child(7)) table thead th{padding:15px 16px;color:#9ca9ba;font-size:10px;font-weight:800;letter-spacing:.09em;white-space:nowrap}
    body:has(table thead th:nth-child(7)) table tbody tr{background:rgba(13,18,27,.42);transition:background .18s}
    body:has(table thead th:nth-child(7)) table tbody tr:hover{background:rgba(148,163,184,.09)}
    body:has(table thead th:nth-child(7)) table tbody td{padding:16px;border-top:1px solid rgba(255,255,255,.045);vertical-align:middle}
    body:has(table thead th:nth-child(7)) table tbody tr:first-child td{border-top:0}
    body:has(table thead th:nth-child(7)) table tbody td:first-child p:first-child{color:#f1f5f9;font-weight:700}
    body:has(table thead th:nth-child(7)) table tbody td:first-child p:last-child{color:#8793a4}
    body:has(table thead th:nth-child(7)) table tbody td button{border-radius:8px;transition:all .16s}
    body:has(table thead th:nth-child(7)) table tbody td button:hover{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.2)}
    #hdz-license-logout:hover{background:#263244!important;border-color:#9aa8bb!important;transform:translateY(-2px)}
    #hdz-license-logout:disabled{opacity:.55;cursor:wait;transform:none}
    @media(max-width:700px){#hdz-license-logout{right:12px!important;bottom:12px!important}}
  `;


  style.textContent += `
    /* License login + floating logout aligned with Admin Control Center */
    #hdz-license-shield{background:radial-gradient(ellipse at 78% -18%,#1c3652 0,transparent 40%),#080b12!important;color:#edf3fb!important}
    #hdz-license-card{width:100%!important;max-width:430px!important;padding:26px!important;background:linear-gradient(145deg,#131d2a,#0d141e)!important;border:1px solid #263447!important;border-radius:16px!important;box-shadow:0 16px 45px #0008!important}
    #hdz-license-card:before{height:2px!important;background:linear-gradient(90deg,transparent,#8bbcff,transparent)!important;box-shadow:0 0 14px #8bbcff66!important}
    #hdz-license-logo{color:#eaf4ff!important;background:linear-gradient(145deg,#1b2d42,#101925)!important;border:1px solid #56718f!important;border-radius:13px!important;box-shadow:0 8px 24px #0005!important}
    #hdz-license-card h2{color:#edf3fb!important;text-shadow:none!important;letter-spacing:.08em!important}
    #hdz-license-tagline{color:#8194ab!important}
    #hdz-license-card p{color:#9aabc0!important}
    #hdz-license-card input{background:#0b121c!important;color:#edf3fb!important;border:1px solid #2a3a4d!important;border-radius:10px!important;min-height:44px!important;box-shadow:none!important}
    #hdz-license-card input::placeholder{color:#64768d!important}
    #hdz-license-card input:focus{border-color:#80b9ff!important;box-shadow:0 0 0 3px #80b9ff18!important}
    #hdz-license-card button{background:linear-gradient(135deg,#c6e0ff,#78aef0)!important;color:#081321!important;border:1px solid #a8cefa!important;border-radius:10px!important;box-shadow:0 6px 18px #0004!important}
    #hdz-license-card button:hover{background:linear-gradient(135deg,#d7eaff,#91bdf0)!important;box-shadow:0 8px 20px #0006!important}
    #hdz-license-msg{color:#a7ceff!important}
    #hdz-license-meta{color:#8b9bb0!important}
    #hdz-license-logout{background:rgba(23,35,52,.96)!important;border-color:#2b4058!important;color:#d9e7f8!important;box-shadow:0 8px 24px #0008!important}
    #hdz-license-logout:hover{background:#20334a!important;border-color:#527ca7!important;color:#fff!important}
    @media(max-width:480px){#hdz-license-card{max-width:430px!important;padding:21px!important}}
    /* HD ZALO v1.2.4 — Light login screen */
    #hdz-license-shield{background:linear-gradient(145deg,#f4f9fd,#eaf4fb)!important;color:#26384a!important}
    #hdz-license-card{background:#fff!important;border:1px solid #dce8f3!important;border-radius:17px!important;box-shadow:0 18px 50px rgba(43,91,132,.14)!important}
    #hdz-license-card:before{background:linear-gradient(90deg,transparent,#83c5ee,transparent)!important;box-shadow:0 0 10px rgba(112,183,229,.25)!important}
    #hdz-license-logo{color:#245b7e!important;background:linear-gradient(145deg,#e7f4fd,#d6ebfa)!important;border:1px solid #c5e1f4!important;box-shadow:0 4px 12px rgba(76,153,210,.12)!important}
    #hdz-license-card h2{color:#267eb5!important;text-shadow:none!important}
    #hdz-license-card p{color:#647b90!important}
    #hdz-license-card input{background:#fbfdff!important;color:#26384a!important;border:1px solid #d5e2ee!important}
    #hdz-license-card input::placeholder{color:#9aabba!important}
    #hdz-license-card input:focus{border-color:#78bce9!important;box-shadow:0 0 0 3px rgba(105,180,230,.16)!important}
    #hdz-license-card button{background:linear-gradient(135deg,#a9d9f7,#78bce9)!important;color:#123c5a!important;border:1px solid #8bc8ef!important;box-shadow:0 4px 12px rgba(74,153,207,.15)!important}
    #hdz-license-card button:hover{background:linear-gradient(135deg,#bfe5fb,#8bc8ef)!important;box-shadow:0 6px 15px rgba(74,153,207,.2)!important}
    #hdz-license-msg{color:#287eaf!important}
    #hdz-license-meta{color:#74879a!important}
    #hdz-license-logout{background:rgba(255,255,255,.97)!important;border-color:#cfe0ed!important;color:#49647c!important;box-shadow:0 5px 16px rgba(43,91,132,.12)!important}
    #hdz-license-logout:hover{background:#eaf5fd!important;border-color:#a9d3ef!important;color:#246b9e!important}
  `;
  const shield = document.createElement("div");
  shield.id = "hdz-license-shield";
  shield.innerHTML = '<div id="hdz-license-card"><div id="hdz-license-brand"><div id="hdz-license-logo">HD</div><div><h2 class="hd-brand-glow">HD ZALO</h2></div></div><p>ĐĂNG NHẬP HỆ THỐNG</p><form id="hdz-license-form"><input id="hdz-license-email" type="email" placeholder="Email tài khoản" autocomplete="username" required><input id="hdz-license-password" type="password" placeholder="Mật khẩu" autocomplete="current-password" required><button type="submit">Đăng nhập và kiểm tra hạn</button></form><div id="hdz-license-msg" role="status"></div><div id="hdz-license-meta"></div></div>';
  document.documentElement.append(shield);
  const $ = id => document.getElementById(id);
  const say = value => { $("hdz-license-msg").textContent = value || ""; };
  const meta = user => {
    const expiry = user && user.expiresAt ? (" • Hết hạn: " + new Date(user.expiresAt).toLocaleString("vi-VN")) : (user && user.owner ? " • Không giới hạn" : "");
    $("hdz-license-meta").textContent = user ? (user.email + " • " + user.role + (user.owner ? " • Chủ sở hữu" : "") + expiry) : "";
  };
  async function getMe(token) {
    const deviceId = await getDeviceId();
    const r = await fetch(API + "/auth/me", {headers:{Authorization:"Bearer " + token,"X-HD-Device-ID":deviceId}});
    const d = await r.json().catch(()=>({}));
    if (!r.ok) throw new Error(d.error || "Phiên đăng nhập không hợp lệ.");
    return d.user;
  }
  function showLogoutControl() {
    if (document.getElementById("hdz-license-logout")) return;
    const button = document.createElement("button");
    button.id = "hdz-license-logout"; button.type = "button"; button.textContent = "Đăng Xuất";
    button.style.cssText = "position:fixed;right:18px;bottom:18px;top:auto;z-index:2147483646;padding:8px 13px;border:1px solid #596579;border-radius:10px;background:rgba(15,20,29,.94);color:#e8edf5;font:700 11px Inter,Segoe UI,Arial,sans-serif;letter-spacing:.2px;cursor:pointer;box-shadow:0 6px 22px #0009;backdrop-filter:blur(12px);transition:background .18s,border-color .18s,transform .18s";
    button.addEventListener("click", async () => {
      if (!window.confirm("Đăng xuất tài khoản HD ZALO khỏi Chrome này?")) return;
      button.disabled = true;
      try {
        const saved = await chrome.storage.local.get([TOKEN_KEY]);
        if (saved[TOKEN_KEY]) await fetch(API + "/auth/logout", {method:"POST",headers:{Authorization:"Bearer "+saved[TOKEN_KEY],"X-HD-Device-ID":await getDeviceId()}});
      } catch (error) { console.warn("[HD ZALO] Logout request failed:", error); }
      await chrome.storage.local.remove([TOKEN_KEY, REFRESH_KEY]);
      location.reload();
    });
    document.documentElement.append(button);
  }
  async function validateSaved() {
    const saved = await chrome.storage.local.get([TOKEN_KEY, REFRESH_KEY]);
    if (!saved[TOKEN_KEY]) return false;
    try {
      const user = await getMe(saved[TOKEN_KEY]);
      meta(user); shield.remove(); showLogoutControl(); return true;
    } catch (first) {
      if (saved[REFRESH_KEY]) {
        try {
          const r = await fetch(API + "/auth/refresh", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken:saved[REFRESH_KEY],deviceId:await getDeviceId()})});
          const d = await r.json().catch(()=>({}));
          if (r.ok && d.token) {
            await chrome.storage.local.set({[TOKEN_KEY]:d.token,[REFRESH_KEY]:d.refreshToken || saved[REFRESH_KEY]});
            const user = await getMe(d.token); meta(user); shield.remove(); showLogoutControl(); return true;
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
      const browserName = /Edg\//.test(navigator.userAgent) ? "Microsoft Edge" : /OPR\//.test(navigator.userAgent) ? "Opera" : /Brave/.test(navigator.userAgent) ? "Brave" : "Google Chrome";
      const r = await fetch(API + "/auth/login", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("hdz-license-email").value.trim(),password:$("hdz-license-password").value,deviceId:await getDeviceId(),browserName})});
      const d = await r.json().catch(()=>({}));
      if (!r.ok) throw new Error(d.error || "Đăng nhập thất bại.");
      await chrome.storage.local.set({[TOKEN_KEY]:d.token,[REFRESH_KEY]:d.refreshToken});
      const user = await getMe(d.token);
      meta(user); shield.remove(); showLogoutControl();
    } catch (error) { say(error.message || "Không thể kết nối máy chủ."); }
    finally { button.disabled = false; }
  });
  validateSaved().catch(error => say(error.message || "Không thể kiểm tra tài khoản."));
})();