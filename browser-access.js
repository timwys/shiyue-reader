const { BrowserWindow, Menu, session, dialog } = require('electron');

function blockedPage(title, text) {
  return /验证码|安全验证|人机验证|登录|登錄|login|sign in|just a moment|access denied|forbidden|^403|^429/i.test(title) ||
    (text.length < 3000 && /请完成验证|请先登录|验证您是人类|访问过于频繁|订阅本章|购买本章|verify you are human|checking your browser/i.test(text));
}

function needsBrowser(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
  const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, ' ').trim();
  return blockedPage(title, text) || (text.length < 100 && /<script\b/i.test(html));
}

function createBrowserAccess(validateUrl, partition = 'persist:shiyue-web') {
  let browserSession;
  function getSession() {
    if (browserSession) return browserSession;
    browserSession = session.fromPartition(partition);
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    browserSession.setPermissionCheckHandler(() => false);
    browserSession.on('will-download', event => event.preventDefault());
    browserSession.webRequest.onBeforeRequest((details, callback) => {
      if (/^(data|blob):/.test(details.url) && details.resourceType !== 'mainFrame') { callback({ cancel: false }); return; }
      const url = details.url.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
      validateUrl(url).then(() => callback({ cancel: false }), () => callback({ cancel: true }));
    });
    return browserSession;
  }

  async function read(input, signal, { owner, notify = () => {} } = {}) {
    const initial = await validateUrl(input);
    if (signal.aborted) throw new Error('访问已取消');
    return new Promise((resolve, reject) => {
      const window = new BrowserWindow({
        width: 1100, height: 800, show: false, parent: owner,
        title: `网站访问 · ${initial.hostname}`,
        webPreferences: { session: getSession(), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
      });
      const contents = window.webContents;
      let finished = false, reading = false, signature = '', stable = 0, shown = false, responseStatus = 0;
      let timer, showTimer;
      const finish = (error, page) => {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        clearTimeout(showTimer);
        signal.removeEventListener('abort', abort);
        owner?.removeListener('closed', abort);
        if (!window.isDestroyed()) window.destroy();
        error ? reject(error) : resolve(page);
      };
      const abort = () => finish(new Error('浏览器访问已取消或等待超时'));
      const show = message => {
        if (finished) return;
        notify(message);
        if (!shown && !window.isDestroyed()) { shown = true; window.show(); }
      };
      const load = async url => {
        try { const target = await validateUrl(url); if (!finished) await contents.loadURL(target.href); }
        catch (error) { if (!finished && !/ERR_ABORTED/.test(error.message)) show('网页加载失败，可在网站窗口重试，或关闭窗口换源。'); }
      };
      const capture = async (manual = false) => {
        if (finished || reading || contents.isLoadingMainFrame()) return;
        reading = true;
        try {
          const info = await contents.executeJavaScript(`({url:location.href,title:document.title,text:document.body?.innerText||'',ready:document.readyState})`);
          await validateUrl(info.url);
          if (finished) return;
          if (!manual && new URL(info.url).origin !== initial.origin) {
            show('网站已跳转到其他站点；完成操作并返回原网站后会自动读取，也可用菜单确认读取当前页面。');
            return;
          }
          if (responseStatus >= 400 || blockedPage(info.title, info.text) || info.text.trim().length < 80) {
            signature = ''; stable = 0;
            show('请在网站窗口正常完成登录或验证；完成后会自动读取，也可按 Ctrl+Enter。仍被拒绝时请关闭窗口换源。');
            if (manual) await dialog.showMessageBox(window, { type: 'info', message: '页面仍在登录、验证或未显示可读取正文。请先在网站中完成操作，或关闭窗口选择其他来源。' });
            return;
          }
          const current = info.url + '\n' + info.text.length + '\n' + info.text.slice(0, 1000);
          stable = current === signature ? stable + 1 : 0;
          signature = current;
          if (!manual && (info.ready !== 'complete' || stable < 1)) return;
          const page = await contents.executeJavaScript(`(() => {
            const original=[...document.body.querySelectorAll('*')];
            const body=document.body.cloneNode(true), copies=[...body.querySelectorAll('*')];
            original.forEach((node,i)=>{
              const style=getComputedStyle(node);
              if (/^(SCRIPT|STYLE|NOSCRIPT|IFRAME|FORM|INPUT|TEXTAREA)$/.test(node.tagName)||node.hidden||style.display==='none'||style.visibility==='hidden') copies[i].remove();
            });
            const title=document.createElement('title');title.textContent=document.title;
            return {url:location.href,html:'<!doctype html><html><head>'+title.outerHTML+'</head>'+body.outerHTML+'</html>',plainText:false};
          })()`);
          if (Buffer.byteLength(page.html) > 8 * 1024 * 1024) throw new Error('浏览器页面超过 8 MB，请选择具体目录或章节');
          finish(null, page);
        } catch (error) {
          if (!finished && /超过 8 MB/.test(error.message)) { finish(error); return; }
          if (!finished && manual) notify(`暂时无法读取：${error.message}`);
        } finally { reading = false; }
      };
      window.setMenu(Menu.buildFromTemplate([
        { label: '完成后读取当前页', accelerator: 'CmdOrCtrl+Enter', click: () => capture(true) },
        { label: '刷新', accelerator: 'CmdOrCtrl+R', click: () => contents.reload() },
        { label: '显示网址', click: () => dialog.showMessageBox(window, { message: contents.getURL(), detail: '仅在信任该网站时输入账号信息。网站会话与阅读器本地书库隔离。' }) },
        { label: '取消访问', click: abort }
      ]));
      window.on('closed', () => finish(new Error('已关闭网站访问窗口')));
      contents.on('did-navigate', (_event, _url, status) => { responseStatus = status; signature = ''; stable = 0; });
      contents.on('will-navigate', (event, url) => { event.preventDefault(); load(url); });
      contents.setWindowOpenHandler(({ url }) => { load(url); return { action: 'deny' }; });
      contents.on('will-attach-webview', event => event.preventDefault());
      signal.addEventListener('abort', abort, { once: true });
      owner?.once('closed', abort);
      timer = setInterval(() => capture(), 750);
      notify('正在用浏览器加载网页；需要验证时会显示网站窗口，可随时停止。');
      showTimer = setTimeout(() => show('网页加载较慢，已显示网站窗口；可正常完成登录或验证，也可关闭窗口取消。'), 4000);
      load(initial.href);
    });
  }
  return { read, getSession };
}

module.exports = { createBrowserAccess, needsBrowser, blockedPage };
