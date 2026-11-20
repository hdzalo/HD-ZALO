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
    #hdz-license-card .hdz-link-button{background:transparent!important;color:#397fb0!important;border:0!important;box-shadow:none!important;padding:8px 4px!important;margin-top:8px!important;font-weight:750!important}
    #hdz-license-card .hdz-link-button:hover{background:rgba(120,188,233,.10)!important;transform:none!important;box-shadow:none!important}
    #hdz-register-view[hidden],#hdz-login-view[hidden],#hdz-member-view[hidden]{display:none!important}
    #hdz-license-msg{min-height:22px;color:#eee;margin-top:10px;line-height:1.5;white-space:pre-line}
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
  shield.innerHTML = '<div id="hdz-license-card"><div id="hdz-license-brand"><div id="hdz-license-logo">HD</div><div><h2 class="hd-brand-glow">HD ZALO</h2></div></div><section id="hdz-login-view"><p>ĐĂNG NHẬP HỆ THỐNG</p><form id="hdz-license-form"><input id="hdz-license-email" type="email" placeholder="Email tài khoản" autocomplete="username" required><input id="hdz-license-password" type="password" placeholder="Mật khẩu" autocomplete="current-password" required><button type="submit">Đăng nhập</button></form><button id="hdz-show-register" type="button" class="hdz-link-button">Chưa có tài khoản? Đăng ký ngay</button></section><section id="hdz-register-view" hidden><p>ĐĂNG KÝ TÀI KHOẢN</p><form id="hdz-register-form"><input id="hdz-register-email" type="email" placeholder="Email tài khoản" autocomplete="email" required><input id="hdz-register-password" type="password" placeholder="Mật khẩu (ít nhất 6 ký tự)" autocomplete="new-password" minlength="6" required><input id="hdz-register-confirm" type="password" placeholder="Nhập lại mật khẩu" autocomplete="new-password" minlength="6" required><input id="hdz-register-referral" type="text" placeholder="Mã giới thiệu (không bắt buộc)" autocomplete="off"><button id="hdz-register-submit" type="submit">Tạo tài khoản miễn phí</button></form><button id="hdz-show-login" type="button" class="hdz-link-button">Đã có tài khoản? Đăng nhập</button></section><section id="hdz-member-view" hidden><p>THÀNH VIÊN CHƯA KÍCH HOẠT GÓI</p><div id="hdz-member-summary" style="font-size:13px;line-height:1.7;color:#647b90;margin:0 0 14px"></div><form id="hdz-renew-form"><input id="hdz-renew-key" type="text" placeholder="Nhập Key gia hạn do Admin cấp" autocomplete="off" required><button id="hdz-renew-submit" type="submit">Kích hoạt / Gia hạn ngay</button></form><button id="hdz-member-logout" type="button" class="hdz-link-button">Đăng xuất</button></section><div id="hdz-license-msg" role="status"></div><div id="hdz-license-meta"></div></div>';
  document.documentElement.append(shield);
  const $ = id => document.getElementById(id);
  const say = value => { $("hdz-license-msg").textContent = value || ""; };
  const meta = user => {
    const expiry = user && user.expiresAt ? (" • Hết hạn: " + new Date(user.expiresAt).toLocaleString("vi-VN")) : (user && user.owner ? " • Không giới hạn" : " • Chưa kích hoạt gói");
    $("hdz-license-meta").textContent = user ? (user.email + " • " + user.role + (user.owner ? " • Chủ sở hữu" : "") + expiry) : "";
  };
  async function getMe(token) {
    const deviceId = await getDeviceId();
    const r = await fetch(API + "/auth/me", {headers:{Authorization:"Bearer " + token,"X-HD-Device-ID":deviceId}});
    const d = await r.json().catch(()=>({}));
    if (!r.ok) throw new Error(d.error || "Phiên đăng nhập không hợp lệ.");
    return d.user;
  }
  async function finishAuthenticated(user) {
    meta(user);
    if (user.owner === true || user.subscriptionActive === true) {
      await chrome.storage.local.set({hdz_license_entitled:true});
      shield.remove(); showLogoutControl(); showRenewControl(user); initMemberAnnouncements().catch(console.warn);
      return;
    }
    await chrome.storage.local.set({hdz_license_entitled:false});
    $("hdz-login-view").hidden = true; $("hdz-register-view").hidden = true; $("hdz-member-view").hidden = false;
    $("hdz-member-summary").textContent = user.email + " đã đăng nhập thành công. Tài khoản vẫn được giữ nguyên, nhưng công cụ chỉ mở sau khi nhập Key gia hạn hợp lệ.";
    say("Tài khoản chưa có gói sử dụng. Nhập Key do Admin cấp để mở khóa công cụ.");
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
  function showRenewControl(user) {
    if (!user || user.owner === true || user.role === "admin") return;
    if (document.getElementById("hdz-renew-open")) return;
    const style=document.createElement("style");
    style.textContent="#hdz-renew-open{position:fixed;right:112px;bottom:18px;z-index:2147483646;border:1px solid #82bce7;border-radius:10px;padding:9px 13px;background:#e7f4fd;color:#245b7e;font:800 11px Inter,Segoe UI,Arial,sans-serif;cursor:pointer;box-shadow:0 6px 20px #0002}#hdz-renew-modal{position:fixed;inset:0;z-index:2147483647;background:#10223566;display:none;align-items:center;justify-content:center;padding:18px;font:13px Inter,Segoe UI,Arial,sans-serif}#hdz-renew-modal.open{display:flex}#hdz-renew-box{width:min(390px,100%);background:#fff;border:1px solid #cfe0ed;border-radius:16px;padding:20px;box-shadow:0 18px 60px #0005;color:#26384a}#hdz-renew-box h3{margin:0 0 8px;font-size:18px;color:#267eb5}#hdz-renew-box p{color:#647b90;line-height:1.5}#hdz-renew-box input{width:100%;padding:12px;border:1px solid #d5e2ee;border-radius:9px;box-sizing:border-box;color:#26384a;background:#fbfdff}#hdz-renew-box button{padding:10px 13px;border-radius:9px;border:1px solid #8bc8ef;background:#a9d9f7;color:#123c5a;font-weight:800;cursor:pointer}#hdz-renew-close{float:right;background:#fff!important;border-color:#d5e2ee!important;color:#526b80!important}#hdz-renew-modal-msg{min-height:18px;color:#287eaf;margin-top:10px;line-height:1.5}@media(max-width:480px){#hdz-renew-open{right:100px;bottom:12px}}";
    document.documentElement.append(style);
    const open=document.createElement("button");open.id="hdz-renew-open";open.type="button";open.textContent="♻ Gia hạn";
    const modal=document.createElement("div");modal.id="hdz-renew-modal";
    modal.innerHTML='<div id="hdz-renew-box"><button id="hdz-renew-close" type="button">Đóng</button><h3>Gia hạn ZyloZalo</h3><p>Nhập Key gia hạn do Admin cấp. Thời gian mới sẽ được cộng vào ngày hết hạn hiện tại.</p><form id="hdz-renew-modal-form"><input id="hdz-renew-modal-key" type="text" placeholder="Nhập Key gia hạn" autocomplete="off" required><button id="hdz-renew-modal-submit" type="submit" style="width:100%;margin-top:10px">Xác nhận gia hạn</button></form><div id="hdz-renew-modal-msg" role="status"></div></div>';
    document.documentElement.append(open,modal);
    open.addEventListener("click",()=>{modal.classList.add("open");document.getElementById("hdz-renew-modal-key").focus();});
    document.getElementById("hdz-renew-close").addEventListener("click",()=>modal.classList.remove("open"));
    modal.addEventListener("click",e=>{if(e.target===modal)modal.classList.remove("open");});
    document.getElementById("hdz-renew-modal-form").addEventListener("submit",async e=>{
      e.preventDefault();const submit=document.getElementById("hdz-renew-modal-submit"),msg=document.getElementById("hdz-renew-modal-msg");
      submit.disabled=true;msg.textContent="Đang xác thực Key...";
      try{
        const result=await window.HDZ_API("/auth/renew",{method:"POST",body:{key:document.getElementById("hdz-renew-modal-key").value.trim().toUpperCase()}});
        const saved=await chrome.storage.local.get([TOKEN_KEY]),fresh=await getMe(saved[TOKEN_KEY]);
        if(fresh.subscriptionActive!==true)throw new Error("Chưa thể xác nhận gói đã kích hoạt. Hãy đăng nhập lại.");
        document.getElementById("hdz-renew-modal-key").value="";
        meta(fresh);modal.classList.remove("open");msg.textContent=result.message||"Gia hạn thành công.";
        showRenewControl(fresh);
      }catch(error){msg.textContent=error.message||"Không thể gia hạn tài khoản.";}
      finally{submit.disabled=false;}
    });
  }

  // Member announcements: shared by the extension popup and dashboard.
  let announcementTimer = null;
  async function initMemberAnnouncements() {
    if (document.getElementById("zylo-announcement-bell")) return;
    const style = document.createElement("style");
    style.id = "zylo-announcement-style";
    style.textContent = `
      #zylo-announcement-bell{position:fixed;right:18px;top:18px;z-index:2147483645;width:44px;height:44px;border:1px solid #6845a5;border-radius:14px;background:linear-gradient(145deg,#211633,#100d19);color:#eee7ff;box-shadow:0 8px 28px #0008,0 0 18px #8b5cf633;cursor:pointer;font:700 19px Inter,Segoe UI,sans-serif}
      #zylo-announcement-bell:hover{border-color:#b48aff;transform:translateY(-1px)}
      #zylo-announcement-count{position:absolute;right:-5px;top:-6px;min-width:18px;height:18px;padding:0 4px;border-radius:20px;background:#ef4444;color:white;font:800 10px/18px Inter,Segoe UI,sans-serif}
      #zylo-announcement-panel{position:fixed;right:18px;top:70px;z-index:2147483646;width:min(390px,calc(100vw - 28px));max-height:min(560px,calc(100vh - 95px));overflow:auto;border:1px solid #49346b;border-radius:17px;background:linear-gradient(155deg,#191326,#0c0a12);color:#eee8ff;box-shadow:0 18px 60px #000c;font:13px Inter,Segoe UI,sans-serif}
      #zylo-announcement-panel[hidden]{display:none}
      #zylo-announcement-panel .zylo-head{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;padding:15px 16px;background:#191326;border-bottom:1px solid #38284e;font-weight:850}
      #zylo-announcement-panel .zylo-close{border:0;background:transparent;color:#c4b5fd;font-size:21px;cursor:pointer}
      #zylo-announcement-list{padding:10px;display:grid;gap:9px}
      .zylo-ann-item{padding:12px;border:1px solid #352747;border-radius:12px;background:#171121}
      .zylo-ann-item[data-level="warning"]{border-color:#805b24;background:#21190f}
      .zylo-ann-item[data-level="maintenance"]{border-color:#6845a5;background:#1d1530}
      .zylo-ann-title{font-size:13px;font-weight:850;color:#f5efff;margin-bottom:5px}
      .zylo-ann-meta{font-size:10px;color:#a99bbd;margin-bottom:8px}
      .zylo-ann-message{white-space:pre-wrap;overflow-wrap:anywhere;color:#d8cfe6;line-height:1.55}
      #zylo-announcement-toast{position:fixed;right:18px;top:72px;z-index:2147483647;width:min(350px,calc(100vw - 28px));padding:13px 15px;border:1px solid #8b5cf6;border-radius:13px;background:#1b1429;color:#f5efff;box-shadow:0 12px 36px #000b;font:12px/1.5 Inter,Segoe UI,sans-serif;cursor:pointer}
      #zylo-announcement-toast[hidden]{display:none}
      @media(max-width:480px){#zylo-announcement-bell{right:12px;top:12px;width:40px;height:40px}#zylo-announcement-panel{right:10px;top:60px;width:calc(100vw - 20px)}#zylo-announcement-toast{right:10px;top:60px}}
    `;
    document.documentElement.append(style);
    const bell = document.createElement("button");
    bell.id = "zylo-announcement-bell"; bell.type = "button"; bell.title = "Thông báo hệ thống"; bell.setAttribute("aria-label","Thông báo hệ thống");
    bell.textContent = "♢";
    const count = document.createElement("span"); count.id = "zylo-announcement-count"; count.hidden = true; bell.append(count);
    const panel = document.createElement("section"); panel.id = "zylo-announcement-panel"; panel.hidden = true;
    const head = document.createElement("div"); head.className = "zylo-head";
    const heading = document.createElement("span"); heading.textContent = "🔔 Thông báo hệ thống";
    const close = document.createElement("button"); close.className = "zylo-close"; close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label","Đóng");
    head.append(heading,close);
    const list = document.createElement("div"); list.id = "zylo-announcement-list";
    panel.append(head,list);
    const toast = document.createElement("button"); toast.id = "zylo-announcement-toast"; toast.type = "button"; toast.hidden = true;
    document.documentElement.append(bell,panel,toast);
    const seenKey = "zylo_seen_announcements_v1";
    let announcements = [];
    let seen = new Set();
    try { const saved = await chrome.storage.local.get(seenKey); seen = new Set(saved[seenKey] || []); } catch {}
    const unseen = () => announcements.filter(item => item && item.id && !seen.has(item.id));
    const updateCount = () => { const n=unseen().length; count.textContent=n>99?"99+":String(n); count.hidden=!n; };
    const markAllSeen = async () => { announcements.forEach(item=>{if(item.id)seen.add(item.id)}); try{await chrome.storage.local.set({[seenKey]:Array.from(seen).slice(-500)})}catch{} updateCount(); };
    const openPanel = async () => { panel.hidden=false; toast.hidden=true; await markAllSeen(); };
    bell.addEventListener("click",()=>{if(panel.hidden)openPanel();else panel.hidden=true;});
    close.addEventListener("click",()=>panel.hidden=true);
    toast.addEventListener("click",openPanel);
    const formatDate = value => { const d=value?.toDate?value.toDate():new Date(value); return Number.isNaN(d.getTime())?"":d.toLocaleString("vi-VN"); };
    const render = () => {
      list.replaceChildren();
      if(!announcements.length){const empty=document.createElement("div");empty.className="zylo-ann-item";empty.textContent="Chưa có thông báo nào.";list.append(empty);return;}
      announcements.forEach(item=>{
        const card=document.createElement("article");card.className="zylo-ann-item";card.dataset.level=item.level||"info";
        const title=document.createElement("div");title.className="zylo-ann-title";title.textContent=item.title||"Thông báo";
        const metaLine=document.createElement("div");metaLine.className="zylo-ann-meta";
        metaLine.textContent=({info:"Thông tin",warning:"Cảnh báo",maintenance:"Bảo trì"}[item.level]||"Thông báo")+" • "+formatDate(item.createdAt);
        const message=document.createElement("div");message.className="zylo-ann-message";message.textContent=item.message||"";
        card.append(title,metaLine,message);list.append(card);
      });
    };
    const refresh = async () => {
      try {
        const data=await window.HDZ_API("/announcements");
        if(!data || !Array.isArray(data.items)) return;
        const previousIds=new Set(announcements.map(x=>x.id));
        announcements=data.items;
        render(); updateCount();
        const fresh=announcements.filter(x=>x.id&&!seen.has(x.id)&&!previousIds.has(x.id));
        if(fresh.length){
          const newest=fresh[0];toast.textContent="🔔 Thông báo mới: "+(newest.title||"Bạn có thông báo mới")+" — Bấm để xem";
          toast.hidden=false;
          window.clearTimeout(toast._hideTimer);toast._hideTimer=window.setTimeout(()=>{toast.hidden=true},9000);
        }
      } catch(error) { console.debug("[ZyloZalo] Không tải được thông báo:",error); }
    };
    await refresh();
    if(announcementTimer) window.clearInterval(announcementTimer);
    announcementTimer=window.setInterval(refresh,60000);
  }

  async function validateSaved() {
    const saved = await chrome.storage.local.get([TOKEN_KEY, REFRESH_KEY]);
    if (!saved[TOKEN_KEY]) return false;
    try {
      const user = await getMe(saved[TOKEN_KEY]);
      await finishAuthenticated(user);
      const successToast = document.createElement("div");
      successToast.id = "hdz-login-success-toast";
      successToast.textContent = "HD ZALO đã xác thực phiên đăng nhập.";
      successToast.style.cssText = "position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:calc(100vw - 28px);padding:13px 18px;border:1px solid #22c55e;border-radius:12px;background:#ecfdf5;color:#166534;box-shadow:0 10px 30px #0003;font:700 13px/1.5 Inter,Segoe UI,Arial,sans-serif;text-align:center";
      document.documentElement.append(successToast);
      setTimeout(() => successToast.remove(), 6500); return true;
    } catch (first) {
      if (saved[REFRESH_KEY]) {
        try {
          const r = await fetch(API + "/auth/refresh", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken:saved[REFRESH_KEY],deviceId:await getDeviceId()})});
          const d = await r.json().catch(()=>({}));
          if (r.ok && d.token) {
            await chrome.storage.local.set({[TOKEN_KEY]:d.token,[REFRESH_KEY]:d.refreshToken || saved[REFRESH_KEY]});
            const user = await getMe(d.token); await finishAuthenticated(user); return true;
          }
          throw new Error(d.error || "Tài khoản đã hết hạn hoặc bị khóa.");
        } catch (e) { await chrome.storage.local.remove([TOKEN_KEY,REFRESH_KEY]); say(e.message); return false; }
      }
      await chrome.storage.local.remove([TOKEN_KEY,REFRESH_KEY]);
      say(first.message); return false;
    }
  }
  const showLoginView = () => { $("hdz-login-view").hidden = false; $("hdz-register-view").hidden = true; say(""); };
  const showRegisterView = () => { $("hdz-login-view").hidden = true; $("hdz-register-view").hidden = false; say(""); };
  $("hdz-show-register").addEventListener("click", showRegisterView);
  $("hdz-show-login").addEventListener("click", showLoginView);
  $("hdz-register-form").addEventListener("submit", async e => {
    e.preventDefault();
    const form = $("hdz-register-form"), button = $("hdz-register-submit");
    const email = $("hdz-register-email").value.trim().toLowerCase();
    const password = $("hdz-register-password").value;
    const confirmPassword = $("hdz-register-confirm").value;
    const referralCode = $("hdz-register-referral").value.trim().toUpperCase();
    if (password !== confirmPassword) { say("Mật khẩu nhập lại không khớp."); return; }
    if (password.length < 6) { say("Mật khẩu phải có ít nhất 6 ký tự."); return; }
    button.disabled = true; say("Đang tạo tài khoản thành viên...");
    try {
      const response = await fetch(API + "/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...(referralCode ? { referralCode } : {}) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Đăng ký thất bại.");
      $("hdz-license-email").value = email;
      $("hdz-license-password").value = "";
      form.reset();
      showLoginView();
      say(data.message || "Tạo tài khoản thành công. Hãy đăng nhập.");
      $("hdz-license-password").focus();
    } catch (error) {
      say(error.message || "Không thể kết nối máy chủ.");
    } finally {
      button.disabled = false;
    }
  });
  $("hdz-member-logout").addEventListener("click", async () => {
    try {
      const saved = await chrome.storage.local.get([TOKEN_KEY]);
      if (saved[TOKEN_KEY]) await fetch(API + "/auth/logout", {method:"POST",headers:{Authorization:"Bearer "+saved[TOKEN_KEY],"X-HD-Device-ID":await getDeviceId()}});
    } catch {}
    await chrome.storage.local.remove([TOKEN_KEY, REFRESH_KEY, "hdz_license_entitled"]);
    location.reload();
  });
  $("hdz-renew-form").addEventListener("submit", async e => {
    e.preventDefault();
    const button=$("hdz-renew-submit");button.disabled=true;say("Đang xác thực Key gia hạn...");
    try {
      const result=await window.HDZ_API("/auth/renew",{method:"POST",body:{key:$("hdz-renew-key").value.trim().toUpperCase()}});
      $("hdz-renew-key").value="";
      const saved=await chrome.storage.local.get([TOKEN_KEY]);
      const user=await getMe(saved[TOKEN_KEY]);
      if (!user.subscriptionActive) throw new Error("Key đã nhận nhưng gói chưa được kích hoạt. Vui lòng tải lại và thử lại.");
      await finishAuthenticated(user);
      say(result.message || "Gia hạn thành công. Công cụ đã được mở khóa.");
    } catch(error) { say(error.message || "Không thể gia hạn tài khoản."); }
    finally { button.disabled=false; }
  });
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
      await finishAuthenticated(user);
    } catch (error) {
      const message = error.message || "Không thể kết nối máy chủ.";
      if (message.includes("Bạn cần nâng cấp gói dịch vụ")) {
        say("Đăng nhập thất bại!\n\nBạn cần nâng cấp gói dịch vụ để đăng nhập được thêm nhiều thiết bị. Vui lòng đăng xuất khỏi thiết bị cũ hoặc liên hệ Admin!");
      } else {
        say(message);
      }
    }
    finally { button.disabled = false; }
  });
  validateSaved().catch(error => say(error.message || "Không thể kiểm tra tài khoản."));
})();