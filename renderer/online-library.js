const onlineDialog = $('#onlineDialog');
const online = { generation: 0, request: null, catalog: null, chapters: new Map(), busy: false, saving: false, engine: 'all', results: [] };
const chineseEngines = {
  baidu: { name: '百度', url: 'https://www.baidu.com/s?wd=' },
  so360: { name: '360', url: 'https://www.so.com/s?q=' },
  sogou: { name: '搜狗', url: 'https://www.sogou.com/web?query=' }
};

function onlineStatus(message) { $('#onlineStatus').textContent = message; }
function onlineBusy(value) {
  online.busy = value;
  onlineDialog.querySelectorAll('[data-network]').forEach(button => { button.disabled = value; });
  $('#onlineQuery').disabled = value;
  $('#onlineClear').disabled = value;
  $('#onlineSubmit').textContent = value ? '搜索 / 获取中…' : '搜索';
  onlineDialog.querySelectorAll('#onlineSelector,#onlineBookName,#onlineAccessMode').forEach(input => { input.disabled = value; });
  $('#onlineSave').disabled = value || !online.catalog?.chapters.length;
  $('#onlineSave').textContent = online.chapters.size > 1 && online.chapters.size < online.catalog?.chapters.length ? '继续下载全部到书架' : '下载全部到书架';
  $('#onlineStop').hidden = !value;
}
async function onlineFetch(url, generation) {
  if (generation !== online.generation) throw new Error('操作已取消');
  const id = crypto.randomUUID();
  online.request = id;
  const page = await window.readerAPI.fetchPage(id, url, $('#onlineAccessMode').value);
  if (online.request === id) online.request = null;
  if (generation !== online.generation) throw new Error('操作已取消');
  return page;
}
function cancelOnline() {
  if (online.saving) { onlineStatus('正在保存到书架，请稍候…'); return false; }
  online.generation++;
  if (online.request) window.readerAPI.cancelFetch(online.request);
  online.request = null;
  if ($('#onlinePreview').dataset.loading) {
    $('#onlinePreview').textContent = '已停止加载。选择链接或章节可重新预览。';
    delete $('#onlinePreview').dataset.loading;
  }
  onlineBusy(false);
  onlineStatus(`已停止。已获取 ${online.chapters.size} 章，可保留或继续获取。`);
}
async function onlineTask(task) {
  if (online.busy) return;
  const generation = ++online.generation;
  onlineBusy(true);
  try { await task(generation); }
  catch (error) {
    if (generation === online.generation) {
      onlineStatus(error.message || '联网失败，请稍后重试');
      if ($('#onlinePreview').dataset.loading) {
        $('#onlinePreview').textContent = `无法读取正文：${error.message || '联网失败'}。可选择其他链接或章节。`;
        delete $('#onlinePreview').dataset.loading;
      }
    }
  }
  finally { if (generation === online.generation) onlineBusy(false); }
}
function showOnlineCatalog(catalog) {
  onlineDialog.classList.add('has-online-book');
  online.catalog = catalog;
  online.chapters.clear();
  $('#onlineBookName').value = catalog.title;
  $('#onlineImport').hidden = false;
  $('#onlineCatalogCount').textContent = `${catalog.chapters.length} 章 · 按网页目录顺序`;
  $('#onlineCatalog').replaceChildren();
  catalog.chapters.forEach((chapter, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${index + 1}. ${chapter.title}`;
    button.addEventListener('click', () => previewOnlineChapter(index));
    item.append(button);
    $('#onlineCatalog').append(item);
  });
  $('#onlinePreview').textContent = '正在加载正文…';
}
function inspectOnline(url) {
  if (online.saving) return;
  if (online.busy) cancelOnline();
  return onlineTask(async generation => {
    online.catalog = null;
    online.chapters.clear();
    onlineDialog.classList.add('has-online-book');
    $('#onlineImport').hidden = false;
    $('#onlineImport').scrollTop = 0;
    $('#onlineBookName').value = '';
    $('#onlineCatalog').replaceChildren();
    $('#onlineCatalogCount').textContent = '正在识别目录…';
    $('#onlinePreviewTitle').textContent = '正文预览';
    $('#onlinePreview').textContent = '正在读取所选链接…';
    $('#onlinePreview').dataset.loading = 'true';
    onlineStatus('正在读取网页，识别目录…');
    const page = await onlineFetch(url, generation);
    $('#onlineUrl').value = page.url;
    const catalog = OnlineParser.catalog(page);
    if (!catalog.chapters.length) {
      const content = OnlineParser.chapter(page, $('#onlineSelector').value);
      const parts = parseChapters(content.text);
      catalog.chapters = parts.map(part => ({ title: part.title, text: part.content, url: page.url }));
      showOnlineCatalog({ ...catalog, url: page.url });
      parts.forEach((part, index) => online.chapters.set(index, part.content));
      await loadOnlinePreview(0, generation);
      onlineStatus(`识别为单页正文，已按文字标题拆成 ${parts.length} 章，可直接保存。`);
    } else {
      showOnlineCatalog({ ...catalog, url: page.url });
      await loadOnlinePreview(0, generation);
    }
  });
}
async function searchOnline(generation) {
  const query = $('#onlineQuery').value.trim();
  if (!query) throw new Error('请输入书名或作者');
  onlineStatus(`正在搜索「${query}」…`);
  online.results = [];
  onlineDialog.classList.remove('has-online-book');
  $('#onlineImport').hidden = true;
  $('#onlineResults').replaceChildren();
  $('#onlineSearchList').hidden = false;
  $('#onlineEmpty').hidden = false;
  $('#onlineEmpty').textContent = '正在检索中文网站，请稍候…';
  $('#onlineResultCount').textContent = '搜索中';
  saveSearchHistory(query);
  const engines = online.engine === 'all' ? Object.entries(chineseEngines) : [[online.engine, chineseEngines[online.engine]]];
  const notes = [];
  for (const [, engine] of engines) {
    onlineStatus(`正在通过${engine.name}搜索「${query}」 · 已找到 ${online.results.length} 条相关网页`);
    try {
      const page = await onlineFetch(engine.url + encodeURIComponent(query + ' 小说 免费阅读 目录'), generation);
      const matches = OnlineParser.search(page, query);
      for (const result of matches) {
        if (!online.results.some(item => item.url === result.url)) online.results.push({ ...result, engine: engine.name });
      }
      notes.push(`${engine.name} ${matches.length} 条`);
    } catch (error) {
      if (generation !== online.generation) throw error;
      notes.push(`${engine.name}访问失败`);
    }
    renderOnlineResults(query);
  }
  if (!online.results.length) {
    $('#onlineEmpty').textContent = '没有找到与关键词匹配的网页。可切换搜索入口，或在「粘贴链接」中指定目录页。';
    throw new Error(`未找到「${query}」的相关结果。${notes.join(' · ')}；不会用无关结果替代。`);
  }
  onlineStatus(`「${query}」共 ${online.results.length} 条相关网页 · ${notes.join(' · ')}。点击结果即可自动预览。`);
}
function renderOnlineResults(query) {
  $('#onlineResults').replaceChildren();
  const normalized = value => value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const ranked = [...online.results].sort((a, b) => Number(normalized(b.title).includes(normalized(query))) - Number(normalized(a.title).includes(normalized(query))));
  $('#onlineResultCount').textContent = `${ranked.length} 条相关网页`;
  $('#onlineEmpty').hidden = ranked.length > 0;
  for (const result of ranked) {
    const card = document.createElement('article');
    card.className = 'online-result';
    const mark = document.createElement('span'); mark.className = 'online-result-mark'; mark.textContent = query.slice(0, 2);
    const content = document.createElement('div'); content.className = 'online-result-content';
    const title = document.createElement('button');
    title.className = 'online-result-title';
    title.textContent = result.title;
    const inspect = () => {
      if (online.saving) return;
      onlineDialog.querySelectorAll('.online-result.selected').forEach(item => item.classList.remove('selected'));
      card.classList.add('selected');
      $('#onlineUrl').value = result.url;
      inspectOnline(result.url);
    };
    card.addEventListener('click', inspect);
    const address = document.createElement('p'); address.className = 'online-result-source'; address.textContent = `${result.source || new URL(result.url).hostname} · ${result.engine}`; address.title = result.url;
    const snippet = document.createElement('p'); snippet.className = 'online-result-snippet'; snippet.textContent = result.snippet;
    const action = document.createElement('span'); action.className = 'online-result-action'; action.textContent = '点击预览 →';
    content.append(title, address, snippet, action);
    card.append(mark, content);
    $('#onlineResults').append(card);
  }
}
function searchHistory() {
  try { const value = JSON.parse(localStorage.getItem('shiyue:searchHistory')); return Array.isArray(value) ? value.filter(item => typeof item === 'string').slice(0, 6) : []; } catch { return []; }
}
function saveSearchHistory(query) {
  try { localStorage.setItem('shiyue:searchHistory', JSON.stringify([query, ...searchHistory().filter(item => item !== query)].slice(0, 6))); } catch { /* Search remains available when storage is full. */ }
  renderSearchHistory();
}
function renderSearchHistory() {
  $('#onlineHistory').replaceChildren();
  for (const query of searchHistory()) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = query;
    button.addEventListener('click', () => { if (online.busy) return; $('#onlineQuery').value = query; onlineTask(searchOnline); });
    $('#onlineHistory').append(button);
  }
}
async function fetchOnlineChapter(index, generation) {
  if (generation !== online.generation) throw new Error('操作已取消');
  if (online.chapters.has(index)) return online.chapters.get(index);
  const chapter = online.catalog.chapters[index];
  if (chapter.text !== undefined) { online.chapters.set(index, chapter.text); return chapter.text; }
  const page = await onlineFetch(chapter.url, generation);
  const content = OnlineParser.chapter(page, $('#onlineSelector').value);
  if (generation !== online.generation) throw new Error('操作已取消');
  if ([...online.chapters.values()].includes(content.text)) throw new Error('多个章节返回相同正文，可能是网站验证页，已停止');
  online.chapters.set(index, content.text);
  return content.text;
}
async function loadOnlinePreview(index, generation) {
  const chapter = online.catalog.chapters[index];
  $('#onlinePreviewTitle').textContent = chapter.title;
  $('#onlinePreview').textContent = '正在加载正文…';
  $('#onlinePreview').dataset.loading = 'true';
  onlineStatus(`正在预览：${chapter.title}`);
  onlineDialog.querySelectorAll('.online-catalog button[aria-current]').forEach(button => button.removeAttribute('aria-current'));
  $('#onlineCatalog').children[index]?.querySelector('button')?.setAttribute('aria-current', 'true');
  const text = await fetchOnlineChapter(index, generation);
  if (generation !== online.generation) return;
  $('#onlinePreview').textContent = text.slice(0, 3000);
  $('#onlinePreview').scrollTop = 0;
  delete $('#onlinePreview').dataset.loading;
  onlineStatus(`正在预览「${chapter.title}」 · 目录识别到 ${online.catalog.chapters.length} 章。点击其他章节可直接切换正文。`);
}
function previewOnlineChapter(index) {
  if (online.saving || !online.catalog) return;
  if (online.busy) cancelOnline();
  return onlineTask(generation => loadOnlinePreview(index, generation));
}
$('#onlineBtn').addEventListener('click', () => { onlineDialog.showModal(); renderSearchHistory(); $('#onlineQuery').focus(); });
window.readerAPI.onBrowserStatus(({ id, message }) => { if (id === online.request && online.busy) onlineStatus(message); });
$('#onlineAccessMode').addEventListener('change', () => {
  const url = online.catalog?.url || $('#onlineUrl').value.trim();
  if (url && !online.busy) inspectOnline(url);
});
$('#onlineClear').addEventListener('click', () => { $('#onlineQuery').value = ''; $('#onlineQuery').focus(); });
for (const button of onlineDialog.querySelectorAll('[data-engine]')) button.addEventListener('click', () => {
  if (online.busy) return;
  online.engine = button.dataset.engine;
  onlineDialog.querySelectorAll('[data-engine]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  if ($('#onlineQuery').value.trim()) onlineTask(searchOnline);
});
for (const button of onlineDialog.querySelectorAll('[data-online-tab]')) button.addEventListener('click', () => {
  if (online.busy) return;
  const search = button.dataset.onlineTab === 'search';
  $('#onlineSearchPane').hidden = !search;
  $('#onlineLinkPane').hidden = search;
  onlineDialog.querySelectorAll('[data-online-tab]').forEach(item => item.setAttribute('aria-selected', String(item === button)));
  (search ? $('#onlineQuery') : $('#onlineUrl')).focus();
});
$('#onlineClose').addEventListener('click', () => { if (cancelOnline() !== false) onlineDialog.close(); });
onlineDialog.addEventListener('cancel', event => { if (cancelOnline() === false) event.preventDefault(); });
$('#onlineStop').addEventListener('click', cancelOnline);
$('#onlineSelector').addEventListener('change', () => { if (online.catalog && !online.busy) inspectOnline(online.catalog.url); });
$('#onlineSearch').addEventListener('submit', event => { event.preventDefault(); onlineTask(searchOnline); });
$('#onlineAddress').addEventListener('submit', event => { event.preventDefault(); inspectOnline($('#onlineUrl').value.trim()); });
$('#onlineSave').addEventListener('click', () => onlineTask(async generation => {
  const chapters = online.catalog.chapters;
  for (const [index, chapter] of chapters.entries()) {
    if (online.chapters.has(index)) continue;
    onlineStatus(`正在下载 ${index + 1} / ${chapters.length} · ${chapter.title}`);
    try { await fetchOnlineChapter(index, generation); }
    catch (error) { throw new Error(`${chapter.title} 下载中断。已获取 ${online.chapters.size} / ${chapters.length} 章，再点下载可继续。${error.message}`); }
    if (index + 1 < chapters.length) await new Promise(resolve => setTimeout(resolve, 800));
    if (generation !== online.generation) return;
  }
  const selected = chapters.map((chapter, index) => [index, online.chapters.get(index)]);
  const source = online.catalog.url;
  if (generation !== online.generation) return;
  const text = selected.map(([index, text], order) => {
    const original = online.catalog.chapters[index].title;
    const heading = /^(第\s*[\d零〇一二三四五六七八九十百千万两]+\s*[章节回卷部篇集])\s*/;
    const title = heading.test(original) ? original.replace(heading, '$1 ') : `第 ${order + 1} 章 ${original}`;
    return `${title}\n\n${text}`;
  }).join('\n\n');
  online.saving = true;
  let book;
  try { book = await window.readerAPI.saveOnlineBook({ name: $('#onlineBookName').value, url: source, text }); }
  finally { online.saving = false; }
  if (generation !== online.generation) return;
  onlineBusy(false);
  onlineDialog.close();
  await openBook(book);
}));
