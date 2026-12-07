const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');

// A text reader does not need GPU compositing. Avoid stale/blank surfaces
// on Windows display-mode changes, especially with mixed display scaling.
app.disableHardwareAcceleration();

let mainWindow;
const zoomSteps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
let pageZoom = 1;

function notifyZoomChanged() {
  mainWindow?.webContents.send('window:zoom-changed', Math.round(pageZoom * 100));
}

function libraryPaths() {
  const root = path.join(app.getPath('userData'), 'library');
  return { root, index: path.join(root, 'books.json') };
}

async function readLibraryIndex() {
  const paths = libraryPaths();
  await fs.mkdir(paths.root, { recursive: true });
  try {
    const books = JSON.parse(await fs.readFile(paths.index, 'utf8'));
    return Array.isArray(books) ? books : [];
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return [];
    throw error;
  }
}

async function writeLibraryIndex(books) {
  const paths = libraryPaths();
  await fs.mkdir(paths.root, { recursive: true });
  await fs.writeFile(paths.index, JSON.stringify(books, null, 2), 'utf8');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: '#eee9dd',
    title: '拾页阅读器',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.webContents.setZoomFactor(1);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  const refreshWindowMode = fullscreen => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // Synchronize the reading zoom UI after Windows finishes
    // changing modes; do not reload the document or lose the reading state.
    notifyZoomChanged();
    mainWindow.webContents.send('window:fullscreen-changed', fullscreen);
  };
  mainWindow.on('enter-full-screen', () => refreshWindowMode(true));
  mainWindow.on('leave-full-screen', () => refreshWindowMode(false));
}

function decodeTxt(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: buffer.subarray(3).toString('utf8'), encoding: 'UTF-8' };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: buffer.subarray(2).toString('utf16le'), encoding: 'UTF-16 LE' };
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return { text: decoder.decode(buffer), encoding: 'UTF-8' };
  } catch (_) {
    const decoder = new TextDecoder('gb18030');
    return { text: decoder.decode(buffer), encoding: 'GB18030' };
  }
}

async function readTxtFile(filePath) {
  if (!filePath || path.extname(filePath).toLowerCase() !== '.txt') {
    throw new Error('请选择 TXT 格式的小说文件');
  }
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error('选择的路径不是文件');
  if (stat.size > 200 * 1024 * 1024) throw new Error('文件超过 200 MB，暂不支持读取');

  const buffer = await fs.readFile(filePath);
  const decoded = decodeTxt(buffer);
  return { buffer, size: stat.size, encoding: decoded.encoding, text: decoded.text.replace(/\u0000/g, '') };
}

async function readTxt(filePath, metadata = {}) {
  const { buffer, ...content } = await readTxtFile(filePath);
  return {
    ...metadata,
    path: filePath,
    name: metadata.name || path.basename(filePath, path.extname(filePath)),
    ...content
  };
}

async function importTxt(filePath) {
  return storeBook(await readTxtFile(filePath), filePath);
}

async function storeBook({ buffer, size, encoding, text }, filePath, sourceUrl) {
  if (!text.trim()) throw new Error('这个 TXT 文件没有可阅读的文字');
  const id = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 20);
  const name = path.basename(filePath, path.extname(filePath));
  const storedPath = path.join(libraryPaths().root, `${id}.txt`);
  await fs.mkdir(libraryPaths().root, { recursive: true });
  try { await fs.access(storedPath); } catch { await fs.writeFile(storedPath, buffer); }

  const books = await readLibraryIndex();
  const now = Date.now();
  let book = books.find(item => item.id === id);
  if (book) {
    book.name = name;
    book.sourcePath = filePath;
    book.size = size;
    book.encoding = encoding;
    book.lastOpenedAt = now;
  } else {
    book = { id, name, storedPath, sourcePath: filePath, size, encoding, addedAt: now, lastOpenedAt: now, chapterCount: 0 };
    books.unshift(book);
  }
  if (sourceUrl) book.sourceUrl = sourceUrl;
  await writeLibraryIndex(books);
  return { ...book, path: storedPath, text };
}

async function listLibrary() {
  const books = await readLibraryIndex();
  // Startup only needs metadata. Validate the TXT lazily when it is opened;
  // listing the shelf must not scan every file or delete unavailable entries.
  return books.map(({ storedPath, sourcePath, ...safeBook }) => safeBook);
}

async function readLibraryBook(id) {
  const books = await readLibraryIndex();
  const book = books.find(item => item.id === id);
  if (!book) throw new Error('书架中没有找到这本书');
  book.lastOpenedAt = Date.now();
  await writeLibraryIndex(books);
  return readTxt(book.storedPath, { id: book.id, name: book.name, sourceUrl: book.sourceUrl, addedAt: book.addedAt, lastOpenedAt: book.lastOpenedAt, chapterCount: book.chapterCount || 0 });
}

ipcMain.handle('file:open-dialog', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择 TXT 小说',
    properties: ['openFile'],
    filters: [{ name: 'TXT 小说', extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return importTxt(result.filePaths[0]);
});

ipcMain.handle('file:import-path', async (_event, filePath) => importTxt(filePath));
ipcMain.handle('library:list', () => listLibrary());
ipcMain.handle('library:read', (_event, id) => readLibraryBook(id));
require('./online').registerOnline(ipcMain, storeBook);
ipcMain.handle('library:update-meta', async (_event, id, updates) => {
  const books = await readLibraryIndex();
  const book = books.find(item => item.id === id);
  if (!book) return false;
  if (Number.isInteger(updates?.chapterCount) && updates.chapterCount >= 0) book.chapterCount = updates.chapterCount;
  if (typeof updates?.name === 'string' && updates.name.trim()) book.name = updates.name.trim().slice(0, 160);
  await writeLibraryIndex(books);
  return true;
});

ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (!mainWindow) return;
  mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
});
ipcMain.on('window:close', () => mainWindow?.close());
ipcMain.on('window:exit-fullscreen', () => mainWindow?.setFullScreen(false));
ipcMain.on('window:toggle-fullscreen', () => {
  if (!mainWindow) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
});
ipcMain.handle('window:is-fullscreen', () => mainWindow?.isFullScreen() || false);
ipcMain.handle('window:get-zoom', () => Math.round(pageZoom * 100));
function setPageZoom(value) {
  const requested = Number(value);
  pageZoom = zoomSteps.reduce((best, candidate) => Math.abs(candidate - requested) < Math.abs(best - requested) ? candidate : best, zoomSteps[0]);
  notifyZoomChanged();
  return Math.round(pageZoom * 100);
}
ipcMain.handle('window:set-zoom', (_event, value) => setPageZoom(value));
ipcMain.handle('window:adjust-zoom', (_event, direction) => {
  const currentIndex = zoomSteps.indexOf(pageZoom);
  const nextIndex = Math.max(0, Math.min(zoomSteps.length - 1, currentIndex + (Number(direction) > 0 ? 1 : -1)));
  return setPageZoom(zoomSteps[nextIndex]);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId('com.shiyue.reader');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
