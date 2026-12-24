// Injected into the ChatGPT tab when the toolbar button is clicked (after lib/capture.js and lib/page.js).
// 1. Shows a progress card while capturing the conversation (exact markup + styles + quiz states).
// 2. Covers the tab with the saver's editor (same page the CLI writes), running in a sandboxed extension frame.
// 3. When you save (HTML or Markdown) or press Close, removes the overlay and hands the tab straight back (a reload
//    is only needed when recording quizzes clicked through the live page).
(() => {
  if (window.__csSaver) return; // already running in this tab
  const S = (window.__csSaver = {});
  const root = document.documentElement;
  const prevOverflow = [root.style.getPropertyValue('overflow'), root.style.getPropertyPriority('overflow')];
  // ChatGPT's own theme right now (not the OS one: they often differ), so nothing flashes white over a dark chat.
  const pageDark = (() => {
    const dt = root.getAttribute('data-theme'); // logged-in ChatGPT (late 2026)
    if (dt === 'dark' || dt === 'light') return dt === 'dark';
    if (root.classList.contains('dark')) return true;
    if (root.classList.contains('light')) return false;
    for (const el of [document.body, root]) {
      const m = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (m.length >= 3 && (m.length < 4 || m[3] > 0.5)) return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2] < 128;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  })();
  S.reload = true; // until the capture has finished (Cancel mid-capture leaves the page mid-scroll)

  /* ---------------------------------------------------------- progress card */
  const host = document.createElement('div');
  host.setAttribute('data-cs-saver', '');
  const shadow = host.attachShadow({ mode: 'closed' });
  // Constructable stylesheet: works under ChatGPT's strict CSP, and the shadow root keeps styles isolated.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; }
    .shade { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center;
      background: rgba(255,255,255,.82); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); animation: in .15s ease-out;
      font: 14px/1.4 ui-sans-serif, -apple-system, system-ui, "Segoe UI", Helvetica, Arial, sans-serif; color: #0d0d0d; }
    .card { width: min(420px, calc(100vw - 32px)); box-sizing: border-box; padding: 22px 24px; border-radius: 18px;
      background: #fff; border: 1px solid rgba(13,13,13,.1); box-shadow: 0 16px 48px rgba(0,0,0,.18); }
    .row { display: flex; align-items: center; gap: 12px; }
    .spin { width: 22px; height: 22px; flex: 0 0 auto; border-radius: 50%; border: 3px solid rgba(16,163,127,.2);
      border-top-color: #10a37f; animation: spin .8s linear infinite; }
    .err .spin { display: none; }
    h2 { margin: 0; font-size: 16px; font-weight: 600; }
    p { margin: 10px 0 0; color: #5d5d5d; min-height: 20px; }
    .err p { color: #c62828; }
    button { margin-top: 16px; appearance: none; border: 1px solid rgba(13,13,13,.15); background: #fff; color: inherit;
      height: 34px; padding: 0 14px; border-radius: 999px; font: inherit; cursor: pointer; }
    button:hover { background: rgba(13,13,13,.05); }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes in { from { opacity: 0; } }
    .dark.shade { background: rgba(33,33,33,.86); color: #ececec; }
    .dark .card { background: #2a2a2a; border-color: rgba(255,255,255,.12); }
    .dark p { color: #b4b4b4; }
    .dark button { background: #303030; border-color: rgba(255,255,255,.15); }`);
  shadow.adoptedStyleSheets = [sheet];
  const shade = document.createElement('div');
  shade.className = pageDark ? 'shade dark' : 'shade';
  shade.innerHTML = `<div class="card" role="status" aria-live="polite">
      <div class="row"><div class="spin"></div><h2>Preparing your conversation…</h2></div>
      <p></p>
      <button type="button">Cancel</button>
    </div>`;
  shadow.append(shade);
  const status = shade.querySelector('p');
  const setStatus = (t) => {
    status.textContent = t;
    host.setAttribute('data-cs-status', t); // readable by tests / devtools
  };
  shade.querySelector('button').addEventListener('click', () => backToChatGPT());
  root.appendChild(host);

  function fail(err) {
    console.error('chatgpt-saver:', err);
    shade.querySelector('.card').classList.add('err');
    shade.querySelector('h2').textContent = 'Could not save this conversation';
    setStatus('Error: ' + String((err && err.message) || err));
    shade.querySelector('button').textContent = 'Close';
    if (err && err.details) {
      // Page structure only (no chat text), so a layout change can be fixed quickly.
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy details';
      copy.style.marginLeft = '8px';
      copy.addEventListener('click', async () => {
        const text = `ChatGPT Chat Saver ${chrome.runtime.getManifest().version}\n${navigator.userAgent}\n${err.details}`;
        try {
          await navigator.clipboard.writeText(text);
          copy.textContent = 'Copied ✓';
        } catch {
          console.log(text);
          copy.textContent = 'See console';
        }
      });
      shade.querySelector('.card').appendChild(copy);
    }
  }

  // Images the extension could not download (e.g. uploads that need your ChatGPT session) are fetched from
  // the page itself, where same-site requests carry your normal login.
  async function fetchMissingImages(urls, images) {
    const missing = urls.filter((u) => !images[u] && new URL(u, location.href).origin === location.origin);
    await Promise.all(missing.map(async (u) => {
      try {
        const res = await fetch(u, { credentials: 'include' });
        const blob = await res.blob();
        if (res.ok && blob.type.startsWith('image/')) images[u] = await blobToDataURL(blob);
      } catch {}
    }));
  }

  let leaving = false;
  function backToChatGPT() {
    if (leaving) return;
    leaving = true;
    S.frame?.remove();
    host.remove();
    if (S.reload) return location.reload();
    // Nothing of the page was changed for good: just give it back, instantly.
    if (prevOverflow[0]) root.style.setProperty('overflow', prevOverflow[0], prevOverflow[1]);
    else root.style.removeProperty('overflow');
    document.querySelectorAll('[data-cs-quiz]').forEach((e) => e.removeAttribute('data-cs-quiz'));
    delete window.__csSaver; // the next click starts afresh
  }

  /* -------------------------------------------------------------- messages */
  const blobToDataURL = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });

  // Requests from the editor inside the sandboxed frame. Only that frame is listened to.
  window.addEventListener('message', async (e) => {
    if (!S.frame || e.source !== S.frame.contentWindow || !e.data || e.data.csHost !== true) return;
    const { id, type } = e.data;
    const reply = (r) => S.frame?.contentWindow?.postMessage({ csReply: id, ...r }, '*');
    if (type === 'close') return backToChatGPT();
    if (type === 'save') {
      try {
        const name = String(e.data.name || 'conversation.html').replace(/[\\/:*?"<>|]+/g, '-');
        const url = await blobToDataURL(e.data.blob);
        const r = await chrome.runtime.sendMessage({ type: 'save', url, filename: name });
        reply(r || { ok: false, error: 'no response' });
        if (r && r.ok) setTimeout(backToChatGPT, 600); // let the "Saved" toast register, then go back to ChatGPT
      } catch (err) {
        reply({ ok: false, error: err.message });
      }
    }
  });

  /* ------------------------------------------------------------------ run */
  (async () => {
    try {
      // Quiz progress goes to the progress card until the editor is up, then to the editor's quiz pill.
      let toFrame = null;
      const progress = (t) => (toFrame ? toFrame({ csQuizProgress: t.replace('Recording quizzes…', 'Recording quizzes:') }) : setStatus(t));
      const editorP = chrome.runtime.sendMessage({ type: 'editor' }); // load the editor while capturing
      // Start downloading the images already on the page while the conversation is being read.
      const early = [...new Set([...document.querySelectorAll('main img')].map((i) => i.currentSrc || i.src).filter((u) => /^https:/.test(u)))];
      const earlyP = early.length ? chrome.runtime.sendMessage({ type: 'images', urls: early }).catch(() => ({})) : Promise.resolve({});
      const data = await captureChatGPTShare({ quiz: true, deferQuizzes: true, progress });
      S.reload = !!(data.quizzes && data.quizzes.length); // recording quizzes clicks through the live page
      setStatus(`Downloading ${data.imageUrls.length} image${data.imageUrls.length === 1 ? '' : 's'} for offline use…`);
      const { images: pre = {} } = (await earlyP) || {};
      const rest = data.imageUrls.filter((u) => !pre[u]);
      const [{ images = {} } = {}, editor, { images: fonts = {} } = {}] = await Promise.all([
        rest.length ? chrome.runtime.sendMessage({ type: 'images', urls: rest }) : {},
        editorP,
        chrome.runtime.sendMessage({ type: 'images', urls: data.fontUrls || [], fonts: true }),
      ]);
      Object.assign(images, pre);
      await fetchMissingImages(data.imageUrls, images);
      if (!editor || !editor.js) throw new Error('Extension files are missing (run npm run build:ext and reload the extension).');
      setStatus('Opening the editor…');
      const { html } = csPage.buildPage({ data, images, fonts, editor, extra: { host: 'extension', saver: chrome.runtime.getManifest().version, quizzesPending: !!data.quizzesPending, theme: pageDark ? 'dark' : 'light' } });

      const frame = document.createElement('iframe');
      S.frame = frame;
      frame.setAttribute('data-cs-saver', '');
      frame.title = 'Saved conversation editor';
      frame.allow = 'clipboard-write';
      Object.assign(frame.style, {
        position: 'fixed', inset: '0', width: '100vw', height: '100vh', border: '0', margin: '0',
        zIndex: '2147483646', background: pageDark ? '#212121' : '#ffffff', colorScheme: pageDark ? 'dark' : 'light',
      });
      const rendered = new Promise((resolve) => {
        frame.addEventListener('load', () => {
          frame.contentWindow.postMessage({ csRender: html }, '*');
          setTimeout(() => {
            host.remove();
            frame.focus();
            resolve();
          }, 150);
        }, { once: true });
      });
      frame.src = chrome.runtime.getURL('sandbox.html');
      root.style.setProperty('overflow', 'hidden', 'important');
      root.appendChild(frame);

      if (data.quizzesReady) {
        await rendered;
        toFrame = (msg) => S.frame?.contentWindow?.postMessage(msg, '*');
        let result = { quizzes: [] };
        try {
          result = await data.quizzesReady;
          const more = result.imageUrls.filter((u) => !images[u]);
          if (more.length) {
            const { images: got = {} } = (await chrome.runtime.sendMessage({ type: 'images', urls: more })) || {};
            Object.assign(images, got);
            await fetchMissingImages(more, images);
          }
        } catch (err) {
          console.error('chatgpt-saver: quiz recording failed', err);
        }
        const inline = (list) => list && list.map((h) => h && csPage.inlineImages(h, images));
        toFrame({ csQuizzes: { css: result.css && csPage.inlineCssUrls(result.css, fonts), sprite: result.sprite, quizzes: result.quizzes.map((q) => ({ ...q, P: inline(q.P), H: inline(q.H) })) } });
      }
    } catch (err) {
      fail(err);
    }
  })();
})();
