// Bookmarks hold a copy of the passage and its original location, independent of open tabs.
const bookmarkStorageKey = 'shiyue:bookmarks:v1';
let bookmarks = [];
let bookmarkDraft = null;
let bookmarkReadError = false;
const bookmarkDialog = $('#bookmarkDialog');

try {
  const stored = JSON.parse(localStorage.getItem(bookmarkStorageKey) || '[]');
  if (!Array.isArray(stored)) throw new Error('Invalid bookmark data');
  bookmarks = stored;
} catch {
  bookmarkReadError = true;
}

function writeBookmarks(next) {
  if (bookmarkReadError) { toast('书签数据读取失败，原有数据已保留，暂时无法新增或修改', true); return false; }
  try {
    localStorage.setItem(bookmarkStorageKey, JSON.stringify(next));
    bookmarks = next;
    $('#bookmarkCount').textContent = String(bookmarks.length);
    return true;
  } catch { toast('书签保存失败，本地存储空间可能不足，输入内容仍保留在窗口中', true); return false; }
}

function showBookmarkDialog() {
  els.settingsOverlay.hidden = true;
  if (!bookmarkDialog.open) bookmarkDialog.showModal();
}

function openBookmarks() {
  bookmarkDraft = null;
  $('#bookmarkForm').hidden = true;
  $('#bookmarkBrowse').hidden = false;
  $('#bookmarkHeading').textContent = '书签 · 写作参考';
  renderBookmarks();
  showBookmarkDialog();
  $('#bookmarkSearch').focus();
}

function editBookmark(bookmark, isNew = false) {
  bookmarkDraft = { ...bookmark, isNew };
  $('#bookmarkBrowse').hidden = true;
  $('#bookmarkForm').hidden = false;
  $('#bookmarkHeading').textContent = isNew ? '收藏这一段' : '编辑书签';
  $('#bookmarkSource').textContent = `《${bookmark.bookName}》 · ${bookmark.chapterTitle}`;
  $('#bookmarkTitle').value = bookmark.title;
  $('#bookmarkQuote').value = bookmark.quote;
  $('#bookmarkNote').value = bookmark.note || '';
  showBookmarkDialog();
  $('#bookmarkNote').focus();
}

function addBookmark() {
  if (state.screen !== 'reader' || !state.book?.id) { toast('先打开一本书，再收藏喜欢的片段'); return; }
  if (bookmarkReadError) { toast('书签数据读取失败，原有数据已保留', true); return; }
  const paragraphs = [...els.chapterContent.children];
  const selection = window.getSelection();
  let quote = '', first = -1, last = -1;
  if (selection.rangeCount && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (els.chapterContent.contains(range.startContainer) && els.chapterContent.contains(range.endContainer)) {
      quote = selection.toString().trim();
      const start = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
      const end = range.endContainer.nodeType === Node.ELEMENT_NODE ? range.endContainer : range.endContainer.parentElement;
      first = paragraphs.indexOf(start.closest('p'));
      last = paragraphs.indexOf(end.closest('p'));
    }
  }
  if (!quote) {
    const viewport = els.readingView.getBoundingClientRect();
    first = paragraphs.findIndex(p => p.getBoundingClientRect().bottom > viewport.top + 4);
    if (first < 0) first = paragraphs.length - 1;
    last = first;
    quote = paragraphs[first]?.textContent || '';
  }
  if (!quote) { toast('这一页暂无可收藏的正文'); return; }
  if (quote.length > 30000) { toast('这段文字超过三万字，请分成几个书签收藏', true); return; }
  const duplicate = bookmarks.find(b => b.bookId === state.book.id && b.chapter === state.currentChapter && b.paragraph === first && b.quote === quote);
  if (duplicate) { editBookmark(duplicate); return; }
  editBookmark({
    id: crypto.randomUUID(), bookId: state.book.id, bookName: state.book.name,
    chapter: state.currentChapter, chapterTitle: state.chapters[state.currentChapter].title,
    paragraph: first, endParagraph: Math.max(first, last), scrollRatio: chapterScrollMetrics().ratio,
    quote, title: quote.replace(/\s+/g, ' ').slice(0, 28), note: '', createdAt: Date.now()
  }, true);
}

async function goToBookmark(bookmark) {
  await loadBookById(bookmark.bookId, true);
  if (state.screen !== 'reader' || state.book?.id !== bookmark.bookId) return;
  showChapter(bookmark.chapter, bookmark.scrollRatio);
  const paragraphs = [...els.chapterContent.children];
  const paragraph = paragraphs[bookmark.paragraph];
  bookmarkDialog.close();
  if (paragraph) {
    const top = paragraph.getBoundingClientRect().top - els.readingView.getBoundingClientRect().top + els.readingView.scrollTop - 24;
    els.readingView.scrollTop = Math.max(0, top);
    paragraphs.slice(bookmark.paragraph, bookmark.endParagraph + 1).forEach(p => p.classList.add('bookmark-highlight'));
    setTimeout(() => paragraphs.forEach(p => p.classList.remove('bookmark-highlight')), 4500);
  }
  updateProgress(); saveProgress();
  toast('已返回书签原文位置');
}

function renderBookmarks() {
  const list = $('#bookmarkList');
  list.replaceChildren();
  const query = $('#bookmarkSearch').value.trim().toLocaleLowerCase();
  const found = bookmarks.filter(b => [b.bookName, b.chapterTitle, b.title, b.quote, b.note].join(' ').toLocaleLowerCase().includes(query)).sort((a, b) => b.createdAt - a.createdAt);
  if (!found.length) {
    const empty = document.createElement('p'); empty.className = 'bookmark-empty';
    empty.textContent = bookmarkReadError ? '书签数据暂时无法读取，原始数据已保留。' : bookmarks.length ? '没有匹配的书签，试试其他关键词。' : '还没有书签。读到喜欢的桥段时，选中文字，点击「＋书签」。';
    list.append(empty); return;
  }
  for (const bookmark of found) {
    const card = document.createElement('article'); card.className = 'bookmark-card';
    const source = document.createElement('p'); source.className = 'bookmark-source';
    source.textContent = `《${bookmark.bookName}》 · ${bookmark.chapterTitle}`;
    const title = document.createElement('h3'); title.textContent = bookmark.title;
    const quote = document.createElement('blockquote'); quote.textContent = bookmark.quote;
    const note = document.createElement('p'); note.className = 'bookmark-note'; note.textContent = bookmark.note ? `我的备注：${bookmark.note}` : '';
    const actions = document.createElement('footer');
    const date = document.createElement('time'); date.textContent = new Date(bookmark.createdAt).toLocaleDateString('zh-CN');
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'tool-btn bookmark-jump'; jump.textContent = '回到原文 ↗'; jump.addEventListener('click', () => goToBookmark(bookmark));
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'tool-btn bookmark-edit'; edit.textContent = '编辑 / 查看全文'; edit.addEventListener('click', () => editBookmark(bookmark));
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'tool-btn bookmark-remove'; remove.textContent = '删除';
    remove.addEventListener('click', () => {
      if (remove.dataset.confirm !== 'yes') { remove.dataset.confirm = 'yes'; remove.textContent = '确认删除'; return; }
      if (writeBookmarks(bookmarks.filter(b => b.id !== bookmark.id))) { renderBookmarks(); toast('已删除这条书签，原书内容保留'); }
    });
    actions.append(date, jump, edit, remove); card.append(source, title, quote, note, actions); list.append(card);
  }
}

$('#addBookmarkBtn').addEventListener('mousedown', event => event.preventDefault());
$('#addBookmarkBtn').addEventListener('click', addBookmark);
$('#bookmarksBtn').addEventListener('click', openBookmarks);
$('#closeBookmarksBtn').addEventListener('click', () => bookmarkDialog.close());
$('#cancelBookmarkBtn').addEventListener('click', () => bookmarkDraft?.isNew ? bookmarkDialog.close() : openBookmarks());
$('#bookmarkSearch').addEventListener('input', renderBookmarks);
$('#bookmarkForm').addEventListener('submit', event => {
  event.preventDefault();
  if (!bookmarkDraft) return;
  const { isNew, ...draft } = bookmarkDraft;
  const saved = { ...draft, title: $('#bookmarkTitle').value.trim() || '未命名书签', note: $('#bookmarkNote').value.trim(), updatedAt: Date.now() };
  const next = isNew ? [...bookmarks, saved] : bookmarks.map(b => b.id === saved.id ? saved : b);
  if (writeBookmarks(next)) { bookmarkDraft = null; bookmarkDialog.close(); toast('书签已保存，可在「书签集」中回看'); }
});
bookmarkDialog.addEventListener('keydown', event => event.stopPropagation());
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || bookmarkDialog.open || !event.ctrlKey) return;
  if (event.key.toLowerCase() === 'd') { event.preventDefault(); addBookmark(); }
  if (event.key.toLowerCase() === 'b') { event.preventDefault(); openBookmarks(); }
});
$('#bookmarkCount').textContent = String(bookmarks.length);
