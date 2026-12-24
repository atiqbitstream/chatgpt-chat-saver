/* Generated from src/capture.js by scripts/build-extension.mjs — edit the source, not this copy. */
// Runs INSIDE the ChatGPT share page (evaluated by save-chat.mjs in a local headless Chrome).
// Returns everything needed to rebuild the conversation offline:
//   - a cleaned snapshot of the rendered transcript (exact ChatGPT markup + StyleX classes)
//   - only the CSS rules that markup actually uses
//   - the icon sprite
//   - recorded quiz states, produced by driving ChatGPT's own DIL runtime
//
// Keep this file self-contained: it is stringified and injected with page.evaluate (CLI) or injected as a
// content script (Chrome extension). opts.progress(text) is an optional status callback.
async function captureChatGPTShare(opts = {}) {
  const log = (...a) => (opts.verbose ? console.log('[capture]', ...a) : 0);
  const progress = typeof opts.progress === 'function' ? opts.progress : () => {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // How long to wait for ChatGPT's quiz runtime to react to a click (first change / then quiet).
  const T = Object.assign({ clickFirst: 2500, clickQuiet: 250, submitFirst: 3000, submitQuiet: 300 }, opts.timing);

  // Resolve once the subtree has changed and then gone quiet (DIL runs in a worker, so updates are async).
  const settle = (root, { first = 2500, quiet = 250, max = 10000 } = {}) =>
    new Promise((resolve) => {
      const s0 = performance.now();
      let firstAt = null;
      let timer = setTimeout(done, first);
      const cap = setTimeout(done, max);
      const mo = new MutationObserver(() => {
        if (firstAt === null) firstAt = performance.now() - s0;
        clearTimeout(timer);
        timer = setTimeout(done, quiet);
      });
      function done() {
        clearTimeout(timer);
        clearTimeout(cap);
        mo.disconnect();
        if (opts.settleStats) opts.settleStats.push({ firstAt, total: performance.now() - s0, first });
        resolve();
      }
      mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    });

  // Page *structure* only (attribute names, test ids, counts) — never any conversation text.
  function diagnose() {
    const attrs = {}, testids = {};
    for (const el of (document.querySelector('main') || document.body).querySelectorAll('*')) {
      for (const a of el.attributes) if (a.name.startsWith('data-') || a.name === 'role') attrs[a.name] = (attrs[a.name] || 0) + 1;
      const t = el.getAttribute('data-testid');
      if (t) testids[t.replace(/\d+/g, '#')] = (testids[t.replace(/\d+/g, '#')] || 0) + 1;
    }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}×${v}`).join(' ');
    return [
      `path: ${location.pathname.replace(/[0-9a-f-]{8,}/gi, ':id')}`,
      `main: ${document.querySelectorAll('main').length}, article: ${document.querySelectorAll('article').length}, ol: ${document.querySelectorAll('ol').length}`,
      `testids: ${top(testids, 40)}`,
      `attrs: ${top(attrs, 60)}`,
    ].join('\n');
  }

  // Read computed values in BOTH of ChatGPT's themes (it switches with a dark/light class and color-scheme on
  // <html>), restoring the page straight after, so frozen colours can follow the saved page's theme switch.
  // A theme can live in three places: a dark/light class (on <html>, <body> or any wrapper of the thread),
  // color-scheme, and @media (prefers-color-scheme) rules that follow the OS. All three are flipped here.
  let schemeRules;
  const schemeMedia = () => schemeRules || (schemeRules = (() => {
    const out = [];
    const walk = (rules) => {
      for (const r of rules) {
        if (r.media && /prefers-color-scheme/.test(r.media.mediaText)) out.push([r, r.media.mediaText]);
        if (r.cssRules) walk(r.cssRules);
      }
    };
    for (const s of document.styleSheets) {
      try { walk(s.cssRules); } catch {}
    }
    return out;
  })());
  // force @media (prefers-color-scheme: …) to match `dark` (true/false), or restore it (null)
  const forceSchemeMedia = (dark) => {
    for (const [r, text] of schemeMedia()) {
      const t = dark == null ? text : text.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/g, (_, s) => ((s === 'dark') === dark ? '(min-width: 0px)' : '(max-width: -1px)'));
      if (r.media.mediaText !== t) r.media.mediaText = t;
    }
  };
  const THREAD = 'main, [data-message-author-role], [data-conversation-role], [data-message-role]';
  // The theme the page is showing right now. ChatGPT stamps it as a dark/light class on <html> and also on
  // wrappers inside messages; in a saved copy those stamps must go, or that content stays in this theme forever.
  const captureTheme = (() => {
    const h = document.documentElement.classList;
    if (h.contains('dark')) return 'dark';
    if (h.contains('light')) return 'light';
    const c = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || [255, 255, 255]).map(Number);
    return c.length > 3 && c[3] === 0 ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] < 128 ? 'dark' : 'light');
  })();
  const unstampTheme = (el) => {
    if (el.classList && el.classList.contains(captureTheme)) {
      el.classList.remove(captureTheme);
      if (!el.getAttribute('class')) el.removeAttribute('class');
    }
  };
  function inBothThemes(fn) {
    const hosts = [...new Set([document.documentElement, document.body, ...document.querySelectorAll('.dark, .light')])]
      .filter((e) => e === document.documentElement || e === document.body || e.querySelector(THREAD) || e.closest(THREAD));
    const saved = hosts.map((e) => [e, e.getAttribute('class'), e.getAttribute('style')]);
    // Logged-in ChatGPT: palettes are values on [data-theme="light|dark"] elements (<html> and a stamp per answer).
    const themed = [...new Set([document.documentElement, ...document.querySelectorAll('[data-theme]')])];
    const savedTheme = themed.map((e) => [e, e.getAttribute('data-theme')]);
    const set = (dark) => {
      for (const e of themed) e.setAttribute('data-theme', dark ? 'dark' : 'light');
      for (const e of hosts) {
        if (e === document.documentElement || /(^|\s)(dark|light)(\s|$)/.test(e.className)) {
          e.classList.toggle('dark', dark);
          e.classList.toggle('light', !dark);
        }
      }
      document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      forceSchemeMedia(dark);
      // ChatGPT's message renderer writes every colour as var(--lightningcss-light, L) var(--lightningcss-dark, D),
      // switched by a root class and by per-message "pin" classes. Force the switch on every element.
      force.textContent = `*, *::before, *::after { --lightningcss-light: ${dark ? '' : 'initial'} !important; ` +
        `--lightningcss-dark: ${dark ? 'initial' : ''} !important; color-scheme: ${dark ? 'dark' : 'light'} !important; }`;
    };
    const force = document.createElement('style');
    document.head.appendChild(force);
    try {
      set(false);
      const light = fn();
      set(true);
      const dark = fn();
      return [light, dark];
    } finally {
      for (const [e, cls, st] of saved) {
        cls == null ? e.removeAttribute('class') : e.setAttribute('class', cls);
        st == null ? e.removeAttribute('style') : e.setAttribute('style', st);
      }
      for (const [e, v] of savedTheme) v == null ? e.removeAttribute('data-theme') : e.setAttribute('data-theme', v);
      forceSchemeMedia(null);
      force.remove();
    }
  }
  const bothColors = (el, prop) => {
    const [l, d] = inBothThemes(() => getComputedStyle(el).getPropertyValue(prop));
    return l === d ? l : `light-dark(${l}, ${d})`;
  };

  // ---------- cleaning ----------
  const DROP = [
    'script', 'template', 'audio', 'noscript', 'link',
    '[data-shared-content-notice]', '[data-conversation-after]', '[data-mobile-disclosure-thread-end]',
    '[data-message-actions]', '[data-message-intervention]', '[data-assistant-placeholder-slot]',
    '[data-conversation-stream-bootstrap]', '[data-thread-bottom-anchor]', '[data-slot="title-layout-content"]',
    '[data-mobile-scroll-to-bottom-threshold-anchor]', '[data-conversation-history-root]', '#ds-end',
  ].join(',');
  const DROP_ATTR = /^(data-octane|data-oai-tooltip|data-submit-message-animation-target|srcset|sizes|data-testid)$|^data-octane/;

  // generic: also drop screen-reader-only text ("You said:"), icon/action buttons (copy, edit, like, branch
  // arrows…) and anything you can type into — everything except quiz controls.
  function clean(root, generic = false) {
    root.querySelectorAll(DROP).forEach((e) => e.remove());
    if (generic) {
      // editable boxes inside a message are content (ChatGPT's code blocks are editors): keep them, read-only
      // (a block never contains the chat's own input box; a whole-page copy drops it with its <form> below)
      root.querySelectorAll('[contenteditable]').forEach((e) => e.removeAttribute('contenteditable'));
      root.querySelectorAll('.sr-only, textarea, form, [data-testid*="action-button"], [data-testid*="copy-turn"]').forEach((e) => e.remove());
      root.querySelectorAll('button').forEach((b) => {
        if (b.closest('[data-cs-quiz]')) return;
        if (b.hasAttribute('aria-label') || !(b.textContent || '').trim()) b.remove();
      });
    }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    const comments = [];
    while (w.nextNode()) comments.push(w.currentNode);
    comments.forEach((c) => c.remove());
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const a of [...el.attributes]) if (DROP_ATTR.test(a.name) || /^on/i.test(a.name)) el.removeAttribute(a.name);
      // ChatGPT pins rendered answers to the theme they were drawn in; let them follow the saved page's theme
      if (el.style && el.style.colorScheme) el.style.removeProperty('color-scheme');
      unstampTheme(el);
      if (el.tagName === 'IMG') {
        if (el.currentSrc) el.setAttribute('src', el.currentSrc);
        el.setAttribute('loading', 'lazy');
        el.setAttribute('decoding', 'async');
      }
    }
    // Mirror live form state into attributes so it survives serialisation.
    for (const inp of root.querySelectorAll('input')) {
      if (inp.checked) inp.setAttribute('checked', '');
      else inp.removeAttribute('checked');
    }
    return root;
  }
  const serial = (el) => clean(el.cloneNode(true)).outerHTML;
  // How much real content a message holds: visible text (without screen-reader labels or buttons) plus media.
  const contentSize = (el) => {
    // a block that is only a hidden "ChatGPT said:" marker holds nothing yet
    let n = el.matches('.sr-only') ? 0 : (el.textContent || '').trim().length;
    for (const x of el.querySelectorAll('.sr-only, button, [aria-hidden="true"]')) n -= (x.textContent || '').trim().length;
    return Math.max(0, n) + el.querySelectorAll('img, canvas, video, table, pre').length * 50;
  };

  // ---------- quizzes: radio-groups that share a container with a DIL button ----------
  const quizzes = [];
  function markQuizzes(block, messageId) {
    const byRoot = new Map();
    for (const g of block.querySelectorAll('[data-d-component="radio-group"]')) {
      let q = g.parentElement;
      while (q && q !== block && !q.querySelector('button[data-d-component="button"]')) q = q.parentElement;
      if (!q || q === block || q.hasAttribute('data-cs-quiz')) continue;
      if (!byRoot.has(q)) byRoot.set(q, []);
      byRoot.get(q).push(g);
    }
    for (const [q] of byRoot) {
      const id = 'q' + quizzes.length;
      q.setAttribute('data-cs-quiz', id);
      quizzes.push({ id, root: q, messageId });
    }
  }

  // ---------- find the conversation, whatever the page looks like ----------
  // ChatGPT keeps changing its markup, so the general path depends on no particular class or attribute name:
  //  1. messages = elements carrying an attribute whose VALUE is "user" or "assistant" (the name is discovered)
  //  2. a message's block = its largest ancestor that holds no other message (and not the composer)
  //  3. if the thread is virtualised (off-screen turns unmounted), scroll through it once, collecting blocks
  //  4. if no message is tagged at all, the whole conversation area is saved as one block
  // The logged-out "octane" page keeps its own exact path, which preserves the full page shell.
  const scope = document.querySelector('main') || document.body;
  const SKIP_ATTR = /^(class|id|style|role|type|name|value|title|alt|href|src|lang|dir|aria-.*)$/;
  function discoverRoleAttr() {
    const counts = new Map();
    for (const el of scope.querySelectorAll('*')) {
      for (const a of el.attributes) {
        if (a.value.length > 12 || SKIP_ATTR.test(a.name)) continue;
        const v = a.value.trim().toLowerCase();
        if (v !== 'user' && v !== 'assistant') continue;
        const c = counts.get(a.name) || { user: 0, assistant: 0 };
        c[v]++;
        counts.set(a.name, c);
      }
    }
    let best = null, bestScore = -1;
    for (const [name, c] of counts) {
      const score = (c.user && c.assistant ? 1e6 : 0) + (/role|author|speaker|sender|turn/i.test(name) ? 1e5 : 0) + Math.min(c.user, c.assistant) * 100 + c.user + c.assistant;
      if (score > bestScore) [best, bestScore] = [name, score];
    }
    return best;
  }
  const COMPOSER = 'textarea, form, [contenteditable="true"]';
  function findBlocks(attr) {
    const sel = `[${CSS.escape(attr)}]`;
    const msgs = [...scope.querySelectorAll(sel)].filter((m) => !m.parentElement || !m.parentElement.closest(sel));
    const holds = (el) => {
      let n = 0;
      for (const m of msgs) if (el.contains(m) && ++n > 1) break;
      return n;
    };
    // Only the chat's own input box stops a block from growing. Answers can hold editable boxes too (ChatGPT's
    // code blocks are contenteditable editors): an editor is part of a message when its nearest ancestor that
    // holds any message holds fewer than all of them; the real composer sits beside the whole thread.
    const composers = [...scope.querySelectorAll(COMPOSER)].filter((c) => {
      if (c.closest('[data-language], pre, code') || c.querySelector('[data-language]')) return false; // a code editor
      if (msgs.length < 2) return true;
      for (let p = c.parentElement; p; p = p.parentElement) {
        const n = msgs.filter((m) => p.contains(m)).length;
        if (n) return n === msgs.length;
      }
      return true;
    });
    return msgs.map((m) => {
      let u = m;
      for (let p = u.parentElement; p && p !== scope && p !== document.body && holds(p) === 1; p = p.parentElement) {
        if (composers.some((c) => p.contains(c) && !u.contains(c))) break;
        u = p;
      }
      return { m, el: u, role: (m.getAttribute(attr) || '').toLowerCase() === 'user' ? 'user' : 'assistant' };
    });
  }
  // A stable identity for a message, so it is recognised again after being scrolled away and back.
  const ID_NAME = /(message|turn|msg).*(id|key)$/i;
  function keyOf({ m, el, role }) {
    const fromEl = (e) => {
      for (const a of e.attributes) if (ID_NAME.test(a.name) && a.value.length >= 4) return a.value;
      return null;
    };
    let k = fromEl(m);
    if (!k) for (const d of m.querySelectorAll('*')) if ((k = fromEl(d))) break;
    for (let p = m.parentElement; !k && p && p !== scope; p = p.parentElement) k = fromEl(p);
    if (!k) {
      const t = (el.innerText || el.textContent || '').trim();
      let h = 0;
      for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
      k = `${t.length}:${h}`;
    }
    return role + ':' + k;
  }
  function scrollerOf(el) {
    for (let p = el && el.parentElement; p && p !== document.body; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 10) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  progress('Finding the conversation…');
  const t0 = Date.now();
  const onChat = /\/(c|share)\/|\/g\/[^/]+\/c\//.test(location.pathname);
  let kind = null, roleAttr = null;
  while (true) {
    const ol = document.querySelector('ol[data-conversation-transcript]');
    if (ol && ol.querySelector(':scope > li')) { kind = 'octane'; break; }
    roleAttr = discoverRoleAttr();
    if (roleAttr) { kind = 'generic'; break; }
    if (Date.now() - t0 > (onChat ? 4000 : 1500)) {
      if (onChat && (scope.innerText || '').trim()) { kind = 'page'; break; } // save the visible area as it is
      const err = new Error('No conversation on this page. Open a ChatGPT conversation (or share link) and try again.');
      err.details = diagnose();
      throw err;
    }
    await sleep(100);
  }
  log('layout', kind, roleAttr || '');

  // ---------- wait until the answers have rendered and the page has gone quiet ----------
  progress('Reading the conversation…');
  const liveTurns = () => {
    if (kind === 'octane') return [...document.querySelectorAll('ol[data-conversation-transcript] > li')].map((el) => ({ el, role: el.dataset.messageRole === 'user' ? 'user' : 'assistant' }));
    if (kind === 'generic') return findBlocks(roleAttr);
    return [];
  };
  const answerLength = (t) => {
    if (kind !== 'octane') return contentSize(t.el);
    const dil = t.el.querySelector('section[aria-label="DIL content"]');
    const root = t.el.querySelector('[data-assistant-markdown-root]');
    return dil ? dil.innerText.length : root && !root.querySelector('[data-assistant-reasoning-summary]') ? root.innerText.length : 0;
  };
  const streaming = () => !!document.querySelector('[data-testid="stop-button"], .result-streaming, button[aria-label^="Stop" i]');
  const settledFlag = () => kind !== 'octane' || document.documentElement.getAttribute('data-conversation-state-settled') === 'complete';
  let last = '', stableSince = Date.now();
  while (kind !== 'page' && Date.now() - t0 < 120000) {
    const ts = liveTurns();
    const lens = ts.filter((t) => t.role === 'assistant').map(answerLength);
    const sig = ts.length + ':' + lens.join(',');
    if (sig !== last) {
      last = sig;
      stableSince = Date.now();
      log('rendering answers', sig);
    }
    const quiet = Date.now() - stableSince;
    if (lens.every((n) => n > 0) && !streaming() && settledFlag() && quiet > 300) break;
    if (quiet > 15000) break; // nothing is changing any more; take what we have
    await sleep(100);
  }

  // ---------- share pages: get every question drawn ----------
  // ChatGPT's share page only draws the questions near the viewport; the others are empty
  // <div data-transcript-spacer> boxes of the same height. It also pins the page to the bottom, pulling any scripted
  // scroll straight back, until the user scrolls with the wheel, touch or keys. So every question is made to draw
  // (zooming out, or else walking the page after releasing the pin the way a user would) and a copy is kept as it
  // draws; the snapshot below swaps those copies in for the spacers.
  const drawn = new Map();
  if (kind === 'octane') {
    const ol = document.querySelector('ol[data-conversation-transcript]');
    const isSpacer = (li) => !!li.querySelector(':scope > [data-transcript-spacer]');
    const grab = () => { for (const li of ol.children) if (li.id && !isSpacer(li)) drawn.set(li.id, li.cloneNode(true)); };
    const missing = () => [...ol.children].some((li) => isSpacer(li) && !drawn.has(li.id));
    const t1 = Date.now();
    if ([...ol.children].some(isSpacer)) {
      // Fast path: zoom the page out until the whole chat fits on one screen; ChatGPT then draws every question at
      // once (in a few frames). Only the markup is copied here, so the zoomed layout doesn't matter; the zoom is
      // removed straight after (the overlay hides all of this).
      progress('Loading every question…');
      const html = document.documentElement;
      const prevZoom = html.style.getPropertyValue('zoom'), prevPrio = html.style.getPropertyPriority('zoom');
      html.style.setProperty('zoom', String(Math.min(0.05, (innerHeight * 0.8) / Math.max(1, html.scrollHeight))), 'important');
      try {
        for (const end = Date.now() + 2000; Date.now() < end;) {
          await new Promise((r) => requestAnimationFrame(r));
          grab();
          if (!missing()) break;
        }
      } finally {
        if (prevZoom) html.style.setProperty('zoom', prevZoom, prevPrio);
        else html.style.removeProperty('zoom');
      }
      log('questions drawn by zooming out', drawn.size, (Date.now() - t1) + 'ms');
    }
    if (missing()) {
      // Fallback: walk the page a screen at a time (questions draw as they come near the screen).
      const sc = scrollerOf(ol);
      const view = () => (sc === document.scrollingElement || sc === document.documentElement ? innerHeight : sc.clientHeight);
      const inView = (li) => { const r = li.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
      const start = sc.scrollTop;
      ol.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }));
      for (let y = 0; Date.now() - t1 < 60000; y += Math.max(200, Math.round(view() * 0.8))) {
        sc.scrollTo({ top: y, behavior: 'instant' });
        // wait (briefly) for the questions now on screen to replace their spacers
        for (const end = Date.now() + 1500; Date.now() < end; await sleep(40)) {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          if (![...ol.children].some((li) => isSpacer(li) && inView(li))) break;
        }
        grab();
        if (y >= sc.scrollHeight - view()) break;
      }
      sc.scrollTo({ top: start, behavior: 'instant' });
      const left = [...ol.children].filter((li) => isSpacer(li) && !drawn.has(li.id)).length;
      log('questions drawn while scrolling', drawn.size, 'still placeholders', left, (Date.now() - t1) + 'ms');
    }
  }

  // ---------- snapshot the conversation BEFORE touching anything ----------
  let transcriptHTML, turns;
  if (kind === 'octane') {
    turns = liveTurns();
    for (const t of turns) markQuizzes(t.el, t.el.id);
    const ol = document.querySelector('ol[data-conversation-transcript]');
    const main = ol.closest('main') || ol.parentElement;
    const copy = main.cloneNode(true);
    for (const li of copy.querySelectorAll('ol[data-conversation-transcript] > li')) {
      if (li.querySelector(':scope > [data-transcript-spacer]') && drawn.has(li.id)) li.replaceWith(drawn.get(li.id).cloneNode(true));
    }
    let wrapped = clean(copy);
    for (let anc = main.parentElement; anc && anc !== document.body; anc = anc.parentElement) {
      const shell = anc.cloneNode(false);
      for (const a of [...shell.attributes]) if (DROP_ATTR.test(a.name) || a.name === 'id') shell.removeAttribute(a.name);
      shell.appendChild(wrapped);
      wrapped = shell;
    }
    transcriptHTML = wrapped.outerHTML;
  } else {
    // Rebuild the ol > li[data-message-role] structure the saved-file editor expects, around clean copies of each
    // message block. The app's scroll containers are left out (the saved page scrolls normally); the CSS variables
    // they define (thread width, colours…) are copied onto the wrapper so the blocks look the same.
    const entries = new Map();
    let walkSc = null; // the scroller being walked: each message remembers where it was seen
    let cssVarsFrom = scope;
    // Wrappers between the thread and a block (e.g. a turn that holds a question AND its answer) carry layout such
    // as the centred column, so each block keeps shallow copies of them; virtualisation sizes are dropped.
    const SIZE_PROPS = ['height', 'min-height', 'max-height', 'transform', 'contain-intrinsic-size', 'content-visibility', 'contain'];
    const shell = (el) => {
      const c = el.cloneNode(false);
      for (const a of [...c.attributes]) if (DROP_ATTR.test(a.name) || a.name === 'id' || /^on/i.test(a.name)) c.removeAttribute(a.name);
      unstampTheme(c);
      SIZE_PROPS.forEach((p) => c.style && c.style.removeProperty(p));
      // wrappers size to their content (class-based placeholder/min heights would leave big gaps)
      c.style.setProperty('height', 'auto');
      c.style.setProperty('min-height', '0');
      c.style.setProperty('content-visibility', 'visible');
      return c;
    };
    // ChatGPT sizes its reading column and question bubbles from outer containers (container queries, variables)
    // that aren't part of the saved copy. So the real rendered geometry is measured on the live page and applied
    // to the copy: the column width (from how wide answer paragraphs actually are) and each bubble's width.
    let column = 0, gutter = 0;
    const pathTo = (root, el) => {
      const path = [];
      for (let e = el; e && e !== root; e = e.parentElement) path.unshift([...e.parentElement.children].indexOf(e));
      return path;
    };
    const follow = (root, path) => path.reduce((e, i) => e && e.children[i], root);
    const opaque = (c) => c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
    function measureColumn(b) {
      for (const p of b.el.querySelectorAll('p')) {
        const w = p.getBoundingClientRect().width;
        if (w <= column) continue;
        column = w;
        // horizontal padding between the paragraph and the block's outermost wrapper (kept around the copy)
        let pad = 0;
        for (let e = p.parentElement; e && e !== cssVarsFrom; e = e.parentElement) {
          const cs = getComputedStyle(e);
          pad += parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
        }
        gutter = pad > 160 ? 48 : pad;
      }
    }
    // Freeze the live horizontal padding of a block and its wrappers, so the copy keeps ChatGPT's gutters even
    // where they came from container queries.
    const freezePad = (live, copy) => {
      const cs = getComputedStyle(live);
      copy.style.setProperty('padding-left', cs.paddingLeft);
      copy.style.setProperty('padding-right', cs.paddingRight);
    };
    function freezeChain(b, raw, from) {
      for (let e = from.parentElement; e; e = e.parentElement) {
        const twin = e === b.el ? raw : follow(raw, pathTo(b.el, e));
        if (twin) freezePad(e, twin);
        if (e === b.el) break;
      }
    }
    // The column-wide box around a message (the reference for "is this pushed to the right?").
    function columnBox(el) {
      const need = column >= 320 ? column * 0.9 : 0;
      for (let e = el.parentElement; e && e !== scope; e = e.parentElement) if (e.getBoundingClientRect().width >= need) return e;
      return scope;
    }
    // Question bubbles: ChatGPT shrinks the message box to the bubble and pushes it right from a parent row, both
    // via styles the saved copy can't see. So on every shrink-wrapped box from the block down to the bubble, the
    // live width and right alignment are frozen; the bubble also keeps its padding, corners, font and colours
    // (colours in both themes).
    function freezeBubble(b, raw) {
      const ref = columnBox(b.el).getBoundingClientRect();
      let bubble = null;
      for (const el of [b.m, ...b.m.querySelectorAll('*')]) {
        const r = el.getBoundingClientRect();
        if (r.width < 40 || !(el.innerText || '').trim()) continue;
        if (opaque(getComputedStyle(el).backgroundColor)) { bubble = el; break; }
      }
      const fix = (live, twin) => {
        const r = live.getBoundingClientRect();
        if (r.width >= ref.width - 8) return;
        twin.style.setProperty('box-sizing', 'border-box');
        twin.style.setProperty('width', Math.ceil(r.width) + 'px');
        twin.style.setProperty('max-width', '100%');
        if (r.right >= ref.right - 24 && r.left > ref.left + 24) {
          twin.style.setProperty('margin-left', 'auto');
          twin.style.setProperty('margin-right', '0');
        }
        if (/^inline/.test(getComputedStyle(live).display)) twin.style.setProperty('display', 'block');
      };
      const target = bubble || b.m;
      for (let e = target; e; e = e.parentElement) {
        const twin = e === b.el ? raw : follow(raw, pathTo(b.el, e));
        if (twin) fix(e, twin);
        if (e === b.el) break;
      }
      if (!bubble) return;
      const twin = follow(raw, pathTo(b.el, bubble));
      const cs = getComputedStyle(bubble);
      for (const prop of ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-top-left-radius', 'border-top-right-radius',
        'border-bottom-left-radius', 'border-bottom-right-radius', 'font-family', 'font-size', 'line-height']) {
        twin.style.setProperty(prop, cs.getPropertyValue(prop));
      }
      twin.style.setProperty('background-color', bothColors(bubble, 'background-color'));
      twin.style.setProperty('color', bothColors(bubble, 'color'));
    }
    // Wrappers above a user block that shrink to it (and are pushed right) get the same treatment.
    function freezeShellAlign(live, w, ref) {
      const r = live.getBoundingClientRect();
      if (r.width >= ref.width - 8) return;
      w.style.setProperty('box-sizing', 'border-box');
      w.style.setProperty('width', Math.ceil(r.width) + 'px');
      w.style.setProperty('max-width', '100%');
      if (r.right >= ref.right - 24 && r.left > ref.left + 24) {
        w.style.setProperty('margin-left', 'auto');
        w.style.setProperty('margin-right', '0');
      }
    }
    // The conversation is assembled as an ORDERED list of message keys. Each look at the page yields the mounted
    // messages in document order; merge() splices any new ones in next to the messages it already knows, so order
    // never depends on pixel positions (which drift while ChatGPT measures virtualised turns).
    const order = [];
    function merge(keys) {
      const firstKnown = keys.findIndex((k) => order.includes(k));
      if (firstKnown < 0) return void order.push(...keys); // all new: they come after everything seen so far
      let at = order.indexOf(keys[firstKnown]);
      const before = keys.slice(0, firstKnown); // new messages above the first known one go right before it
      order.splice(at, 0, ...before);
      at += before.length;
      for (let j = firstKnown + 1; j < keys.length; j++) {
        const i = order.indexOf(keys[j]);
        if (i >= 0) at = i;
        else order.splice(++at, 0, keys[j]);
      }
    }
    // Capture the messages that are in the page right now; returns their keys in document order.
    const collect = () => {
      const blocks = findBlocks(roleAttr);
      let lca = blocks.length ? blocks[0].el.parentElement : null;
      while (lca && !blocks.every((b) => lca.contains(b.el))) lca = lca.parentElement;
      if (lca) cssVarsFrom = lca;
      for (const b of blocks) if (b.role === 'assistant') measureColumn(b);
      const seen = new Map();
      const keys = [];
      for (const b of blocks) {
        let key = keyOf(b);
        const n = (seen.get(key) || 0) + 1; // two messages sharing a turn id stay two messages
        seen.set(key, n);
        if (n > 1) key += '#' + n;
        keys.push(key);
        const size = contentSize(b.el);
        const had = entries.get(key);
        if (had && had.size >= size) continue; // already have this message at least as complete
        if (!had) markQuizzes(b.el, key);
        const raw = b.el.cloneNode(true);
        if (b.role === 'assistant') {
          const p = b.el.querySelector('p');
          if (p) freezeChain(b, raw, p);
          else freezePad(b.el, raw);
        } else {
          freezeBubble(b, raw);
          freezePad(b.el, raw);
        }
        let copy = clean(raw, true);
        const ref = b.role === 'user' ? columnBox(b.el).getBoundingClientRect() : null;
        for (let p = b.el.parentElement; p && lca && p !== lca && p !== scope; p = p.parentElement) {
          const w = shell(p);
          freezePad(p, w);
          if (ref) freezeShellAlign(p, w, ref);
          w.appendChild(copy);
          copy = w;
        }
        entries.set(key, { role: b.role, key, el: b.el, copy, size, at: walkSc ? walkSc.scrollTop : null });
      }
      return keys;
    };
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // Wait until the messages in view have finished drawing (answers render a moment after they mount).
    // Condition-based, not timed: done as soon as every message in view has drawn its content and nothing has
    // changed for a couple of frames (the overlap check in the walk below catches anything that mounts later).
    async function settleView(sc, ms = 2500) {
      let last = null, same = 0;
      for (const end = Date.now() + ms; Date.now() < end;) {
        await frames();
        const bs = findBlocks(roleAttr);
        const sig = bs.map((b) => keyOf(b) + ':' + contentSize(b.el)).join('|');
        const ready = bs.length > 0 && bs.every((b) => b.role === 'user' || contentSize(b.el) > 0);
        if (ready && sig === last && ++same >= 2) return;
        if (sig !== last) same = 0;
        last = sig;
      }
    }
    if (kind === 'page') {
      markQuizzes(scope, 'page');
      const copy = clean(scope.cloneNode(true), true);
      copy.querySelectorAll('header, nav, aside').forEach((e) => e.remove());
      entries.set('page', { role: 'assistant', key: 'page', el: scope, copy });
      order.push('page');
    } else {
      const first = findBlocks(roleAttr);
      const sc = scrollerOf(first[0] && first[0].el);
      if (sc.scrollHeight > sc.clientHeight + 10) {
        // ChatGPT keeps only the turns near the screen in the page, and long chats load older messages only when
        // you reach the top. So: (1) go to the top until no more history loads, (2) walk down to the very bottom
        // in overlapping steps, capturing every message on the way, (3) put the view back where it was.
        const fromBottom = sc.scrollHeight - sc.scrollTop;
        walkSc = sc;
        const deadline = Date.now() + 10 * 60 * 1000; // safety net only; long chats are expected to finish well before
        progress('Loading the start of the conversation…');
        let calm = 0, lastSig = '';
        while (calm < 2 && Date.now() < deadline) {
          sc.scrollTop = 0;
          await frames();
          await settle(scope, { first: 1000, quiet: 300, max: 4000 });
          const bs = findBlocks(roleAttr);
          const sig = sc.scrollHeight + '|' + (bs[0] ? keyOf(bs[0]) : '');
          if (sig === lastSig && sc.scrollTop === 0) calm++;
          else [calm, lastSig] = [0, sig];
        }
        // Walk down. Every accepted view must share a message with the previous one, which proves nothing between
        // them was skipped. If a step loses contact, retry from the last good position with a smaller step; a view
        // that still shares nothing after an 80px step is accepted (nothing fits in 80px).
        const full = Math.max(160, Math.floor(sc.clientHeight * 0.6));
        const MIN = 80;
        sc.scrollTop = 0;
        await settleView(sc);
        let prev = collect();
        merge(prev);
        let pos = sc.scrollTop, step = full, atEnd = 0;
        while (Date.now() < deadline) {
          progress(`Reading the conversation… ${Math.min(100, Math.round(((pos + sc.clientHeight) / sc.scrollHeight) * 100))}% (${order.length} messages)`);
          if (pos + sc.clientHeight >= sc.scrollHeight - 2) {
            if (++atEnd >= 2) break; // at the bottom twice in a row with nothing new appearing: done
            await settle(scope, { first: 600, quiet: 200, max: 3000 });
            await settleView(sc);
            prev = collect();
            merge(prev);
            pos = sc.scrollTop;
            continue;
          }
          atEnd = 0;
          sc.scrollTop = pos + step;
          if (sc.scrollTop <= pos) break; // can't move further
          const ts = performance.now();
          await settleView(sc);
          const tc = performance.now();
          const keys = collect();
          const touching = keys.some((k) => prev.includes(k));
          log('step', step, 'wait', Math.round(tc - ts), 'collect', Math.round(performance.now() - tc), 'keys', keys.length, touching ? 'touching' : 'GAP');
          if (!touching && step > MIN) {
            step = Math.max(MIN, Math.floor(step / 2));
            continue;
          }
          if (keys.length) {
            merge(keys);
            prev = keys;
          }
          pos = sc.scrollTop;
          step = Math.min(full, step * 2);
        }
        if (Date.now() >= deadline) log('warning: stopped reading after 10 minutes');
        // Heavy answers (big widgets, images) can take longer to draw than they stay on screen while the page is
        // walked; ChatGPT unmounts them again before their body appears, leaving only the hidden "ChatGPT said:"
        // header. Go back to each answer still empty and wait for it properly before giving up on it.
        const empty = () => order.filter((k) => { const e = entries.get(k); return e && e.role === 'assistant' && !e.size && e.at != null; });
        const todo = empty();
        for (const [n, k] of todo.entries()) {
          progress(`Waiting for a slow answer to finish drawing (${n + 1} of ${todo.length})…`);
          sc.scrollTop = entries.get(k).at;
          for (const end = Date.now() + 15000; Date.now() < end && !entries.get(k).size; await sleep(120)) {
            await frames();
            merge(collect());
          }
          log('slow answer', k, entries.get(k).size ? 'drawn' : 'still empty after 15 s');
        }
        // Never lose one silently: an answer ChatGPT never drew gets a visible note instead of vanishing.
        for (const k of empty()) {
          const note = document.createElement('p');
          note.setAttribute('data-cs-missing', '');
          note.style.cssText = 'font-style:italic;opacity:.7';
          note.textContent = 'This answer had not finished loading in ChatGPT when the chat was saved. Scroll to it in ChatGPT, wait until it shows, and save again.';
          entries.get(k).copy.appendChild(note);
        }
        sc.scrollTop = Math.max(0, sc.scrollHeight - fromBottom);
      } else merge(collect());
    }
    turns = order.map((k) => entries.get(k)).filter(Boolean);
    const main = document.createElement('main');
    main.setAttribute('data-cs-layout', kind);
    // Copy only the variables the thread's own containers define (widths, spacing). Theme variables come from
    // <html>/<body> rules that are in the saved CSS, so copying their current values would freeze one theme.
    const cs = getComputedStyle(cssVarsFrom);
    const rootCs = getComputedStyle(document.documentElement), bodyCs = getComputedStyle(document.body);
    const [varsL, varsD] = inBothThemes(() => {
      const o = {};
      const c2 = getComputedStyle(cssVarsFrom);
      for (let i = 0; i < c2.length; i++) if (c2[i].startsWith('--')) o[c2[i]] = c2.getPropertyValue(c2[i]);
      return o;
    });
    for (let i = 0; i < cs.length; i++) {
      const name = cs[i];
      if (!name.startsWith('--')) continue;
      const v = cs.getPropertyValue(name);
      if (v === rootCs.getPropertyValue(name) || v === bodyCs.getPropertyValue(name)) continue; // theme / global
      if (varsL[name] !== varsD[name]) continue; // differs per theme: leave it to the theme rules
      main.style.setProperty(name, v);
    }
    const live = getComputedStyle(cssVarsFrom);
    for (const prop of ['font-family', 'font-size', 'line-height', 'font-feature-settings', '-webkit-font-smoothing']) {
      const v = live.getPropertyValue(prop);
      if (v) main.style.setProperty(prop, v);
    }
    main.style.setProperty('display', 'block');
    main.style.setProperty('padding', '8px 16px 96px');
    const ol = document.createElement('ol');
    ol.setAttribute('data-conversation-transcript', '');
    ol.style.cssText = 'list-style:none;margin:0;padding:0';
    turns.forEach((t, i) => {
      if (!(t.copy.textContent || '').trim() && !t.copy.querySelector('img, svg, canvas, video')) return;
      const li = document.createElement('li');
      li.setAttribute('data-message-role', t.role);
      li.id = 'turn-' + i;
      // the measured ChatGPT reading column (fallback 48rem), centred
      if (kind === 'generic') {
        const w = column >= 320 ? Math.round(column + gutter) : 768 + 48;
        li.style.cssText = `max-width:${w}px;margin-left:auto;margin-right:auto;padding-left:${column >= 320 ? 0 : 24}px;padding-right:${column >= 320 ? 0 : 24}px;box-sizing:border-box`;
      }
      li.appendChild(t.copy);
      ol.appendChild(li);
    });
    main.appendChild(ol);
    transcriptHTML = main.outerHTML;
  }
  log('quizzes found', quizzes.length);

  // ---------- record quiz states with ChatGPT's own runtime ----------
  const groupsOf = (root) => [...root.querySelectorAll('[data-d-component="radio-group"]')];
  const radiosOf = (g) => [...g.querySelectorAll('input[type="radio"]')];
  const buttonOf = (root) => root.querySelector('button[data-d-component="button"]');

  // A "unit" is the largest element around a radio-group that holds no other radio-group.
  function unitsOf(root) {
    const gs = groupsOf(root);
    if (gs.length <= 1) return [root];
    return gs.map((g) => {
      let u = g;
      while (u.parentElement && u.parentElement !== root && groupsOf(u.parentElement).length === 1) u = u.parentElement;
      return u;
    });
  }
  const textOf = (el) => (el.innerText || el.textContent || '').replace(/\s+\n/g, '\n').trim();
  function verdictCounts(el) {
    const ok = el.querySelectorAll('[data-icon-name*="check"],[data-color="success"],[style*="text-success"]').length;
    const bad = el.querySelectorAll('[data-icon-name^="x"],[data-icon-name*="x-circle"],[data-color="danger"],[style*="text-danger"]').length;
    return { ok, bad };
  }
  // Text that appeared in a unit after submitting (feedback / explanation), excluding the options themselves.
  function feedbackText(unitAfter, unitBefore) {
    const before = new Set([...unitBefore.querySelectorAll('*')].map((e) => textOf(e)).filter(Boolean));
    const out = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (c.matches('[data-d-component="radio-group"],button')) continue;
        const t = textOf(c);
        if (!t) continue;
        if (before.has(t)) continue;
        if (c.querySelector('[data-d-component="radio-group"],button') || [...c.children].some((k) => before.has(textOf(k)))) walk(c);
        else out.push(t);
      }
    };
    walk(unitAfter);
    return out.join('\n');
  }

  // Quizzes in different answers are independent, so they are recorded in parallel; quizzes inside the same
  // answer share one program/state, so those run one after another.
  let quizzesDone = 0;
  const quizProgress = () => progress(`Recording quizzes… ${quizzesDone} of ${quizzes.length} done`);
  const byMessage = new Map();
  for (const q of quizzes) {
    if (!byMessage.has(q.messageId)) byMessage.set(q.messageId, []);
    byMessage.get(q.messageId).push(q);
  }
  async function recordAll() {
    if (opts.quiz !== false && quizzes.length) quizProgress();
    const groups = opts.sequentialQuizzes ? [[...quizzes]] : [...byMessage.values()];
    await Promise.all(groups.map(async (group) => {
      for (const quiz of group) {
        await recordQuiz(quiz);
        quizzesDone++;
        if (opts.quiz !== false) quizProgress();
      }
    }));
  }

  async function recordQuiz(quiz) {
    const Q = quiz.root;
    if (!Q.isConnected) {
      quiz.error = 'quiz is no longer on the page (scrolled away)';
      delete quiz.root;
      return;
    }
    if (opts.quiz === false) {
      quiz.error = 'skipped (--no-quiz)';
      delete quiz.root;
      return;
    }
    try {
      const n = groupsOf(Q).length;
      const lens = groupsOf(Q).map((g) => radiosOf(g).length);
      const K = Math.max(...lens);
      const options = groupsOf(Q).map((g) => radiosOf(g).map((r) => textOf(r.closest('label') || r.parentElement)));
      const questions = unitsOf(Q).map((u, i) => {
        const c = u.cloneNode(true);
        c.querySelectorAll('[data-d-component="radio-group"],button,[data-d-component="badge"]').forEach((e) => e.remove());
        return n === 1 ? '' : (c.innerText || c.textContent || '').trim() || `Question ${i + 1}`;
      });

      // Pre-submit states: P[k] = first k groups answered (option 0), not submitted.
      const P = [null];
      for (let k = 0; k < n; k++) {
        radiosOf(groupsOf(Q)[k])[0].click();
        await settle(Q, { first: T.clickFirst, quiet: T.clickQuiet });
        P.push(serial(Q));
      }
      const unitsBefore = unitsOf(Q).map((u) => u.cloneNode(true));
      const preCounts = unitsOf(Q).map((u) => verdictCounts(u));

      // Submitted states: H[j] = every group answered with option min(j, len-1), then submit pressed.
      const H = [];
      const correct = Array.from({ length: n }, () => Array(K).fill(null));
      const feedback = Array.from({ length: n }, () => Array(K).fill(''));
      const score = [];
      for (let j = 0; j < K; j++) {
        for (let i = 0; i < n; i++) {
          const rs = radiosOf(groupsOf(Q)[i]);
          const r = rs[Math.min(j, rs.length - 1)];
          if (!r.checked) {
            r.click();
            await settle(Q, { first: T.clickFirst, quiet: T.clickQuiet });
          }
        }
        const b = buttonOf(Q);
        if (!b || b.disabled) {
          H.push(null);
          score.push(null);
          continue;
        }
        const label = b.textContent;
        b.click();
        await settle(Q, { first: T.submitFirst, quiet: T.submitQuiet });
        H.push(serial(Q));
        let s = 0;
        unitsOf(Q).forEach((u, i) => {
          const jj = Math.min(j, lens[i] - 1);
          const c = verdictCounts(u);
          const v = c.bad > preCounts[i].bad ? false : c.ok > preCounts[i].ok ? true : null;
          correct[i][jj] = v;
          feedback[i][jj] = feedbackText(u, unitsBefore[i]);
          if (v) s++;
        });
        score.push(s);
        const b2 = buttonOf(Q);
        if (b2 && !b2.disabled && b2.textContent !== label) {
          b2.click(); // "Try again" → back to a clean state
          await settle(Q, { first: T.submitFirst, quiet: T.submitQuiet });
        }
      }
      Object.assign(quiz, { n, K, lens, options, questions, P, H, correct, feedback, score });
      log('quiz', quiz.id, 'n', n, 'K', K, 'correct', JSON.stringify(correct));
    } catch (e) {
      quiz.error = String(e && e.message ? e.message : e);
      log('quiz failed', quiz.id, quiz.error);
    }
    delete quiz.root;
  }

  // Styles, icons and images needed by a set of HTML snippets (the transcript, plus recorded quiz states).
  function collect(htmlStrings) {
    // ---------- CSS: keep only the rules our markup can match ----------
    const used = new Set();
    for (const h of htmlStrings) for (const m of h.matchAll(/class="([^"]*)"/g)) m[1].split(/\s+/).forEach((c) => c && used.add(c));
    document.documentElement.classList.forEach((c) => used.add(c));
    ['dark', 'light'].forEach((c) => used.add(c)); // keep both palettes for the saved page's theme switch
    document.body.classList.forEach((c) => used.add(c));

    const stripFn = (sel) => sel.replace(/:(not|has|where|is)\((?:[^()]|\([^()]*\))*\)/g, '');
    // Class names in selectors may be CSS-escaped (Tailwind: .py-2\.5, .px-\(--thread-content-margin\),
    // .\[--x\:1\]), so read escapes as part of the name and unescape before comparing with the markup's classes.
    const unescape = (t) => t.replace(/\\([0-9a-fA-F]{1,6}\s?|[^])/g, (m, e) => (/^[0-9a-fA-F]/.test(e) && /^[0-9a-fA-F]{1,6}\s?$/.test(e) ? String.fromCodePoint(parseInt(e, 16)) : e));
    const classesIn = (s) => (s.match(/\.(?:\\[0-9a-fA-F]{1,6}\s?|\\[^]|[\w-])+/g) || []).map((c) => unescape(c.slice(1)));
    const selectorUsed = (selText) =>
      selText.split(',').some((s) => classesIn(stripFn(s)).every((c) => used.has(c)));
    let kept = 0, dropped = 0;
    function walkRules(rules) {
      let out = '';
      for (const r of rules) {
        if (r instanceof CSSStyleRule) {
          if (selectorUsed(r.selectorText)) { out += r.cssText + '\n'; kept++; } else dropped++;
        } else if (r.cssRules && !(r instanceof CSSKeyframesRule)) {
          const inner = walkRules(r.cssRules);
          if (inner) out += r.cssText.slice(0, r.cssText.indexOf('{')) + '{\n' + inner + '}\n';
        } else {
          out += r.cssText + '\n';
        }
      }
      return out;
    }
    let css = '';
    const absolutise = (text, base) =>
      text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
        if (/^(data:|#)/.test(u)) return m;
        try { return `url("${new URL(u, base).href}")`; } catch { return m; }
      });
    for (const sheet of document.styleSheets) {
      try {
        css += absolutise(walkRules(sheet.cssRules), sheet.href || location.href);
      } catch (e) {
        log('css sheet unreadable', sheet.href);
      }
    }
    log('css rules kept', kept, 'dropped', dropped);

    // ---------- icon sprite(s) referenced by <use href="#..."> ----------
    const ids = new Set();
    for (const h of htmlStrings) for (const m of h.matchAll(/href="#([^"]+)"/g)) ids.add(m[1]);
    const symbols = [...ids].map((id) => document.getElementById(id)).filter(Boolean).map((s) => s.outerHTML);
    const sprite = symbols.length
      ? `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${symbols.join('')}</svg>`
      : '';

    // ---------- images to inline ----------
    const imageUrls = new Set();
    for (const h of htmlStrings) for (const m of h.matchAll(/<img[^>]+src="([^"]+)"/g)) if (!m[1].startsWith('data:')) imageUrls.add(m[1].replace(/&amp;/g, '&'));
    // font files used by @font-face, so they can be embedded for offline use
    const fontUrls = new Set();
    for (const ff of css.match(/@font-face\s*\{[^}]*\}/g) || []) for (const m of ff.matchAll(/url\("(https?:[^"]+)"\)/g)) fontUrls.add(m[1]);
    return { css, sprite, imageUrls: [...imageUrls], fontUrls: [...fontUrls], kept, dropped };
  }
  const quizHTML = () => quizzes.flatMap((q) => [...(q.P || []), ...(q.H || [])]).filter(Boolean);
  const page = {
    url: location.href,
    title: document.title,
    capturedAt: new Date().toISOString(),
    html: { class: document.documentElement.className, lang: document.documentElement.lang, dir: document.documentElement.dir },
    body: { class: document.body.className },
    transcriptHTML,
  };

  // Extension: return straight away and keep recording quizzes in the background (quizzesReady resolves with
  // the recordings plus the full CSS/sprite/images they need). The CLI waits for everything instead.
  if (opts.deferQuizzes && quizzes.length && opts.quiz !== false) {
    const base = collect([transcriptHTML]);
    const quizzesReady = recordAll().then(() => {
      const all = collect([transcriptHTML, ...quizHTML()]);
      return { quizzes, css: all.css, sprite: all.sprite, imageUrls: all.imageUrls, fontUrls: all.fontUrls };
    });
    return {
      ...page, css: base.css, sprite: base.sprite, imageUrls: base.imageUrls, fontUrls: base.fontUrls,
      quizzes: quizzes.map((q) => ({ id: q.id, messageId: q.messageId, pending: true })),
      quizzesPending: true, quizzesReady,
      stats: { layout: kind + (roleAttr ? ':' + roleAttr : ''), messages: turns.length, quizzes: quizzes.length, cssKept: base.kept, cssDropped: base.dropped },
    };
  }

  await recordAll();
  progress('Collecting ChatGPT styles…');
  const { css, sprite, imageUrls, fontUrls, kept, dropped } = collect([transcriptHTML, ...quizHTML()]);
  return {
    ...page,
    css,
    sprite,
    quizzes,
    imageUrls,
    fontUrls,
    stats: { layout: kind + (roleAttr ? ':' + roleAttr : ''), messages: turns.length, quizzes: quizzes.length, cssKept: kept, cssDropped: dropped },
  };
}
