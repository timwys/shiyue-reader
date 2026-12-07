/* Parse detached documents only. Remote scripts are never executed. */
const OnlineParser = (() => {
  const heading = /^(?:正文\s*)?(?:第\s*[\d零〇一二三四五六七八九十百千万两]+\s*[章回节卷]|chapter\s+\d+|序章|楔子|番外|尾声|\d+[、.．\s])/i;
  const documentOf = html => new DOMParser().parseFromString(html, 'text/html');
  const clean = text => text.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
  function urlOf(href, base) {
    try { const url = new URL(href, base); return /^https?:$/.test(url.protocol) ? url : null; } catch { return null; }
  }
  function titleOf(doc) {
    return clean(doc.querySelector('h1')?.textContent || doc.title || '网络导入').replace(/^The Project Gutenberg eBook of (.*?), by .*$/i, '$1').split(/[_|｜]/)[0].trim();
  }
  function catalog(page) {
    const doc = documentOf(page.html);
    const origin = new URL(page.url).origin;
    const seen = new Set();
    const chapters = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const title = clean(a.textContent);
      const url = urlOf(a.getAttribute('href'), page.url);
      if (!url || url.origin !== origin || !heading.test(title) || title.length > 100 || /上一[章页]|下一[章页]|最新章节/.test(title)) continue;
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      chapters.push({ title, url: url.href });
      if (chapters.length === 3000) break;
    }
    return { title: titleOf(doc), chapters };
  }
  function textOf(element) {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
    copy.querySelectorAll('p,div,li,h1,h2,h3,section').forEach(el => el.append('\n'));
    return copy.textContent.split(/\n+/).map(clean).filter(Boolean).join('\n\n');
  }
  function chapter(page, selector = '') {
    if (page.plainText) return { title: '全文', text: page.html.trim() };
    const doc = documentOf(page.html);
    const title = titleOf(doc);
    let fragment;
    try { fragment = doc.getElementById(decodeURIComponent(new URL(page.url).hash.slice(1)))?.closest('.chapter,section'); } catch { /* Use normal article detection. */ }
    doc.querySelectorAll('script,style,noscript,iframe,form,nav,header,footer,aside,button,select,.ads,.advertisement').forEach(el => el.remove());
    let candidates;
    if (fragment && !selector.trim()) candidates = [fragment];
    else if (selector.trim()) {
      try { candidates = [...doc.querySelectorAll(selector)]; } catch { throw new Error('正文容器格式不正确，请输入 CSS 选择器，例如 #content'); }
      if (!candidates.length) throw new Error('没有找到指定的正文容器');
    } else {
      candidates = [...doc.querySelectorAll('#chaptercontent,#chapterContent,#content,#BookText,#booktxt,.read-content,.chapter-content,.reading-content,.article-content,.entry-content,.mw-parser-output,.content,article,main,pre')];
      if (!candidates.length) candidates = [...doc.querySelectorAll('div')];
      if (!candidates.length) candidates = [doc.body];
    }
    const scored = candidates.map(element => {
      const text = textOf(element);
      const linkLength = [...element.querySelectorAll('a')].reduce((sum, a) => sum + a.textContent.length, 0);
      return { text, score: text.length - linkLength * 3 };
    }).sort((a, b) => b.score - a.score);
    const text = scored[0]?.text || '';
    if (text.length < 80 || (text.length < 2000 && /验证码|人机验证|访问过于频繁|请先登录|订阅本章|购买本章|Just a moment|Access Denied/i.test(text + title))) {
      throw new Error('未识别到可直接读取的正文，网站可能需要登录、验证或通过脚本加载');
    }
    return { title, text };
  }
  function search(page, query = '') {
    const doc = documentOf(page.html);
    const results = [];
    const seen = new Set();
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
    if (doc.title && words.some(word => !normalize(doc.title).includes(word))) return [];
    for (const a of doc.querySelectorAll('h3 a[href],.b_algo h2 a,.result__a')) {
      const container = a.closest('[mu],.res-list,.vrwrap,.rb,.c-container,.result,.b_algo') || a.parentElement.parentElement;
      const title = clean(a.textContent).replace(/\s+/g, ' ');
      if (/[\u3400-\u9fff]/.test(query) && !/[\u3400-\u9fff]/.test(title)) continue;
      const snippet = clean(container?.textContent || '').replace(/\s+/g, ' ').slice(0, 900);
      const haystack = normalize(title + ' ' + snippet);
      if (!title || (words.length && !words.every(word => haystack.includes(word)))) continue;
      if (/漫画|有声|短剧/.test(title) && !/漫画|有声|短剧/.test(query)) continue;
      let url = urlOf(a.getAttribute('data-mdurl') || a.getAttribute('data-landurl') || a.closest('[mu]')?.getAttribute('mu') || a.getAttribute('href'), page.url);
      if (!url) continue;
      if (url.searchParams.has('uddg')) url = urlOf(url.searchParams.get('uddg'), page.url);
      else if (/bing\.com$/.test(url.hostname) && url.pathname === '/ck/a') {
        try { const u = url.searchParams.get('u'); url = urlOf(atob(u.slice(2).replace(/-/g, '+').replace(/_/g, '/')), page.url); } catch { url = null; }
      }
      if (!url || /(^|\.)(bing|duckduckgo)\.com$/.test(url.hostname) || seen.has(url.href)) continue;
      if (/^(e\.360\.cn|agents\.baidu\.com|aipage\.baidu\.com)$/.test(url.hostname) || /进一步探索更多相关内容/.test(title)) continue;
      if (/^(www\.)?(baidu|so|sogou)\.com$/.test(url.hostname) && !/^\/link\b/.test(url.pathname)) continue;
      seen.add(url.href);
      const source = container?.querySelector('cite,.g-linkinfo,.c-showurl,[class*="site-name"]')?.textContent || url.hostname;
      const redirect = /(^|\.)(baidu|so|sogou)\.com$/.test(url.hostname);
      results.push({ title, url: url.href, source: redirect ? clean(source).replace(/反馈.*$/, '').slice(0, 70) : url.hostname.replace(/^www\./, ''), snippet: snippet.replace(title, '').trim().slice(0, 180) });
      if (results.length === 20) break;
    }
    return results;
  }
  return { catalog, chapter, search };
})();
