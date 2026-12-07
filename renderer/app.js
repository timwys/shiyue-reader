const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  book: null,
  chapters: [],
  currentChapter: 0,
  currentTheme: 'paper',
  fontSize: 20,
  lineHeight: 1.9,
  font: 'serif',
  saveTimer: null,
  dragDepth: 0,
  library: [],
  screen: 'home',
  isFullscreen: false,
  draggingScroll: false,
  zoomBusy: false,
  tabs: [], openRequest: 0, restoring: false
};

const els = {
  layout: $('#readerLayout'), sidebar: $('#sidebar'), chapterList: $('#chapterList'),
  bookTitle: $('#bookTitle'), bookInfo: $('#bookInfo'), chapterCount: $('#chapterCount'),
  homeView: $('#homeView'), readingView: $('#readingView'), articlePaper: $('#articlePaper'),
  chapterTitle: $('#chapterTitle'), chapterContent: $('#chapterContent'), currentChapterTop: $('#currentChapterTop'),
  statusText: $('#statusText'), progressFill: $('#progressFill'), progressText: $('#progressText'),
  prev: $('#prevChapterBtn'), next: $('#nextChapterBtn'), settingsOverlay: $('#settingsOverlay'),
  fontSelect: $('#fontSelect'), fontSizeRange: $('#fontSizeRange'), fontSizeValue: $('#fontSizeValue'),
  lineHeightRange: $('#lineHeightRange'), lineHeightValue: $('#lineHeightValue'),
  dropOverlay: $('#dropOverlay'), toast: $('#toast'), bookGrid: $('#bookGrid'),
  emptyShelf: $('#emptyShelf'), libraryCount: $('#libraryCount'), continueCard: $('#continueCard'),
  continueTitle: $('#continueTitle'), continueMeta: $('#continueMeta'),
  scrollNavigator: $('#scrollNavigator'), scrollTrack: $('#scrollTrack'), scrollThumb: $('#scrollThumb'),
  scrollPercent: $('#scrollPercent'), scrollTopBtn: $('#scrollTopBtn'), scrollBottomBtn: $('#scrollBottomBtn')
};

function parseChapters(rawText) {
  const text = rawText.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  const lines = text.split('\n');
  const heading = /^(?:正文\s*)?(?:第\s*[0-9零〇○一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟]+\s*[章节卷回部篇集]|Chapter\s+[0-9IVXLCDM]+|序章|楔子|引子|前言|序言|后记|尾声|终章|大结局|番外(?:\s*[0-9零一二三四五六七八九十]+)?)(?:[\s:：、.．-]+.{0,50}|\s*)$/i;
  const found = [];
  let offset = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0 && trimmed.length <= 72 && heading.test(trimmed)) {
      found.push({ title: trimmed.replace(/^正文\s*/, ''), start: offset, headingLength: line.length });
    }
    offset += line.length + 1;
  }

  if (found.length >= 1) {
    const chapters = [];
    const preface = text.slice(0, found[0].start).trim();
    if (preface.length > 80) chapters.push({ title: '卷首', content: preface });
    found.forEach((item, index) => {
      const bodyStart = item.start + item.headingLength;
      const bodyEnd = found[index + 1]?.start ?? text.length;
      chapters.push({ title: item.title, content: text.slice(bodyStart, bodyEnd).trim() });
    });
    return chapters;
  }

  const chunkSize = 18000;
  if (text.length <= chunkSize) return [{ title: '全文', content: text }];
  const chunks = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(cursor + chunkSize, text.length);
    if (end < text.length) {
      const nextBreak = text.indexOf('\n', end);
      if (nextBreak !== -1 && nextBreak - end < 800) end = nextBreak;
    }
    chunks.push({ title: `第 ${chunks.length + 1} 部分`, content: text.slice(cursor, end).trim() });
    cursor = end + 1;
  }
  return chunks;
}

function progressKey(bookIdentity) {
  let hash = 0;
  for (let i = 0; i < bookIdentity.length; i++) hash = ((hash << 5) - hash + bookIdentity.charCodeAt(i)) | 0;
  return `shiyue:progress:${hash}`;
}

function loadProgress(filePath) {
  try { return JSON.parse(localStorage.getItem(progressKey(filePath))) || {}; } catch { return {}; }
}

function saveProgress() {
  if (!state.book || state.screen !== 'reader' || state.restoring) return;
  const maxScroll = Math.max(1, els.readingView.scrollHeight - els.readingView.clientHeight);
  localStorage.setItem(progressKey(state.book.id || state.book.path), JSON.stringify({
    chapter: state.currentChapter,
    scrollRatio: els.readingView.scrollTop / maxScroll,
    updatedAt: Date.now()
  }));
  localStorage.setItem('shiyue:lastBookId', state.book.id || '');
}

function persistTabs() {
  localStorage.setItem('shiyue:tabs', JSON.stringify({ ids: state.tabs.map(tab => tab.id), active: state.screen === 'reader' ? state.book?.id : null }));
}

function renderTabs() {
  $('#addBookmarkBtn').disabled = state.screen !== 'reader';
  const strip = $('#tabStrip');
  strip.replaceChildren();
  const add = (id, title, active) => {
    const item = document.createElement('div');
    item.className = `reader-tab${active ? ' selected' : ''}${id ? '' : ' shelf-tab'}`;
    const button = document.createElement('button');
    button.className = 'tab-select';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(active));
    button.title = title;
    button.textContent = title;
    button.addEventListener('click', () => id ? loadBookById(id, true) : showHome());
    item.append(button);
    if (id) {
      const close = document.createElement('button');
      close.className = 'tab-close';
      close.textContent = '×';
      close.setAttribute('aria-label', `关闭《${title}》标签`);
      close.title = '关闭标签（Ctrl+W），保留书籍';
      close.addEventListener('click', () => closeTab(id));
      item.append(close);
      item.addEventListener('auxclick', event => { if (event.button === 1) { event.preventDefault(); closeTab(id); } });
    }
    strip.append(item);
  };
  add(null, '书架', state.screen === 'home');
  state.tabs.forEach(tab => add(tab.id, tab.name, state.screen === 'reader' && state.book?.id === tab.id));
  strip.querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function closeTab(id) {
  const index = state.tabs.findIndex(tab => tab.id === id);
  if (index < 0) return;
  const active = state.screen === 'reader' && state.book?.id === id;
  if (active) saveProgress();
  state.tabs.splice(index, 1);
  if (active) {
    const next = state.tabs[Math.min(index, state.tabs.length - 1)];
    showHome();
    if (next) await loadBookById(next.id, true);
  }
  renderTabs();
  persistTabs();
}

function cycleTab(direction) {
  const ids = [null, ...state.tabs.map(tab => tab.id)];
  const active = state.screen === 'reader' ? state.book?.id : null;
  const next = ids[(ids.indexOf(active) + direction + ids.length) % ids.length];
  next ? loadBookById(next, true) : showHome();
}

const coverPalettes = [
  ['#6f806a', '#3f5144'],
  ['#b45b45', '#7e3e34'],
  ['#58737a', '#344f56'],
  ['#8a775d', '#5f513e'],
  ['#77718c', '#504b67'],
  ['#94715f', '#684b3e']
];

function coverPalette(id = '') {
  let seed = 0;
  for (const char of id) seed = (seed + char.charCodeAt(0)) % coverPalettes.length;
  return coverPalettes[seed];
}

function formatBookTime(timestamp) {
  if (!timestamp) return '尚未阅读';
  const diff = Date.now() - timestamp;
  if (diff < 60 * 60 * 1000) return '刚刚读过';
  if (diff < 24 * 60 * 60 * 1000) return `${Math.max(1, Math.floor(diff / 3600000))} 小时前读过`;
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前读过`;
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

function renderLibrary() {
  const sorted = [...state.library].sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
  els.bookGrid.replaceChildren();
  els.libraryCount.textContent = String(sorted.length);
  els.emptyShelf.hidden = sorted.length > 0;
  els.bookGrid.hidden = sorted.length === 0;

  const fragment = document.createDocumentFragment();
  const query = $('#shelfSearch').value.trim().toLocaleLowerCase();
  const visible = sorted.filter(book => book.name.toLocaleLowerCase().includes(query));
  $('#noSearchResults').hidden = !sorted.length || !!visible.length;
  visible.forEach((book, index) => {
    const [top, bottom] = coverPalette(book.id);
    const button = document.createElement('button');
    button.className = 'book-card';
    button.style.animationDelay = `${Math.min(index, 8) * 45}ms`;
    button.setAttribute('aria-label', `打开《${book.name}》`);
    const cover = document.createElement('span');
    cover.className = 'book-cover';
    cover.style.background = `linear-gradient(145deg, ${top}, ${bottom})`;
    const type = document.createElement('small');
    type.textContent = '拾页藏书';
    const title = document.createElement('strong');
    title.textContent = book.name;
    const chapters = document.createElement('i');
    chapters.textContent = book.chapterCount ? `${book.chapterCount} 章 · TXT` : '本地小说 · TXT';
    cover.append(type, title, chapters);
    const meta = document.createElement('span');
    meta.className = 'book-card-meta';
    const metaTitle = document.createElement('strong');
    metaTitle.textContent = book.name;
    const metaTime = document.createElement('span');
    metaTime.textContent = formatBookTime(book.lastOpenedAt);
    meta.append(metaTitle, metaTime);
    button.append(cover, meta);
    button.addEventListener('click', () => loadBookById(book.id));
    fragment.appendChild(button);
  });
  els.bookGrid.appendChild(fragment);

  const lastId = localStorage.getItem('shiyue:lastBookId');
  const recent = sorted.find(book => book.id === lastId) || sorted[0];
  els.continueCard.hidden = !recent;
  if (recent) {
    const progress = loadProgress(recent.id);
    els.continueCard.dataset.bookId = recent.id;
    els.continueTitle.textContent = recent.name;
    els.continueMeta.textContent = recent.chapterCount
      ? `上次读到第 ${Math.min((progress.chapter || 0) + 1, recent.chapterCount)} / ${recent.chapterCount} 章`
      : formatBookTime(recent.lastOpenedAt);
    const [top, bottom] = coverPalette(recent.id);
    $('#continueCover').style.background = `linear-gradient(145deg, ${top}, ${bottom})`;
  }
}

async function refreshLibrary() {
  state.library = await window.readerAPI.listBooks();
  renderLibrary();
}

function showHome() {
  if (state.screen === 'reader') saveProgress();
  state.openRequest += 1;
  state.restoring = false;
  clearTimeout(state.saveTimer);
  state.screen = 'home';
  els.homeView.hidden = false;
  els.readingView.hidden = true;
  els.scrollNavigator.hidden = true;
  els.layout.classList.add('home-mode');
  els.currentChapterTop.textContent = '我的书架';
  els.statusText.textContent = `${state.library.length} 本小说保存在本地`;
  els.progressFill.style.width = '0%';
  els.progressText.textContent = '书架';
  renderLibrary();
  renderTabs();
  persistTabs();
}

async function loadBookById(id, isRestore = false) {
  const request = ++state.openRequest;
  if (state.screen === 'reader' && state.book?.id === id) return;
  try {
    const data = await window.readerAPI.readBook(id);
    if (request === state.openRequest) await openBook(data, isRestore);
  } catch (error) { if (request === state.openRequest) toast(error.message || '打开书籍失败', true); }
}

function renderChapterList() {
  els.chapterList.replaceChildren();
  const fragment = document.createDocumentFragment();
  state.chapters.forEach((chapter, index) => {
    const button = document.createElement('button');
    button.className = `chapter-item${index === state.currentChapter ? ' active' : ''}`;
    button.dataset.index = String(index);
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(index + 1).padStart(2, '0');
    const label = document.createElement('span');
    label.className = 'text';
    label.textContent = chapter.title;
    button.append(num, label);
    button.addEventListener('click', () => showChapter(index));
    fragment.appendChild(button);
  });
  els.chapterList.appendChild(fragment);
}

function renderParagraphs(content) {
  els.chapterContent.replaceChildren();
  const fragment = document.createDocumentFragment();
  const paragraphs = content.split(/\n+/).map(line => line.trim()).filter(Boolean);
  if (!paragraphs.length) paragraphs.push('（本章暂无正文）');
  for (const text of paragraphs) {
    const p = document.createElement('p');
    p.textContent = text;
    fragment.appendChild(p);
  }
  els.chapterContent.appendChild(fragment);
}

function showChapter(index, restoreRatio = 0) {
  if (!state.chapters.length) return;
  state.restoring = true;
  clearTimeout(state.saveTimer);
  state.currentChapter = Math.max(0, Math.min(index, state.chapters.length - 1));
  const chapter = state.chapters[state.currentChapter];
  els.chapterTitle.textContent = chapter.title;
  els.currentChapterTop.textContent = chapter.title;
  renderParagraphs(chapter.content);
  els.prev.disabled = state.currentChapter === 0;
  els.next.disabled = state.currentChapter === state.chapters.length - 1;
  els.chapterList.querySelector('.active')?.classList.remove('active');
  els.chapterList.children[state.currentChapter]?.classList.add('active');
  // Commit the restored position before another tab can be activated, even in a background window.
  setChapterScrollRatio(restoreRatio);
  state.restoring = false;
  saveProgress();
  els.chapterList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}

function updateProgress() {
  if (!state.book || state.screen !== 'reader') return;
  const maxScroll = Math.max(1, els.readingView.scrollHeight - els.readingView.clientHeight);
  const within = Math.min(1, els.readingView.scrollTop / maxScroll);
  const percent = ((state.currentChapter + within) / state.chapters.length) * 100;
  const display = `${Math.min(100, Math.max(0, percent)).toFixed(1)}%`;
  els.progressFill.style.width = display;
  els.progressText.textContent = display;
  els.statusText.textContent = `第 ${state.currentChapter + 1} / ${state.chapters.length} 章`;
  updateScrollNavigator();
}

function chapterScrollMetrics() {
  const maxScroll = Math.max(0, els.readingView.scrollHeight - els.readingView.clientHeight);
  return { maxScroll, ratio: maxScroll ? Math.min(1, Math.max(0, els.readingView.scrollTop / maxScroll)) : 0 };
}

function updateScrollNavigator() {
  if (!state.book || els.scrollNavigator.hidden) return;
  const { ratio } = chapterScrollMetrics();
  const trackHeight = Math.max(1, els.scrollTrack.clientHeight);
  const innerHeight = Math.max(0, trackHeight - 8);
  const contentRatio = els.readingView.scrollHeight ? els.readingView.clientHeight / els.readingView.scrollHeight : 1;
  const thumbHeight = Math.min(innerHeight, Math.max(58, innerHeight * contentRatio));
  const travel = Math.max(0, innerHeight - thumbHeight);
  els.scrollThumb.style.height = `${thumbHeight}px`;
  els.scrollThumb.style.top = `${4 + travel * ratio}px`;
  const percent = Math.round(ratio * 100);
  els.scrollPercent.textContent = `${percent}%`;
  els.scrollTrack.setAttribute('aria-valuenow', String(percent));
}

function setChapterScrollRatio(ratio, smooth = false) {
  const { maxScroll } = chapterScrollMetrics();
  const target = Math.max(0, Math.min(1, ratio)) * maxScroll;
  if (smooth) els.readingView.scrollTo({ top: target, behavior: 'smooth' });
  else {
    // CSS uses smooth scrolling for keyboard reading; a dragged progress thumb must track the pointer immediately.
    els.readingView.style.scrollBehavior = 'auto';
    els.readingView.scrollTop = target;
    requestAnimationFrame(() => { els.readingView.style.scrollBehavior = ''; });
  }
  updateProgress();
}

function scrollFromPointer(event) {
  const rect = els.scrollTrack.getBoundingClientRect();
  const innerHeight = Math.max(0, rect.height - 8);
  const thumbHeight = Math.min(innerHeight, Math.max(58, Number.parseFloat(els.scrollThumb.style.height) || 58));
  const travel = Math.max(0, innerHeight - thumbHeight);
  const offset = Math.max(0, Math.min(travel, event.clientY - rect.top - 4 - thumbHeight / 2));
  setChapterScrollRatio(travel ? offset / travel : 0);
}

async function openBook(bookData, isRestore = false) {
  if (!bookData) return;
  if (!bookData.text?.trim()) throw new Error('这个 TXT 文件没有可阅读的文字');
  const chapters = parseChapters(bookData.text);
  saveProgress();
  clearTimeout(state.saveTimer);
  state.openRequest += 1;
  if (bookData.id && !state.tabs.some(tab => tab.id === bookData.id)) state.tabs.push({ id: bookData.id, name: bookData.name });
  state.book = { id: bookData.id, path: bookData.path, name: bookData.name, size: bookData.size, encoding: bookData.encoding };
  state.chapters = chapters;
  renderChapterList();
  state.screen = 'reader';
  els.bookTitle.textContent = bookData.name;
  els.bookTitle.title = bookData.name;
  els.bookInfo.textContent = `${chapters.length} 章 · ${bookData.encoding} · ${(bookData.size / 1024 / 1024).toFixed(1)} MB`;
  els.bookInfo.title = bookData.sourceUrl ? `来源：${bookData.sourceUrl}` : '';
  els.chapterCount.textContent = `${chapters.length} 章`;
  els.homeView.hidden = true;
  els.readingView.hidden = false;
  els.scrollNavigator.hidden = false;
  els.layout.classList.remove('is-empty', 'home-mode');
  const progress = loadProgress(bookData.id || bookData.path);
  const chapter = Number.isInteger(progress.chapter) ? progress.chapter : 0;
  showChapter(chapter, progress.scrollRatio || 0);
  renderTabs();
  persistTabs();
  if (bookData.id) {
    if (bookData.chapterCount !== chapters.length) {
      await window.readerAPI.updateBookMeta(bookData.id, { chapterCount: chapters.length });
    }
    await refreshLibrary();
  }
  if (!isRestore) toast(`已打开《${bookData.name}》，识别到 ${chapters.length} 章`);
}

async function chooseFile() {
  try {
    const imported = await window.readerAPI.openFile();
    if (!imported) return;
    await openBook(imported);
  }
  catch (error) { toast(error.message || '打开文件失败', true); }
}

function toast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.className = `toast show${isError ? ' error' : ''}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { els.toast.className = 'toast'; }, 2800);
}

function applySettings(overrides = {}) {
  const settings = { ...state, ...overrides };
  state.currentTheme = settings.currentTheme || 'paper';
  state.fontSize = Number(settings.fontSize) || 20;
  state.lineHeight = Number(settings.lineHeight) || 1.9;
  state.font = settings.font || 'serif';
  document.body.dataset.theme = state.currentTheme;
  document.documentElement.style.setProperty('--article-size', `${state.fontSize}px`);
  document.documentElement.style.setProperty('--article-leading', state.lineHeight);
  const fontMap = {
    serif: '"Songti SC", "STSong", "SimSun", serif',
    kai: '"STKaiti", "KaiTi", serif',
    sans: '"Microsoft YaHei UI", "PingFang SC", sans-serif'
  };
  document.documentElement.style.setProperty('--article-font', fontMap[state.font]);
  els.fontSelect.value = state.font;
  els.fontSizeRange.value = state.fontSize;
  els.fontSizeValue.textContent = `${state.fontSize} px`;
  els.lineHeightRange.value = state.lineHeight;
  els.lineHeightValue.textContent = state.lineHeight.toFixed(1);
  $$('[data-set-theme]').forEach(btn => btn.classList.toggle('active', btn.dataset.setTheme === state.currentTheme));
  localStorage.setItem('shiyue:settings', JSON.stringify({ currentTheme: state.currentTheme, fontSize: state.fontSize, lineHeight: state.lineHeight, font: state.font }));
}

async function adjustPageZoom(direction) {
  if (state.zoomBusy) return;
  state.zoomBusy = true;
  try {
    const percent = await window.readerAPI.adjustZoom(direction);
    toast(`页面缩放 ${percent}%`);
  } catch (_) {
    toast('页面缩放调整失败', true);
  } finally {
    state.zoomBusy = false;
  }
}

function setToolbarZoom(percent) {
  // Keep the window at native scale. Scale the reading paper as one unit,
  // without reciprocal zoom on the window chrome or its grid ancestors.
  const ratio = chapterScrollMetrics().ratio;
  const pageFactor = Math.max(0.5, Number(percent) / 100 || 1);
  document.documentElement.style.setProperty('--chrome-zoom', '1');
  document.documentElement.style.setProperty('--reading-zoom', String(pageFactor));
  $('#zoomResetBtn').textContent = `${percent}%`;
  if (state.book) setChapterScrollRatio(ratio);
}

function loadSettings() {
  try { applySettings(JSON.parse(localStorage.getItem('shiyue:settings')) || state); }
  catch { applySettings(state); }
}

function setFullscreenUi(value) {
  state.isFullscreen = Boolean(value);
  document.body.classList.toggle('is-fullscreen', state.isFullscreen);
  $('#fullscreenText').textContent = state.isFullscreen ? '退出全屏' : '全屏';
  $('#fullscreenGlyph').textContent = state.isFullscreen ? '×' : '⌗';
  if (state.isFullscreen) els.layout.classList.add('sidebar-closed');
  requestAnimationFrame(updateScrollNavigator);
}

function updateReadingClock() {
  const now = new Date();
  const clock = $('#readingClock');
  clock.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  clock.dateTime = now.toISOString();
  clock.title = now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  clock.setAttribute('aria-label', `当前时间 ${clock.textContent}`);
}

function toggleFullscreen() {
  window.readerAPI.toggleFullscreen();
}

function bindEvents() {
  $('#newTabBtn').addEventListener('click', showHome);
  $('#shelfSearch').addEventListener('input', renderLibrary);
  $('#zoomResetBtn').addEventListener('click', () => window.readerAPI.setZoom(1));
  $('#tabStrip').addEventListener('wheel', event => {
    if (!event.ctrlKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault(); $('#tabStrip').scrollLeft += event.deltaY;
    }
  }, { passive: false });
  window.addEventListener('beforeunload', () => { saveProgress(); persistTabs(); });
  $('#minimizeBtn').addEventListener('click', () => window.readerAPI.minimize());
  $('#maximizeBtn').addEventListener('click', () => window.readerAPI.maximize());
  $('#closeBtn').addEventListener('click', () => window.readerAPI.close());
  $('#importBtn').addEventListener('click', chooseFile);
  $('#welcomeImportBtn').addEventListener('click', chooseFile);
  $('#emptyImportBtn').addEventListener('click', chooseFile);
  $('#homeBtn').addEventListener('click', showHome);
  $('#brandHomeBtn').addEventListener('click', showHome);
  els.continueCard.addEventListener('click', () => {
    if (els.continueCard.dataset.bookId) loadBookById(els.continueCard.dataset.bookId);
  });
  $('#collapseBtn').addEventListener('click', () => els.layout.classList.add('sidebar-closed'));
  $('#openSidebarBtn').addEventListener('click', () => els.layout.classList.remove('sidebar-closed'));
  els.prev.addEventListener('click', () => showChapter(state.currentChapter - 1));
  els.next.addEventListener('click', () => showChapter(state.currentChapter + 1));
  $('#settingsBtn').addEventListener('click', () => { els.settingsOverlay.hidden = false; });
  $('#fullscreenBtn').addEventListener('click', toggleFullscreen);
  $('#closeSettingsBtn').addEventListener('click', () => { els.settingsOverlay.hidden = true; });
  els.settingsOverlay.addEventListener('click', e => { if (e.target === els.settingsOverlay) els.settingsOverlay.hidden = true; });
  $('#themeQuickBtn').addEventListener('click', () => applySettings({ currentTheme: state.currentTheme === 'eye' ? 'paper' : 'eye' }));
  $$('[data-set-theme]').forEach(btn => btn.addEventListener('click', () => applySettings({ currentTheme: btn.dataset.setTheme })));
  els.fontSelect.addEventListener('change', () => applySettings({ font: els.fontSelect.value }));
  els.fontSizeRange.addEventListener('input', () => applySettings({ fontSize: Number(els.fontSizeRange.value) }));
  els.lineHeightRange.addEventListener('input', () => applySettings({ lineHeight: Number(els.lineHeightRange.value) }));
  $('#resetSettingsBtn').addEventListener('click', () => applySettings({ currentTheme: 'paper', fontSize: 20, lineHeight: 1.9, font: 'serif' }));
  els.readingView.addEventListener('scroll', () => {
    updateProgress();
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveProgress, 180);
  }, { passive: true });

  document.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    // Scale the reading paper, preserving the fixed toolbar size.
    event.preventDefault();
    if (event.deltaY !== 0) adjustPageZoom(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  els.scrollTopBtn.addEventListener('click', () => setChapterScrollRatio(0, true));
  els.scrollBottomBtn.addEventListener('click', () => setChapterScrollRatio(1, true));
  els.scrollTrack.addEventListener('pointerdown', event => {
    if (!state.book) return;
    event.preventDefault();
    state.draggingScroll = true;
    els.scrollTrack.classList.add('is-dragging');
    els.scrollTrack.setPointerCapture?.(event.pointerId);
    scrollFromPointer(event);
  });
  els.scrollTrack.addEventListener('pointermove', event => {
    if (state.draggingScroll) scrollFromPointer(event);
  });
  const finishScrollDrag = () => {
    state.draggingScroll = false;
    els.scrollTrack.classList.remove('is-dragging');
  };
  els.scrollTrack.addEventListener('pointerup', finishScrollDrag);
  els.scrollTrack.addEventListener('pointercancel', finishScrollDrag);
  els.scrollTrack.addEventListener('lostpointercapture', finishScrollDrag);
  els.scrollTrack.addEventListener('keydown', event => {
    const { ratio } = chapterScrollMetrics();
    const increment = event.key === 'PageUp' || event.key === 'PageDown' ? 0.18 : 0.05;
    let next = ratio;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    else if (event.key === 'ArrowUp' || event.key === 'PageUp') next -= increment;
    else if (event.key === 'ArrowDown' || event.key === 'PageDown') next += increment;
    else return;
    event.preventDefault();
    setChapterScrollRatio(next, true);
  });

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    if (event.ctrlKey && event.key.toLowerCase() === 't') { event.preventDefault(); showHome(); return; }
    if (event.ctrlKey && event.key.toLowerCase() === 'w') { event.preventDefault(); if (state.screen === 'reader') closeTab(state.book.id); return; }
    if (event.ctrlKey && event.key === 'Tab') { event.preventDefault(); cycleTab(event.shiftKey ? -1 : 1); return; }
    if (event.ctrlKey && event.key.toLowerCase() === 'o') { event.preventDefault(); chooseFile(); }
    if (event.ctrlKey && event.key === '0') {
      event.preventDefault();
      window.readerAPI.setZoom(1).then(percent => toast(`页面缩放 ${percent}%`));
    }
    if (event.key === 'F11') { event.preventDefault(); toggleFullscreen(); }
    if (event.key === 'Escape') {
      window.readerAPI.exitFullscreen();
      els.settingsOverlay.hidden = true;
    }
    const editable = ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName) || event.target.isContentEditable;
    if (state.screen === 'reader' && els.settingsOverlay.hidden && !editable && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const next = state.currentChapter + (event.key === 'ArrowRight' ? 1 : -1);
        if (next >= 0 && next < state.chapters.length) showChapter(next);
        return;
      }
      if (event.altKey) return;
      const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const page = Math.max(160, els.readingView.clientHeight * (arrow ? 0.65 : 0.82));
      if (event.key === ' ' || event.key === 'PageDown' || event.key === 'ArrowDown') {
        event.preventDefault();
        els.readingView.scrollBy({ top: page, behavior: 'smooth' });
      } else if (event.key === 'PageUp' || event.key === 'ArrowUp') {
        event.preventDefault();
        els.readingView.scrollBy({ top: -page, behavior: 'smooth' });
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        setChapterScrollRatio(event.key === 'Home' ? 0 : 1, true);
      }
    }
  });

  window.addEventListener('dragenter', event => {
    event.preventDefault(); state.dragDepth += 1; els.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('dragleave', event => {
    event.preventDefault(); state.dragDepth -= 1;
    if (state.dragDepth <= 0) { state.dragDepth = 0; els.dropOverlay.hidden = true; }
  });
  window.addEventListener('drop', async event => {
    event.preventDefault(); state.dragDepth = 0; els.dropOverlay.hidden = true;
    const file = event.dataTransfer.files[0];
    if (!file) return;
    try {
      const filePath = window.readerAPI.getDroppedPath(file);
      await openBook(await window.readerAPI.importPath(filePath));
    } catch (error) { toast(error.message || '无法读取这个文件', true); }
  });

  window.addEventListener('resize', updateScrollNavigator);

  window.readerAPI.onFullscreenChanged(setFullscreenUi);
  window.readerAPI.onZoomChanged(setToolbarZoom);
}

async function initialize() {
  try {
    const [fullscreen, zoom] = await Promise.all([
      window.readerAPI.isFullscreen(), window.readerAPI.getZoom(), refreshLibrary()
    ]);
    setFullscreenUi(fullscreen);
    setToolbarZoom(zoom);
    const legacyPath = localStorage.getItem('shiyue:lastBook');
    if (state.library.length === 0 && legacyPath) {
      try {
        const migrated = await window.readerAPI.importPath(legacyPath);
        if (migrated?.id) {
          const legacyProgress = loadProgress(legacyPath);
          if (Number.isInteger(legacyProgress.chapter)) {
            localStorage.setItem(progressKey(migrated.id), JSON.stringify(legacyProgress));
          }
          localStorage.setItem('shiyue:lastBookId', migrated.id);
          localStorage.removeItem('shiyue:lastBook');
          await refreshLibrary();
        }
      } catch (_) { /* The original file may have been moved; keep the shelf usable. */ }
    }
    let session;
    try { session = JSON.parse(localStorage.getItem('shiyue:tabs')); } catch { /* Use an empty session. */ }
    if (Array.isArray(session?.ids)) {
      state.tabs = [...new Set(session.ids)].map(id => state.library.find(book => book.id === id)).filter(Boolean).map(({ id, name }) => ({ id, name }));
    }
    showHome();
    if (session?.active && state.tabs.some(tab => tab.id === session.active)) await loadBookById(session.active, true);
  } catch (error) {
    toast(error.message || '初始化书架失败', true);
  }
}

loadSettings();
updateReadingClock();
setInterval(updateReadingClock, 1000);
window.addEventListener('focus', updateReadingClock);
bindEvents();
initialize();
