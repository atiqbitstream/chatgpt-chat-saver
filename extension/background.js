// Service worker: starts the saver on the current ChatGPT tab, downloads images for offline use,
// and saves files through Chrome's Save dialog. Holds no state between events.
const CHATGPT = /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//;

chrome.action.onClicked.addListener(async (tab) => {
  await startOnTab(tab);
});

async function startOnTab(tab) {
  if (!tab || tab.id == null) return;
  // Without the "tabs" permission tab.url is only visible on sites we have host access to, i.e. ChatGPT.
  if (!tab.url || !CHATGPT.test(tab.url)) {
    await flag(tab.id, 'Open a ChatGPT conversation first, then click again.');
    return;
  }
  await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
  await chrome.action.setTitle({ tabId: tab.id, title: 'Save this ChatGPT conversation (Alt+Shift+S)' });
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['lib/capture.js', 'lib/page.js', 'content.js'],
    });
  } catch (err) {
    console.error('chatgpt-saver: could not start', err);
    await flag(tab.id, `Could not start: ${err.message}`);
  }
}

async function flag(tabId, title) {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#c62828' });
  await chrome.action.setBadgeText({ tabId, text: '!' });
  await chrome.action.setTitle({ tabId, title });
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Download every image once, 12 at a time; failures keep the online URL.
const FONT_TYPES = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
async function fetchImages(urls, fonts = false) {
  const images = {};
  const queue = [...new Set(urls)];
  const worker = async () => {
    for (let src = queue.shift(); src; src = queue.shift()) {
      try {
        const u = new URL(src);
        if (u.protocol !== 'https:') continue;
        const res = await fetch(src, { credentials: 'include' });
        let type = (res.headers.get('content-type') || 'image/png').split(';')[0];
        // an error status still counts when it carries an image the browser shows (e.g. the globe Google's favicon
        // service sends with a 404 for sites that have no icon)
        if (!res.ok && (fonts || !type.startsWith('image/'))) throw new Error(`HTTP ${res.status}`);
        if (fonts) type = FONT_TYPES[(u.pathname.match(/\.(woff2?|ttf|otf)$/i) || [])[1]?.toLowerCase()] || (type.startsWith('font/') ? type : 'font/woff2');
        else if (!type.startsWith('image/')) throw new Error(`not an image (${type})`);
        images[src] = `data:${type};base64,${toBase64(await res.arrayBuffer())}`;
      } catch (err) {
        console.warn('chatgpt-saver: image kept online', src.slice(0, 80), err.message);
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  return images;
}

// Save a data: URL through Chrome's downloads, then wait until the file is written (or the user cancels).
async function saveFile({ url, filename }) {
  const { askWhereToSave = true } = await chrome.storage.local.get('askWhereToSave');
  let id;
  try {
    id = await chrome.downloads.download({ url, filename, saveAs: askWhereToSave, conflictAction: 'uniquify' });
  } catch (err) {
    return /cancel/i.test(err.message) ? { ok: false, canceled: true } : { ok: false, error: err.message };
  }
  return new Promise((resolve) => {
    const finish = async (result) => {
      chrome.downloads.onChanged.removeListener(onChanged);
      if (result.ok) {
        const [item] = await chrome.downloads.search({ id });
        result.filename = item ? item.filename.split(/[\\/]/).pop() : filename;
      }
      resolve(result);
    };
    const onChanged = (d) => {
      if (d.id !== id || !d.state) return;
      if (d.state.current === 'complete') finish({ ok: true });
      else if (d.state.current === 'interrupted') {
        const reason = (d.error && d.error.current) || 'interrupted';
        finish(/USER_CANCELED/.test(reason) ? { ok: false, canceled: true } : { ok: false, error: reason });
      }
    };
    chrome.downloads.onChanged.addListener(onChanged);
    // The download may already be finished (small files) before the listener was attached.
    chrome.downloads.search({ id }).then(([item]) => {
      if (item && item.state === 'complete') finish({ ok: true });
      else if (item && item.state === 'interrupted') finish({ ok: false, canceled: /USER_CANCELED/.test(item.error || ''), error: item.error });
    });
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!sender.tab || !CHATGPT.test(sender.url || sender.tab.url || '')) return false;
  (async () => {
    try {
      if (msg.type === 'images') sendResponse({ images: await fetchImages(msg.urls || [], !!msg.fonts) });
      else if (msg.type === 'editor') {
        const [js, css] = await Promise.all(['lib/editor.js', 'lib/editor.css'].map(async (f) => (await fetch(chrome.runtime.getURL(f))).text()));
        sendResponse({ js, css });
      } else if (msg.type === 'save') sendResponse(await saveFile(msg));
      else sendResponse({ error: `unknown message ${msg.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true; // async response
});
