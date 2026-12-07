const { net, BrowserWindow } = require('electron');
const dns = require('dns/promises');
const { isIP } = require('net');
const { setTimeout: wait } = require('timers/promises');
const { createBrowserAccess, needsBrowser } = require('./browser-access');

function isPrivate(address) {
  if (isIP(address) === 6) return !/^[23][0-9a-f]{3}:/i.test(address);
  const [a, b] = address.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

async function publicUrl(input) {
  const url = new URL(input);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      (url.port && !['80', '443'].includes(url.port))) throw new Error('请使用公开网站的 HTTP 或 HTTPS 链接');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivate(address))) throw new Error('不支持本机或内网地址');
  return url;
}

async function fetchPage(input, signal) {
  let url = await publicUrl(input);
  let retried = false;
  for (let redirects = 0; redirects <= 5; redirects++) {
    const options = {
      redirect: 'manual', credentials: 'omit', cache: 'no-store', signal,
      headers: { Accept: 'text/html,text/plain;q=0.9', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.5' }
    };
    let response;
    try { response = await net.fetch(url.href, options); }
    catch (error) {
      // Electron can reject manual redirects before exposing Location.
      // Node's HTTP stack exposes it; the same public-URL checks still apply.
      if (!/Redirect was cancelled/i.test(error.message)) throw error;
      response = await fetch(url.href, options);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw new Error('网站跳转地址为空');
      url = await publicUrl(new URL(location, url).href);
      continue;
    }
    if ([429, 503].includes(response.status) && !retried) {
      const retryAfter = response.headers.get('retry-after');
      const delay = retryAfter ? (/^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 2000;
      await response.body?.cancel();
      if (Number.isFinite(delay) && delay > 12000) throw new Error('网站要求较长时间后重试，请稍后访问或选择其他来源');
      retried = true;
      await wait(Math.max(2000, Number.isFinite(delay) ? delay : 2000), undefined, { signal });
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`网站返回 ${response.status}，可能需要登录或限制访问`); }
    const type = response.headers.get('content-type') || '';
    if (!/text\/|application\/xhtml/i.test(type)) { await response.body?.cancel(); throw new Error('这个链接不是可读取的文字网页'); }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) { await response.body.cancel().catch(() => {}); throw new Error('单页超过 8 MB，请选择目录或章节页面'); }
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    const charset = /charset\s*=\s*["']?([^\s;"'/>]+)/i.exec(type)?.[1] ||
      /charset\s*=\s*["']?([^\s;"'/>]+)/i.exec(bytes.subarray(0, 4096).toString('ascii'))?.[1];
    let html;
    try { html = new TextDecoder(charset || 'utf-8', { fatal: true }).decode(bytes); }
    catch { html = new TextDecoder('gb18030').decode(bytes); }
    if (/<(?:html|body)(?:\s|>)/i.test(html) && !/<\/(?:html|body)\s*>/i.test(html)) {
      throw new Error('网站返回的 HTML 不完整，已停止导入，请重试或换一个链接');
    }
    return { url: url.href, html, plainText: /text\/plain/i.test(type) };
  }
  throw new Error('网站跳转次数过多');
}

function registerOnline(ipcMain, saveBook) {
  const requests = new Map();
  const browser = createBrowserAccess(publicUrl);
  const browserOrigins = new Set();
  ipcMain.handle('online:fetch', async (event, id, url, mode = 'auto') => {
    if (typeof id !== 'string' || requests.has(id) || requests.size >= 3) throw new Error('请等待当前请求完成');
    if (!['auto', 'direct', 'browser'].includes(mode)) throw new Error('访问方式不正确');
    const controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), 25000);
    requests.set(id, controller);
    const notify = message => { if (!event.sender.isDestroyed()) event.sender.send('online:browser-status', { id, message }); };
    const inBrowser = async target => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 180000);
      const page = await browser.read(target, controller.signal, { owner: BrowserWindow.fromWebContents(event.sender), notify });
      browserOrigins.add(new URL(target).origin);
      return page;
    };
    try {
      const target = await publicUrl(url);
      if (mode === 'browser' || (mode === 'auto' && browserOrigins.has(target.origin))) return await inBrowser(target.href);
      let page;
      try { page = await fetchPage(target.href, controller.signal); }
      catch (error) {
        if (mode !== 'auto' || controller.signal.aborted || !/网站返回 (401|403)/.test(error.message)) throw error;
        notify('直接访问被网站拒绝，正在切换浏览器兼容访问…');
        return await inBrowser(target.href);
      }
      return mode === 'auto' && !page.plainText && needsBrowser(page.html) ? await inBrowser(page.url) : page;
    }
    catch (error) { throw new Error(controller.signal.aborted ? '请求已取消或等待超时' : error.message); }
    finally { clearTimeout(timer); requests.delete(id); }
  });
  ipcMain.on('online:cancel', (_event, id) => requests.get(id)?.abort());
  ipcMain.handle('online:save', async (_event, data) => {
    if (!data || typeof data.text !== 'string' || !data.text.trim() || Buffer.byteLength(data.text) > 40 * 1024 * 1024) throw new Error('正文为空或超过 40 MB');
    if (typeof data.name !== 'string' || !data.name.trim()) throw new Error('请输入书名');
    const source = await publicUrl(data.url);
    const name = data.name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120);
    return saveBook({ buffer: Buffer.from(data.text), size: Buffer.byteLength(data.text), encoding: 'UTF-8', text: data.text }, `${name}.txt`, source.href);
  });
}

module.exports = { publicUrl, fetchPage, registerOnline };
