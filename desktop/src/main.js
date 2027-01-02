const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('node:path');

const MAX_ACCOUNTS = 5;
const accountWindows = new Map();
let mainWindow;

function isValidAccountId(accountId) {
  return typeof accountId === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(accountId);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1120, minHeight: 720,
    backgroundColor: '#f4f8ff',
    title: 'HD-ZALO Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

async function switchAccount(accountId) {
  if (!isValidAccountId(accountId)) throw new Error('Mã tài khoản không hợp lệ.');
  if (accountWindows.size >= MAX_ACCOUNTS && !accountWindows.has(accountId)) {
    throw new Error('Đã đạt giới hạn 5 cửa sổ tài khoản đang mở.');
  }

  const partition = `persist:hdzalo-${accountId}`;
  session.fromPartition(partition);
  let win = accountWindows.get(accountId);

  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return { accountId, partition, reused: true };
  }

  win = new BrowserWindow({
    width: 1180, height: 820, show: false,
    title: `HD-ZALO · ${accountId}`,
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  accountWindows.set(accountId, win);
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  win.on('closed', () => {
    if (accountWindows.get(accountId) === win) accountWindows.delete(accountId);
  });

  try {
    await win.loadURL('https://chat.zalo.me/');
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw new Error(`Không thể tải Zalo: ${error.message}`);
  }
  return { accountId, partition, reused: false };
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('account:switch', (_event, accountId) => switchAccount(accountId));
ipcMain.handle('account:open', (_event, accountId) => switchAccount(accountId));
ipcMain.handle('app:version', () => app.getVersion());
