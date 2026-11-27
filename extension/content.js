// Injected into the ChatGPT tab when the toolbar button is clicked (after lib/capture.js and lib/page.js).
// 1. Shows a progress card while capturing the conversation (exact markup + styles + quiz states).
// 2. Covers the tab with the saver's editor (same page the CLI writes), running in a sandboxed extension frame.
// 3. When you save (HTML or Markdown) or press Close, removes the overlay and reloads ChatGPT back to normal.
(() => {
  if (window.__csSaver) return; // already running in this tab
  const S = (window.__csSaver = {});
  const root = document.documentElement;

  /* ---------------------------------------------------------- progress card */
  const host = document.createElement('div');
  host.setAttribute('data-cs-saver', '');
  const shadow = host.attachShadow({ mode: 'closed' });
  // Constructable stylesheet: works under ChatGPT's strict CSP, and the shadow root keeps styles isolated.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; }
    .shade { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center;
      background: rgba(255,255,255,.82); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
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
    @media (prefers-color-scheme: dark) {
      .shade { background: rgba(23,23,23,.82); color: #ececec; }
      .card { background: #212121; border-color: rgba(255,255,255,.12); }
      p { color: #b4b4b4; }
      button { background: #2a2a2a; border-color: rgba(255,255,255,.15); }
    }`);
  shadow.adoptedStyleSheets = [sheet];
  const shade = document.createElement('div');
  shade.className = 'shade';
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
  }

  let leaving = false;
  function backToChatGPT() {
    if (leaving) return;
    leaving = true;
    S.frame?.remove();
    host.remove();
    location.reload();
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
        if (r && r.ok) setTimeout(backToChatGPT, 1400); // let the "Saved" toast show, then go back to ChatGPT
      } catch (err) {
        reply({ ok: false, error: err.message });
      }
    }
  });

  /* ------------------------------------------------------------------ run */
  (async () => {
    try {
      const data = await captureChatGPTShare({ quiz: true, progress: setStatus });
      setStatus(`Downloading ${data.imageUrls.length} image${data.imageUrls.length === 1 ? '' : 's'} for offline use…`);
      const [{ images = {} } = {}, editor] = await Promise.all([
        chrome.runtime.sendMessage({ type: 'images', urls: data.imageUrls }),
        chrome.runtime.sendMessage({ type: 'editor' }),
      ]);
      if (!editor || !editor.js) throw new Error('Extension files are missing (run npm run build:ext and reload the extension).');
      setStatus('Opening the editor…');
      const { html } = csPage.buildPage({ data, images, editor, extra: { host: 'extension' } });

      const frame = document.createElement('iframe');
      S.frame = frame;
      frame.setAttribute('data-cs-saver', '');
      frame.title = 'Saved conversation editor';
      frame.allow = 'clipboard-write';
      Object.assign(frame.style, {
        position: 'fixed', inset: '0', width: '100vw', height: '100vh', border: '0', margin: '0',
        zIndex: '2147483646', background: 'Canvas', colorScheme: 'light dark',
      });
      frame.addEventListener('load', () => {
        frame.contentWindow.postMessage({ csRender: html }, '*');
        setTimeout(() => {
          host.remove();
          frame.focus();
        }, 150);
      }, { once: true });
      frame.src = chrome.runtime.getURL('sandbox.html');
      root.style.setProperty('overflow', 'hidden', 'important');
      root.appendChild(frame);
    } catch (err) {
      fail(err);
    }
  })();
})();
