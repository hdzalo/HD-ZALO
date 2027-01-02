const $ = (selector) => document.querySelector(selector);
const KEY = 'hdzalo.desktop.accounts.v1';
const MAX_ACCOUNTS = 5;

function loadAccounts() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((a) =>
      a && typeof a.id === 'string' &&
      /^[a-zA-Z0-9_-]{1,32}$/.test(a.id) &&
      typeof a.name === 'string'
    ).slice(0, MAX_ACCOUNTS);
  } catch {
    return [];
  }
}

let accounts = loadAccounts();

function persist() {
  localStorage.setItem(KEY, JSON.stringify(accounts));
  render();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function render() {
  $('#count').textContent = `${accounts.length} / ${MAX_ACCOUNTS}`;
  $('#accounts').innerHTML = accounts.length
    ? accounts.map((account, index) => `
      <article class="account">
        <div class="avatar">${String(index + 1).padStart(2, '0')}</div>
        <div class="account-info">
          <b>${escapeHtml(account.name)}</b>
          <small>Phiên đăng nhập riêng · ${escapeHtml(account.id)}</small>
        </div>
        <button class="open" data-switch="${escapeHtml(account.id)}">Switch</button>
      </article>`).join('')
    : '<div class="empty">Chưa có tài khoản nào. Chọn “Thêm tài khoản” để tạo phiên Zalo đầu tiên.</div>';
}

$('#add').addEventListener('click', () => {
  if (accounts.length >= MAX_ACCOUNTS) {
    alert('Đã đạt giới hạn 5 tài khoản.');
    return;
  }
  $('#accountName').value = '';
  $('#addDialog').showModal();
});

$('#addForm').addEventListener('submit', (event) => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  const name = $('#accountName').value.trim();
  if (!name || accounts.length >= MAX_ACCOUNTS) return;
  const id = `account-${crypto.randomUUID().slice(0, 8)}`;
  accounts.push({ id, name, createdAt: Date.now() });
  persist();
  $('#addDialog').close();
});

$('#accounts').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-switch]');
  if (!button) return;
  button.disabled = true;
  button.textContent = 'Đang chuyển…';
  try {
    await window.hdzDesktop.switchAccount(button.dataset.switch);
  } catch (error) {
    alert(`Không chuyển được tài khoản: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = 'Switch';
  }
});

window.hdzDesktop.getVersion()
  .then((version) => { $('#version').textContent = `HD-ZALO v${version}`; })
  .catch(() => { $('#version').textContent = 'HD-ZALO Desktop'; });

render();
