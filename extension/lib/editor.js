/* Generated from src/editor.js by scripts/build-extension.mjs — edit the source, not this copy. */
/* chatgpt-share-saver — offline viewer / editor embedded in every saved conversation.
 * - Replays interactive quizzes from states recorded with ChatGPT's own runtime.
 * - Lets you delete turns / Q&A pairs (with undo) and save the result as a new HTML file.
 * - Exports GitHub-friendly Markdown (+ images as a .zip, Mermaid for flow diagrams).
 * No network access, no external scripts. */
(() => {
  'use strict';
  const DATA = JSON.parse(document.getElementById('cs-data').textContent);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const TRANSCRIPT = 'ol[data-conversation-transcript]';
  const turns = () => $$(`${TRANSCRIPT} > li`);

  // Host mode: running inside the Chrome extension's overlay on chatgpt.com. Saving goes through the extension
  // (Chrome's Save dialog) and, once saved or closed, the extension removes the overlay and reloads ChatGPT.
  const HOST = DATA.host === 'extension' && window.parent !== window;
  function hostCall(msg) {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const on = (e) => {
        if (e.source !== window.parent || !e.data || e.data.csReply !== id) return;
        removeEventListener('message', on);
        resolve(e.data);
      };
      addEventListener('message', on);
      window.parent.postMessage({ csHost: true, id, ...msg }, '*');
    });
  }

  /* ------------------------------------------------------------------ quizzes */
  const quizzes = Object.fromEntries((DATA.quizzes || []).filter((q) => q.P && !q.error).map((q) => [q.id, q]));
  const quizState = {};
  const parse = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    return t.content.firstElementChild;
  };
  const groupsOf = (root) => $$('[data-d-component="radio-group"]', root);
  const radiosOf = (g) => $$('[data-d-component="radio"]', g);
  function unitsOf(root) {
    const gs = groupsOf(root);
    if (gs.length <= 1) return [root];
    return gs.map((g) => {
      let u = g;
      while (u.parentElement && u.parentElement !== root && groupsOf(u.parentElement).length === 1) u = u.parentElement;
      return u;
    });
  }
  for (const root of $$('[data-cs-quiz]')) {
    const q = quizzes[root.dataset.csQuiz];
    if (q && !q.P[0]) q.P[0] = root.outerHTML;
  }
  function indicatorOf(q) {
    if (q._ind) return q._ind;
    const g = groupsOf(parse(q.P[1] || q.P[q.n]))[0];
    const inp = g && $('input', radiosOf(g)[0]);
    q._ind = inp ? [...inp.parentElement.childNodes].filter((n) => n !== inp).map((n) => n.cloneNode(true)) : [];
    return q._ind;
  }
  function applySelection(q, g, s) {
    radiosOf(g).forEach((r, idx) => {
      const inp = $('input', r);
      if (!inp) return;
      [...inp.parentElement.childNodes].filter((n) => n !== inp).forEach((n) => n.remove());
      const on = idx === s;
      inp.checked = on;
      inp.toggleAttribute('checked', on);
      inp.tabIndex = on || (s == null && idx === 0) ? 0 : -1;
      if (on) indicatorOf(q).forEach((n) => inp.parentElement.appendChild(n.cloneNode(true)));
    });
  }
  function composePre(q, sel) {
    const k = sel.filter((v) => v != null).length;
    const base = parse(q.P[Math.min(k, q.n)] || q.P[q.n]);
    if (q.n > 1) {
      const ref = parse(q.P[q.n]);
      const ru = unitsOf(ref);
      unitsOf(base).forEach((u, i) => u.replaceWith(ru[i]));
    }
    groupsOf(base).forEach((g, i) => applySelection(q, g, sel[i]));
    return base;
  }
  function composeSubmitted(q, sel) {
    const hFor = (s) => q.H[s] || q.H.find(Boolean);
    if (q.n === 1) return parse(hFor(sel[0]));
    const desired = sel.reduce((a, s, i) => a + (s != null && q.correct[i][s] ? 1 : 0), 0);
    let jRef = q.score.findIndex((s, j) => s === desired && q.H[j]);
    const exact = jRef >= 0;
    if (!exact) jRef = q.H.findIndex(Boolean);
    const base = parse(q.H[jRef]);
    const pre = composePre(q, sel);
    const preUnits = unitsOf(pre);
    const baseUnits = unitsOf(base);
    baseUnits.forEach((u, i) => {
      const s = sel[i];
      const src = s == null ? preUnits[i] : unitsOf(parse(hFor(s)))[i];
      u.replaceWith(src);
    });
    if (!exact && q.score[jRef] != null) {
      // Patch the score number in text outside the question units.
      const units = unitsOf(base);
      const w = document.createTreeWalker(base, NodeFilter.SHOW_TEXT);
      const re = new RegExp(`\\b${q.score[jRef]}\\b`);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (units.some((u) => u.contains(t))) continue;
        if (re.test(t.data) && /\d/.test(t.data)) {
          t.data = t.data.replace(re, String(desired));
          break;
        }
      }
    }
    return base;
  }
  function renderQuiz(id) {
    const q = quizzes[id];
    const st = quizState[id];
    const root = $(`[data-cs-quiz="${id}"]`);
    if (!q || !root) return;
    const next = st.submitted ? composeSubmitted(q, st.sel) : composePre(q, st.sel);
    next.setAttribute('data-cs-quiz', id);
    if (editing()) next.setAttribute('contenteditable', 'false');
    root.replaceWith(next);
  }
  document.addEventListener(
    'click',
    (e) => {
      const root = e.target.closest('[data-cs-quiz]');
      if (!root) return;
      const q = quizzes[root.dataset.csQuiz];
      if (!q) return;
      const st = (quizState[q.id] ||= { sel: Array(q.n).fill(null), submitted: false });
      const radio = e.target.closest('[data-d-component="radio"]');
      if (radio) {
        e.preventDefault();
        const g = radio.closest('[data-d-component="radio-group"]');
        const gi = groupsOf(root).indexOf(g);
        const oi = radiosOf(g).indexOf(radio);
        if (gi < 0 || oi < 0) return;
        st.sel[gi] = oi;
        st.submitted = false;
        renderQuiz(q.id);
        const again = groupsOf($(`[data-cs-quiz="${q.id}"]`))[gi];
        again && $$('input', again)[oi]?.focus({ preventScroll: true });
        return;
      }
      const btn = e.target.closest('button[data-d-component="button"]');
      if (btn && !btn.disabled) {
        e.preventDefault();
        if (st.submitted) {
          // Mirror ChatGPT: only a button whose label changed after submitting (e.g. "Try again") resets the quiz.
          const preBtn = $('button[data-d-component="button"]', parse(q.P[q.n]));
          if (!preBtn || preBtn.textContent.trim() === btn.textContent.trim()) return;
          st.sel.fill(null);
          st.submitted = false;
        } else st.submitted = true;
        renderQuiz(q.id);
      }
    },
    true
  );

  /* ------------------------------------------------------------- copy code */
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-code-copy-state], button[aria-label="Copy code"]');
    if (!b || e.target.closest('[data-cs-ui]')) return;
    let host = b;
    while (host && !$('pre', host)) host = host.parentElement;
    const pre = host && $('pre', host);
    if (!pre) return;
    try {
      await navigator.clipboard.writeText(pre.innerText);
      toast('Code copied');
    } catch {
      toast('Copy failed (clipboard blocked)');
    }
  });

  /* ------------------------------------------------------------ edit / undo */
  // One undo history for both kinds of edits:
  //   { label, items }  – whole turns removed with the per-turn buttons (restored by us)
  //   { native: true }  – a text edit made by the browser inside the editable transcript (undone with execCommand)
  const undoStack = [];
  const editing = () => document.body.classList.contains('cs-editing');
  const transcript = () => $(TRANSCRIPT);
  let lastNative = { type: '', t: 0 };
  function setEditable(on) {
    const ol = transcript();
    if (!ol) return;
    if (on) {
      ol.setAttribute('contenteditable', 'true');
      ol.setAttribute('spellcheck', 'false');
      // Quizzes stay clickable (and are deleted as a whole block); their text isn't editable.
      $$('[data-cs-quiz]', ol).forEach((q) => q.setAttribute('contenteditable', 'false'));
    } else {
      ol.removeAttribute('contenteditable');
      ol.removeAttribute('spellcheck');
      $$('[data-cs-quiz]', ol).forEach((q) => q.removeAttribute('contenteditable'));
    }
  }
  document.addEventListener('input', (e) => {
    if (!e.target.closest || !e.target.closest(TRANSCRIPT)) return;
    const type = e.inputType || '';
    if (type === 'historyUndo') {
      // Undo from the browser's Edit menu: keep our history in step.
      if (undoStack.at(-1)?.native) undoStack.pop();
    } else {
      // Typing a word is one browser undo step, so coalesce consecutive keystrokes.
      const now = Date.now();
      const typingBurst = type === 'insertText' && lastNative.type === 'insertText' && now - lastNative.t < 1000 && undoStack.at(-1)?.native;
      if (!typingBurst) undoStack.push({ native: true });
      lastNative = { type, t: now };
    }
    // A Backspace right after a turn's controls can delete them; put them back.
    if (editing() && turns().some((li) => !$(':scope > .cs-turn-ctl', li))) buildControls();
    refreshUI(false);
  });
  // Clicking an image while editing selects it, so Backspace/Delete removes it.
  document.addEventListener('click', (e) => {
    if (!editing() || e.target.tagName !== 'IMG' || !e.target.closest(TRANSCRIPT) || e.target.closest('[contenteditable="false"]')) return;
    const r = document.createRange();
    r.selectNode(e.target);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  });
  function pairOf(li) {
    const all = turns();
    let i = all.indexOf(li);
    if (li.dataset.messageRole !== 'user') {
      while (i > 0 && all[i].dataset.messageRole !== 'user') i--;
      if (all[i].dataset.messageRole !== 'user') i = all.indexOf(li);
    }
    const group = [all[i]];
    for (let j = i + 1; j < all.length && all[j].dataset.messageRole !== 'user'; j++) group.push(all[j]);
    return group;
  }
  function removeTurns(lis, label) {
    lis = [...new Set(lis)].filter((l) => l.isConnected);
    if (!lis.length) return;
    undoStack.push({ label, items: lis.map((el) => ({ el, parent: el.parentNode, next: el.nextSibling })) });
    lis.forEach((el) => el.remove());
    selected.clear();
    refreshUI();
    toast(`${label} — ${lis.length} message${lis.length > 1 ? 's' : ''} removed (Ctrl/⌘+Z to undo)`);
  }
  function undo() {
    const op = undoStack.pop();
    if (!op) return toast('Nothing to undo');
    if (op.native) {
      const wasEditing = editing();
      if (!wasEditing) setEditable(true); // the browser only undoes inside editable content
      const ok = document.execCommand('undo');
      if (!wasEditing) setEditable(false);
      lastNative = { type: '', t: 0 };
      if (editing()) buildControls();
      refreshUI(false);
      return toast(ok ? 'Undid text edit' : 'Nothing to undo');
    }
    for (const it of [...op.items].reverse()) it.parent.insertBefore(it.el, it.next && it.next.parentNode === it.parent ? it.next : null);
    refreshUI();
    toast(`Restored: ${op.label}`);
  }
  const selected = new Set();

  /* ---------------------------------------------------------------- UI */
  const ui = document.createElement('div');
  ui.setAttribute('data-cs-ui', '');
  ui.className = 'cs-bar';
  const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  ui.innerHTML = `
    <div class="cs-bar-l">
      <span class="cs-logo" aria-hidden="true">◎</span>
      <div class="cs-title-wrap">
        <div class="cs-title" title="Click to rename" contenteditable="plaintext-only" spellcheck="false"></div>
        <div class="cs-sub"></div>
      </div>
    </div>
    <div class="cs-bar-r">
      <button type="button" class="cs-btn" data-act="toc" title="Jump to a turn">☰ <span>Turns</span></button>
      <button type="button" class="cs-btn" data-act="edit" aria-pressed="false" title="Edit: select any text or image and press Backspace, or use the buttons on each message (E)">✂︎ <span>Edit</span></button>
      <button type="button" class="cs-btn cs-danger" data-act="del-selected" hidden>Delete selected</button>
      <button type="button" class="cs-btn" data-act="undo" title="Undo (Ctrl/⌘+Z)" disabled>↶ <span>Undo</span></button>
      <button type="button" class="cs-btn" data-act="theme" title="Theme: system / light / dark">◐</button>
      <div class="cs-menu-wrap">
        <button type="button" class="cs-btn" data-act="md-menu" title="Export Markdown">⤓ <span>Markdown</span></button>
        <div class="cs-menu" hidden>
          <button type="button" data-act="md-zip">Markdown + images (.zip)<small>Best for Git: images saved next to the .md</small></button>
          <button type="button" data-act="md-file">Markdown only (.md)<small>Images linked to their online URLs</small></button>
          <label><input type="checkbox" data-opt="mermaid" checked> Convert flow diagrams to Mermaid</label>
        </div>
      </div>
      <button type="button" class="cs-btn cs-primary" data-act="save" title="Save as HTML (Ctrl/⌘+S)">Save HTML</button>
    </div>
    <div class="cs-toc" hidden></div>
    <div class="cs-toast" role="status" aria-live="polite"></div>`;
  if (HOST) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'cs-btn';
    close.dataset.act = 'close';
    close.title = 'Close and go back to ChatGPT';
    close.innerHTML = '✕ <span>Close</span>';
    $('.cs-bar-r', ui).append(close);
  }
  document.body.prepend(ui);
  document.body.classList.add('cs-has-bar');
  const titleEl = $('.cs-title', ui);
  titleEl.textContent = DATA.title || document.title;
  titleEl.addEventListener('input', () => (document.title = titleEl.textContent.trim() || 'Conversation'));
  titleEl.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), titleEl.blur()));
  const sub = $('.cs-sub', ui);
  const when = DATA.capturedAt ? new Date(DATA.capturedAt).toLocaleString() : '';
  sub.innerHTML = '';
  if (DATA.url) {
    const a = document.createElement('a');
    a.href = DATA.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'source';
    sub.append(a, document.createTextNode(` · saved ${when}`));
  } else sub.textContent = `saved ${when}`;

  let toastTimer;
  function toast(msg) {
    const t = $('.cs-toast', ui);
    t.textContent = msg;
    t.classList.add('cs-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('cs-show'), 2600);
  }

  // Extension: the editor opens before quizzes are recorded; the recordings (plus the styles, icons and images
  // they need) arrive from the page a bit later. Until then quizzes show their starting state.
  let quizzesPending = !!(HOST && DATA.quizzesPending);
  let quizzesArrived;
  const quizzesReady = new Promise((r) => (quizzesArrived = r));
  let pill = null;
  if (quizzesPending) {
    pill = document.createElement('div');
    pill.className = 'cs-quiz-pill';
    pill.setAttribute('data-cs-ui', '');
    pill.setAttribute('role', 'status');
    pill.textContent = 'Getting quizzes ready…';
    document.body.appendChild(pill);
  } else quizzesArrived();
  function applyQuizzes({ quizzes: list = [], css, sprite }) {
    DATA.quizzes = list;
    for (const q of list) {
      if (!q.P || q.error) continue;
      quizzes[q.id] = q;
      const root = $(`[data-cs-quiz="${q.id}"]`);
      if (root && !q.P[0]) {
        const c = root.cloneNode(true);
        c.removeAttribute('contenteditable');
        q.P[0] = c.outerHTML;
      }
    }
    if (css) document.getElementById('cs-chatgpt-css').textContent = css.replace(/<\/style/gi, '<\\/style');
    if (sprite) {
      const t = document.createElement('template');
      t.innerHTML = sprite;
      const svg = t.content.firstElementChild;
      if (svg) {
        [...svg.children].forEach((sym) => sym.id && document.getElementById(sym.id) && sym.remove());
        if (svg.children.length) document.body.prepend(svg);
      }
    }
    quizzesPending = false;
    pill?.remove();
    quizzesArrived();
  }
  if (HOST) {
    addEventListener('message', (e) => {
      if (e.source !== window.parent || !e.data) return;
      if (typeof e.data.csQuizProgress === 'string' && pill) pill.textContent = e.data.csQuizProgress;
      if (e.data.csQuizzes) applyQuizzes(e.data.csQuizzes);
    });
  }
  // Saving waits for the quiz recordings, so a saved file always has working quizzes.
  async function whenQuizzesReady() {
    if (!quizzesPending) return;
    toast('Finishing the quizzes first…');
    await quizzesReady;
  }

  // Per-turn controls (only rendered while editing).
  function previewOf(li) {
    const t = (li.dataset.messageRole === 'user' ? $('[data-user-message-copy]', li) || li : $('section, [data-assistant-markdown-root]', li) || li).innerText || '';
    return t.replace(/\s+/g, ' ').trim();
  }
  function buildControls() {
    $$('.cs-turn-ctl').forEach((e) => e.remove());
    if (!document.body.classList.contains('cs-editing')) return;
    for (const li of turns()) {
      const isUser = li.dataset.messageRole === 'user';
      const c = document.createElement('div');
      c.className = 'cs-turn-ctl';
      c.setAttribute('data-cs-ui', '');
      c.setAttribute('contenteditable', 'false');
      c.innerHTML = `
        <label class="cs-chk" title="Select"><input type="checkbox"> <span>${isUser ? 'You' : 'ChatGPT'}</span></label>
        <button type="button" data-act="del-pair" title="Delete this question and its answer">Delete Q&amp;A</button>
        <button type="button" data-act="del-one" title="Delete only this message">Delete ${isUser ? 'question' : 'answer'}</button>`;
      const cb = $('input', c);
      cb.checked = selected.has(li);
      cb.addEventListener('change', () => {
        cb.checked ? selected.add(li) : selected.delete(li);
        li.classList.toggle('cs-selected', cb.checked);
        refreshUI(false);
      });
      $('[data-act="del-pair"]', c).addEventListener('click', () => removeTurns(pairOf(li), 'Deleted Q&A'));
      $('[data-act="del-one"]', c).addEventListener('click', () => removeTurns([li], isUser ? 'Deleted question' : 'Deleted answer'));
      li.prepend(c);
      li.classList.toggle('cs-selected', selected.has(li));
    }
  }
  function refreshUI(rebuild = true) {
    if (rebuild) buildControls();
    $('[data-act="undo"]', ui).disabled = !undoStack.length;
    const ds = $('[data-act="del-selected"]', ui);
    ds.hidden = !selected.size;
    ds.textContent = `Delete selected (${selected.size})`;
    const n = turns().length;
    $('[data-act="toc"] span', ui).textContent = `Turns (${n})`;
    if (!$('.cs-toc', ui).hidden) buildToc();
    buildRail();
  }
  function buildToc() {
    const box = $('.cs-toc', ui);
    box.innerHTML = '';
    turns().forEach((li, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = li.dataset.messageRole === 'user' ? 'cs-toc-user' : 'cs-toc-bot';
      b.textContent = `${li.dataset.messageRole === 'user' ? 'You' : 'ChatGPT'} — ${short(previewOf(li), 90)}`;
      b.addEventListener('click', () => {
        li.scrollIntoView({ behavior: 'smooth', block: 'start' });
        box.hidden = true;
      });
      box.appendChild(b);
    });
  }

  // Right-side question rail (like ChatGPT's): one dash per question; hover to read them, click to jump.
  const rail = document.createElement('nav');
  rail.className = 'cs-rail';
  rail.setAttribute('data-cs-ui', '');
  rail.setAttribute('aria-label', 'Jump to question');
  document.body.appendChild(rail);
  const questions = () => turns().filter((li) => li.dataset.messageRole === 'user');
  function jumpTo(li) {
    li.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function buildRail() {
    const qs = questions();
    rail.replaceChildren();
    rail.hidden = qs.length < 2;
    qs.forEach((li, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cs-rail-item';
      const text = short(previewOf(li) || '(attachment)', 80);
      b.setAttribute('aria-label', `Question ${i + 1}: ${text}`);
      const t = document.createElement('span');
      t.className = 'cs-rail-text';
      t.textContent = text;
      const d = document.createElement('span');
      d.className = 'cs-rail-dash';
      b.append(t, d);
      b.addEventListener('click', () => jumpTo(li));
      rail.appendChild(b);
    });
    markActiveQuestion();
  }
  // Highlight the question whose turn you're currently reading.
  function markActiveQuestion() {
    const qs = questions();
    const line = 56 + innerHeight * 0.25;
    let active = 0;
    qs.forEach((li, i) => li.getBoundingClientRect().top <= line && (active = i));
    [...rail.children].forEach((b, i) => {
      b.classList.toggle('cs-active', i === active);
      i === active ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current');
    });
  }
  let railTick = 0;
  addEventListener('scroll', () => railTick || (railTick = requestAnimationFrame(() => ((railTick = 0), markActiveQuestion()))), { passive: true });
  addEventListener('resize', markActiveQuestion);

  // Theme: system → light → dark
  const THEMES = ['system', 'light', 'dark'];
  let theme = null;
  try {
    theme = localStorage.getItem('cs-theme');
  } catch {}
  // In the extension (sandboxed frame, no storage) start in the theme ChatGPT itself is showing, so nothing flashes.
  if (!THEMES.includes(theme)) theme = HOST && THEMES.includes(DATA.theme) ? DATA.theme : 'system';
  // Logged-in ChatGPT switches palettes with a dark/light class on <html>; keep it in step with the chosen theme.
  // The class can also sit on <body> or a wrapper of the thread, so every such host follows the chosen theme.
  const isThemeHost = (e) => /(^|\s)(dark|light)(\s|$)/.test(e.className) &&
    (e === document.documentElement || e === document.body || !!e.querySelector('[data-message-role]'));
  const themeHosts = [...document.querySelectorAll('.dark, .light')].filter(isThemeHost);
  if (isThemeHost(document.documentElement) && !themeHosts.includes(document.documentElement)) themeHosts.push(document.documentElement);
  // Logged-in ChatGPT (late 2026) defines each palette as plain values on [data-theme="light|dark"] elements and
  // stamps every answer with the theme it was drawn in, so <html> and every stamp follow the chosen theme.
  const dataThemeHosts = [document.documentElement, ...document.querySelectorAll('body [data-theme]:not([data-cs-ui] *)')];
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  // ChatGPT's CSS may also switch palettes with @media (prefers-color-scheme), which follows the OS, not our
  // theme button. For an explicit Light/Dark choice those rules are forced on or off (CSSOM only: the <style>
  // text, and so the saved file, keeps the original rules).
  const schemeRules = [];
  for (const s of document.styleSheets) {
    if (s.ownerNode?.id === 'cs-editor-css') continue;
    const walk = (rules) => {
      for (const r of rules) {
        if (r.media && /prefers-color-scheme/.test(r.media.mediaText)) schemeRules.push([r, r.media.mediaText]);
        if (r.cssRules) walk(r.cssRules);
      }
    };
    try { walk(s.cssRules); } catch {}
  }
  function syncThemeClass() {
    const dark = theme === 'dark' || (theme === 'system' && systemDark.matches);
    for (const e of themeHosts) {
      e.classList.toggle('dark', dark);
      e.classList.toggle('light', !dark);
    }
    for (const e of dataThemeHosts) e.setAttribute('data-theme', dark ? 'dark' : 'light');
    for (const [r, text] of schemeRules) {
      const t = theme === 'system' ? text : text.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/g, (_, s) => ((s === 'dark') === dark ? '(min-width: 0px)' : '(max-width: -1px)'));
      r.media.mediaText = t;
    }
  }
  systemDark.addEventListener?.('change', () => applyTheme());
  // Safety net, whatever theming trick a ChatGPT page uses (theme classes, OS media rules, colours its runtime
  // wrote inline for the theme it was captured in…): after every theme change, any transcript text that is
  // nearly invisible on its real background gets its lightness mirrored (light grey → dark grey, white → near
  // black), which keeps ChatGPT's text hierarchy. Overrides live in an editor-only stylesheet + data-cs-c
  // markers, both removed when saving.
  const contrastSheet = document.createElement('style');
  contrastSheet.setAttribute('data-cs-ui', '');
  document.head.appendChild(contrastSheet);
  const rgba = (c) => {
    const m = (c || '').match(/[\d.]+/g);
    if (!m || m.length < 3) return null;
    const v = m.map(Number);
    if (/^color\(srgb/.test(c)) return [v[0] * 255, v[1] * 255, v[2] * 255, v.length > 3 ? v[3] : 1];
    return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
  };
  const relLum = ([r, g, b]) => {
    const f = (x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [relLum(a), relLum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const blend = (fg, bg) => [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
  function mirrorLightness([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    }
    const L = 1 - l, C = (1 - Math.abs(2 * L - 1)) * s, X = C * (1 - Math.abs(((h % 6) + 6) % 6 % 2 - 1)), m = L - C / 2;
    const [a, bb, c] = [[C, X, 0], [X, C, 0], [0, C, X], [0, X, C], [X, 0, C], [C, 0, X]][Math.floor(((h % 6) + 6) % 6) % 6];
    return [a + m, bb + m, c + m].map((v) => Math.round(v * 255));
  }
  function bgOf(el, fallback) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const c = rgba(cs.backgroundColor);
      if (c && c[3] > 0.5) return c;
      if (cs.backgroundImage !== 'none' && e !== document.body && e !== document.documentElement) return null; // text over a picture: can't judge
    }
    return fallback;
  }
  function fixContrast() {
    const ol = document.querySelector(TRANSCRIPT);
    if (!ol) return;
    contrastSheet.textContent = '';
    document.querySelectorAll('[data-cs-c]').forEach((e) => e.removeAttribute('data-cs-c'));
    // With no page background at all (logged-in ChatGPT) the browser canvas shows through; its colour follows the
    // page's colour scheme, so resolve the Canvas system colour instead of assuming white.
    const canvas = () => {
      const probe = document.createElement('div');
      probe.setAttribute('data-cs-ui', '');
      probe.style.cssText = 'position:absolute;width:0;height:0;background:Canvas';
      document.documentElement.appendChild(probe);
      const c = rgba(getComputedStyle(probe).backgroundColor);
      probe.remove();
      return c && c[3] > 0.5 ? c : [255, 255, 255, 1];
    };
    const page = bgOf(document.body, null) || bgOf(document.documentElement, null) || canvas();
    const rules = new Map();
    for (const el of ol.querySelectorAll('*')) {
      if (el.closest('svg')) continue;
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const fg = rgba(cs.color);
      if (!fg || fg[3] === 0) continue;
      const bg = bgOf(el, page);
      if (!bg) continue;
      const solid = blend(fg, bg);
      if (ratio(solid, bg) >= 2.2) continue;
      let fix = mirrorLightness(solid);
      if (ratio(fix, bg) < 3) fix = relLum(bg) > 0.4 ? [13, 13, 13] : [236, 236, 236];
      const color = `rgb(${fix.join(', ')})`;
      if (!rules.has(color)) rules.set(color, rules.size);
      el.setAttribute('data-cs-c', rules.get(color));
    }
    contrastSheet.textContent = [...rules].map(([c, i]) => `[data-cs-c="${i}"]{color:${c} !important}`).join('\n');
  }
  function applyTheme() {
    // Switch without animations: ChatGPT fades some backgrounds (e.g. citation chips), and the readability check
    // must see the final colours, not the middle of a fade.
    const still = document.createElement('style');
    still.setAttribute('data-cs-ui', '');
    still.textContent = '*, *::before, *::after { transition: none !important; }';
    document.head.appendChild(still);
    document.documentElement.dataset.csTheme = theme;
    syncThemeClass();
    void document.documentElement.offsetHeight;
    fixContrast();
    still.remove();
    $('[data-act="theme"]', ui).title = `Theme: ${theme} (click to change)`;
  }
  applyTheme();
  addEventListener('load', fixContrast, { once: true }); // fonts/CSS that finished late

  ui.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act !== 'md-menu' && !e.target.closest('.cs-menu')) $('.cs-menu', ui).hidden = true;
    if (act === 'edit') {
      const on = !document.body.classList.contains('cs-editing');
      document.body.classList.toggle('cs-editing', on);
      b.setAttribute('aria-pressed', String(on));
      setEditable(on);
      if (!on) {
        selected.clear();
        $$('.cs-selected').forEach((l) => l.classList.remove('cs-selected'));
        getSelection().removeAllRanges();
      }
      refreshUI();
      toast(on ? 'Editing: select text or click an image, then press Backspace. Click Edit again when done.' : 'Editing off');
    } else if (act === 'undo') undo();
    else if (act === 'del-selected') removeTurns([...selected], 'Deleted selection');
    else if (act === 'theme') {
      theme = THEMES[(THEMES.indexOf(theme) + 1) % 3];
      try {
        localStorage.setItem('cs-theme', theme);
      } catch {}
      applyTheme();
      toast(`Theme: ${theme}`);
    } else if (act === 'toc') {
      const box = $('.cs-toc', ui);
      box.hidden = !box.hidden;
      if (!box.hidden) buildToc();
    } else if (act === 'md-menu') {
      const m = $('.cs-menu', ui);
      m.hidden = !m.hidden;
    } else if (act === 'md-zip' || act === 'md-file') {
      $('.cs-menu', ui).hidden = true;
      await whenQuizzesReady();
      const mermaid = $('[data-opt="mermaid"]', ui).checked;
      const res = exportMarkdown({ assets: act === 'md-zip', mermaid });
      if (act === 'md-zip') {
        const files = [{ name: `${res.slug}.md`, data: new TextEncoder().encode(res.md) }, ...res.assets.map((a) => ({ name: a.name, data: a.bytes }))];
        await download(new Blob([zip(files)], { type: 'application/zip' }), `${res.slug}.zip`);
      } else await download(new Blob([res.md], { type: 'text/markdown' }), `${res.slug}.md`);
      if (!HOST) toast('Markdown exported');
    } else if (act === 'save') saveHTML();
    else if (act === 'close') hostCall({ type: 'close' });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cs-menu-wrap')) $('.cs-menu', ui).hidden = true;
    if (!e.target.closest('.cs-toc') && !e.target.closest('[data-act="toc"]')) $('.cs-toc', ui).hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const typing = e.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])');
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveHTML();
    } else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey && !e.altKey && !(typing && !e.target.closest(TRANSCRIPT))) {
      // Ctrl/⌘+Z walks our shared history (text edits and deleted turns); fields in the toolbar keep native undo.
      e.preventDefault();
      undo();
    } else if (e.key.toLowerCase() === 'e' && !mod && !typing) $('[data-act="edit"]', ui).click();
  });
  refreshUI();

  /* ---------------------------------------------------------------- save */
  const slugify = (s) =>
    (s || 'conversation')
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, '-')
      .slice(0, 80) || 'conversation';
  const safeJSON = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  function buildSavedHTML() {
    const doc = document.documentElement.cloneNode(true);
    doc.querySelectorAll('[data-cs-ui]').forEach((e) => e.remove());
    doc.querySelectorAll('.cs-selected').forEach((e) => e.classList.remove('cs-selected'));
    doc.querySelectorAll('[data-cs-c]').forEach((e) => e.removeAttribute('data-cs-c'));
    const ol = doc.querySelector(TRANSCRIPT);
    if (ol) ['contenteditable', 'spellcheck'].forEach((a) => ol.removeAttribute(a));
    doc.querySelectorAll('[data-cs-quiz][contenteditable]').forEach((q) => q.removeAttribute('contenteditable'));
    // Drop turns the user emptied completely.
    doc.querySelectorAll(`${TRANSCRIPT} > li`).forEach((li) => !li.textContent.trim() && !li.querySelector('img, svg, [data-cs-quiz]') && li.remove());
    const body = doc.querySelector('body');
    body.classList.remove('cs-editing', 'cs-has-bar');
    doc.style.removeProperty('color-scheme');
    if (!doc.getAttribute('style')) doc.removeAttribute('style');
    doc.removeAttribute('data-cs-theme');
    for (const r of doc.querySelectorAll('[data-cs-quiz]')) {
      const q = quizzes[r.dataset.csQuiz];
      if (q && q.P[0]) r.replaceWith(parse(q.P[0]));
    }
    const keep = new Set([...doc.querySelectorAll('[data-cs-quiz]')].map((r) => r.dataset.csQuiz));
    const title = titleEl.textContent.trim() || DATA.title;
    const { host, quizzesPending, ...base } = DATA; // a saved file is standalone, never in host mode
    const data = {
      ...base,
      title,
      editedAt: new Date().toISOString(),
      quizzes: (DATA.quizzes || []).filter((q) => keep.has(q.id)).map(({ _ind, ...q }) => ({ ...q, P: q.P ? [null, ...q.P.slice(1)] : q.P })),
    };
    doc.querySelector('#cs-data').textContent = safeJSON(data);
    doc.querySelector('title').textContent = title;
    return { html: '<!DOCTYPE html>\n' + doc.outerHTML, title };
  }
  async function saveHTML() {
    await whenQuizzesReady();
    const { html, title } = buildSavedHTML();
    const name = `${slugify(title)}.html`;
    const blob = new Blob([html], { type: 'text/html' });
    if (HOST) return hostSave(blob, name);
    if (window.showSaveFilePicker) {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'HTML file', accept: { 'text/html': ['.html'] } }] });
        const w = await h.createWritable();
        await w.write(blob);
        await w.close();
        return toast(`Saved ${h.name}`);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    download(blob, name);
    toast(`Downloaded ${name}`);
  }
  async function hostSave(blob, name) {
    toast(`Choose where to save ${name}…`);
    const r = await hostCall({ type: 'save', name, blob });
    if (r.ok) toast(`Saved ${r.filename || name} — going back to ChatGPT…`);
    else toast(r.canceled ? 'Save cancelled' : `Save failed: ${r.error || 'unknown error'}`);
    return r;
  }
  function download(blob, name) {
    if (HOST) return hostSave(blob, name);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
  }

  /* ------------------------------------------------------------ markdown */
  function exportMarkdown({ assets = true, mermaid = true } = {}) {
    const title = titleEl.textContent.trim() || DATA.title || 'Conversation';
    const slug = slugify(title);
    const files = [];
    const seen = new Map();
    const imgRef = (img) => {
      const src = img.getAttribute('src') || '';
      const orig = img.getAttribute('data-cs-src') || src;
      if (!assets || !src.startsWith('data:')) return orig.startsWith('data:') ? '' : orig;
      if (seen.has(src)) return seen.get(src);
      const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(src);
      if (!m) return orig;
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' }[m[1]] || 'bin';
      const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const name = `${slug}-assets/image-${String(files.length + 1).padStart(2, '0')}.${ext}`;
      files.push({ name, bytes });
      const ref = `./${name}`;
      seen.set(src, ref);
      return ref;
    };
    const out = [`# ${title}`, ''];
    const meta = [];
    if (DATA.url) meta.push(`Source: <${DATA.url}>`);
    if (DATA.capturedAt) meta.push(`Saved: ${DATA.capturedAt.slice(0, 10)}`);
    if (meta.length) out.push(`> ${meta.join(' · ')}`, '');
    for (const li of turns()) {
      if (li.dataset.messageRole === 'user') {
        out.push('---', '', '### 🧑 You', '');
        for (const a of $$('[data-user-file-attachments] [role="listitem"]', li)) out.push(`> 📎 *${a.innerText.trim()}*`, '>');
        const text = ($('[data-user-message-copy]', li) || $('[data-user-message-bubble]', li) || li).innerText.trim();
        out.push(...text.split('\n').map((l) => `> ${l}`), '');
        for (const img of $$('img', li)) out.push(`![${alt(img)}](${imgRef(img)})`, '');
      } else {
        out.push('### 🤖 ChatGPT', '');
        const root = $('section[aria-label="DIL content"]', li) || $('[data-assistant-markdown-root]', li) || li;
        out.push(blocksToMd(root, { imgRef, mermaid }).trim(), '');
      }
    }
    const md = out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    return { md, slug, assets: files };
  }
  const alt = (img) => (img.getAttribute('alt') || 'image').replace(/[\[\]\n]/g, ' ').slice(0, 120);

  function blocksToMd(root, ctx) {
    const isBold = (el) => {
      const w = getComputedStyle(el).fontWeight;
      return w === 'bold' || parseInt(w, 10) >= 600;
    };
    const isItalic = (el) => getComputedStyle(el).fontStyle === 'italic';
    const esc = (s) => s.replace(/([\\`*_])/g, '\\$1').replace(/</g, '&lt;');
    const comp = (el) => el.getAttribute && el.getAttribute('data-d-component');
    const hidden = (el) => el.hidden || el.getAttribute('aria-hidden') === 'true' && !el.querySelector('img') || getComputedStyle(el).display === 'none';

    // Inline markdown for all children of `node`. Bold/italic come from computed styles,
    // because DIL renders <bold> as a styled <span>, not <strong>.
    function inline(node, parentBold = false, parentItalic = false) {
      let s = '';
      for (const n of node.childNodes) s += inlineOne(n, parentBold, parentItalic);
      return s;
    }
    function inlineOne(n, parentBold = false, parentItalic = false) {
      if (n.nodeType === 3) return esc(n.data.replace(/\s+/g, ' '));
      if (n.nodeType !== 1 || hidden(n) || n.matches('button, [data-cs-ui]')) return '';
      const tag = n.tagName;
      if (tag === 'BR') return '<br>';
      if (tag === 'CODE') return '`' + n.textContent.replace(/`/g, 'ˋ') + '`';
      if (tag === 'A') {
        const t = inline(n, parentBold, parentItalic).trim() || n.getAttribute('href');
        return `[${t}](${n.getAttribute('href')})`;
      }
      if (tag === 'IMG') return `![${alt(n)}](${ctx.imgRef(n)})`;
      if (comp(n) === 'badge') return ' `' + n.innerText.trim() + '` ';
      if (comp(n) === 'icon' || tag === 'svg') return '';
      const b = !parentBold && isBold(n);
      const i = !parentItalic && isItalic(n);
      let inner = inline(n, parentBold || b, parentItalic || i);
      if (!inner.trim()) return inner;
      const lead = inner.match(/^\s*/)[0];
      const trail = inner.match(/\s*$/)[0];
      inner = inner.trim();
      if (b) inner = `**${inner}**`;
      if (i) inner = `*${inner}*`;
      return lead + inner + trail;
    }

    const indent = (text, pad) => text.split('\n').map((l) => (l ? pad + l : l)).join('\n');
    const quote = (text) => text.trim().split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
    const BLOCK_TAGS = /^(P|H[1-6]|UL|OL|LI|TABLE|PRE|BLOCKQUOTE|DIV|SECTION|FIELDSET|FIGURE)$/;
    const hasBlock = (el) => [...el.children].some((c) => BLOCK_TAGS.test(c.tagName) || comp(c) === 'image');
    const isArrow = (el) => {
      const ic = el.matches('svg[data-icon-name]') ? el : null;
      const name = ic ? ic.getAttribute('data-icon-name') : null;
      if (name && /^arrow-(down|right|up|left)/.test(name)) return name;
      if (el.children.length === 1 && el.textContent.trim() === '') return isArrow(el.children[0]);
      return null;
    };
    const visualBox = (el) => {
      const cs = getComputedStyle(el);
      const bg = cs.backgroundColor;
      const hasBg = bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg);
      return parseFloat(cs.borderTopWidth) > 0 || hasBg;
    };
    const headingLevel = (el) => {
      const t = el.tagName;
      if (/^H[1-6]$/.test(t)) return Math.min(6, parseInt(t[1], 10) + 1);
      return 4;
    };

    function table(el) {
      const rows = $$('tr', el).map((tr) => $$(':scope > th, :scope > td', tr).map((c) => cellMd(c).replace(/\|/g, '\\|').replace(/\n+/g, '<br>')));
      if (!rows.length) return '';
      const w = Math.max(...rows.map((r) => r.length));
      rows.forEach((r) => {
        while (r.length < w) r.push('');
      });
      const head = rows[0].map((h) => h.replace(/^\*\*(.*)\*\*$/, '$1')); // header cells are bold anyway
      const lines = [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.slice(1).map((r) => `| ${r.join(' | ')} |`)];
      return lines.join('\n');
    }
    // Table cells may hold several paragraphs / list items: join them with <br>.
    function cellMd(cell) {
      const parts = $$('p, li', cell).filter((p) => !p.closest('li') || p.tagName === 'LI');
      const md = parts.length > 1 ? parts.map((p) => (p.tagName === 'LI' ? '• ' : '') + inline(p).trim()) : [inline(cell).trim()];
      return md.filter(Boolean).join('<br>');
    }

    function quizMd(root) {
      const q = quizzes[root.dataset.csQuiz];
      const fresh = q && q.P[0] ? parse(q.P[0]) : root.cloneNode(true);
      const lines = [];
      const units = unitsOf(fresh);
      // Header text: anything in the quiz box that is not a question unit, a button, or an "x/y answered" badge.
      const headBits = [];
      for (const c of q && q.n > 1 ? fresh.children : []) {
        if (units.some((u) => c === u || c.contains(u))) continue;
        if (c.matches('button, [data-d-component="divider"]') || $('button', c)) continue;
        const t = c.cloneNode(true);
        $$('[data-d-component="badge"]', t).forEach((b) => b.remove());
        const txt = t.textContent.replace(/\s+/g, ' ').trim();
        if (txt) headBits.push(`**${esc(txt)}**`);
      }
      if (headBits.length) lines.push(headBits.join(' '), '');
      groupsOf(fresh).forEach((g, i) => {
        const question = q ? q.questions[i] : '';
        if (question) lines.push(`**${esc(question.replace(/\s+/g, ' '))}**`, '');
        const opts = q ? q.options[i] : radiosOf(g).map((r) => r.innerText.trim());
        opts.forEach((o) => lines.push(`- [ ] ${esc(o)}`));
        lines.push('');
        const ci = q ? q.correct[i].findIndex((v) => v === true) : -1;
        if (ci >= 0) {
          const fb = (q.feedback[i][ci] || '').split('\n').map((s) => s.trim()).filter((s) => s && !/^correct!?$/i.test(s));
          lines.push('<details><summary>Show answer</summary>', '', `✅ **${esc(opts[ci])}**`, '');
          if (fb.length) lines.push(...fb.map(esc), '');
          lines.push('</details>', '');
        }
      });
      return lines.join('\n');
    }

    // Readable text colour for a hex fill (WCAG relative luminance).
    function textOn(hex) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? '#111' : '#fff';
    }
    function flowToMermaid(container) {
      const kids = [...container.children].filter((c) => !hidden(c));
      const arrowCount = kids.filter((k) => isArrow(k) || (k.firstElementChild && isArrow(k.firstElementChild))).length;
      const boxes = kids.filter((k) => !isArrow(k) && /^(box|row|grid)$/.test(comp(k) || ''));
      if (!arrowCount || boxes.length < 2) return null;
      let dir = 'TD';
      const nodes = [];
      const edges = [];
      const before = [];
      const after = [];
      let pendingArrow = false;
      const label = (el) => {
        const lines = el.innerText.split('\n').map((s) => s.trim()).filter(Boolean);
        if (lines.length > 1 && lines[0].length <= 3) lines.splice(0, 2, `${lines[0]} · ${lines[1]}`); // "8 · Triton Language"
        return lines
          .join('<br/>')
          .replace(/"/g, '#quot;')
          .replace(/<(?!br\/>)/g, '#lt;')
          .replace(/(?<!<br\/)>/g, '#gt;')
          .slice(0, 240);
      };
      const fill = (el) => {
        for (const e of [el, ...$$('*', el)]) {
          const bg = getComputedStyle(e).backgroundColor;
          const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(bg);
          if (!m) continue;
          const a = m[4] === undefined ? 1 : parseFloat(m[4]);
          if (a < 0.05) continue;
          const [r, g, b] = [m[1], m[2], m[3]].map(Number);
          if (Math.max(r, g, b) - Math.min(r, g, b) < 12) continue; // skip greys
          const mix = (c) => Math.round(c * a + 255 * (1 - a));
          return '#' + [mix(r), mix(g), mix(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
        }
        return null;
      };
      const addNode = (el) => {
        const id = `n${nodes.length + 1}`;
        if (nodes.length) edges.push(pendingArrow ? `  ${nodes[nodes.length - 1].id} --> ${id}` : `  ${nodes[nodes.length - 1].id} ~~~ ${id}`);
        nodes.push({ id, label: label(el), fill: fill(el) });
        pendingArrow = false;
      };
      for (const k of kids) {
        const arrow = isArrow(k);
        if (arrow) {
          if (/right|left/.test(arrow)) dir = 'LR';
          pendingArrow = true;
          continue;
        }
        const first = k.firstElementChild && isArrow(k.firstElementChild);
        if (first && k.children.length > 1) {
          pendingArrow = true;
          [...k.children].slice(1).forEach((c) => addNode(c));
          continue;
        }
        if (/^(box|row|grid)$/.test(comp(k) || '')) addNode(k);
        else if (!nodes.length) before.push(k);
        else after.push(k);
      }
      if (nodes.length < 2) return null;
      const body = [
        '```mermaid',
        `flowchart ${dir}`,
        ...nodes.map((n) => `  ${n.id}["${n.label}"]`),
        ...edges,
        ...nodes.filter((n) => n.fill).map((n) => `  style ${n.id} fill:${n.fill},stroke:#8884,color:${textOn(n.fill)}`),
        '```',
      ].join('\n');
      return [...before.map((b) => block(b)), body, ...after.map((a) => block(a))].filter(Boolean).join('\n\n');
    }

    function list(el, depth) {
      const ordered = el.tagName === 'OL';
      let n = parseInt(el.getAttribute('start') || '1', 10);
      const items = [];
      for (const li of el.children) {
        if (li.tagName !== 'LI') continue;
        const marker = ordered ? `${n++}. ` : '- ';
        const body = children(li, depth + 1).trim() || inline(li).trim();
        items.push(marker + indent(body, ' '.repeat(marker.length)).trimStart());
      }
      return items.join('\n');
    }

    function children(el, depth = 0) {
      const parts = [];
      let inl = '';
      const flush = () => {
        if (inl.trim()) parts.push(inl.trim());
        inl = '';
      };
      for (const n of el.childNodes) {
        if (n.nodeType === 3) {
          inl += esc(n.data.replace(/\s+/g, ' '));
          continue;
        }
        if (n.nodeType !== 1) continue;
        const isBlockish = BLOCK_TAGS.test(n.tagName) || comp(n) === 'image' || comp(n) === 'divider' || n.hasAttribute('data-cs-quiz') || hasBlock(n);
        if (!isBlockish) {
          if (n.matches('button, [data-cs-ui]') || hidden(n)) continue;
          if (comp(n) === 'icon' || n.tagName === 'svg') continue;
          if (comp(n) === 'badge') {
            inl += ' `' + n.innerText.trim() + '` ';
            continue;
          }
          inl += inlineOne(n);
          continue;
        }
        flush();
        const md = block(n, depth);
        if (md && md.trim()) parts.push(md);
      }
      flush();
      return parts.join('\n\n');
    }

    function block(el, depth = 0) {
      if (el.nodeType !== 1 || el.matches('[data-cs-ui], button, script, style, [data-assistant-reasoning-summary]') || hidden(el)) return '';
      const c = comp(el);
      const tag = el.tagName;
      if (el.hasAttribute('data-cs-quiz')) return quizMd(el);
      if (/^H[1-6]$/.test(tag) || c === 'title') return `${'#'.repeat(headingLevel(el))} ${inline(el, true).trim()}`;
      if (tag === 'P') return inline(el).trim();
      if (tag === 'PRE') {
        const code = $('code', el) || el;
        const lang = code.getAttribute('data-code-language') || '';
        const text = code.innerText.replace(/\n$/, '');
        const fence = text.includes('```') ? '````' : '```';
        return `${fence}${lang}\n${text}\n${fence}`;
      }
      if (tag === 'UL' || tag === 'OL') return list(el, depth);
      if (tag === 'BLOCKQUOTE') return quote(children(el, depth));
      if (tag === 'TABLE') return table(el);
      if (c === 'table') return table(el);
      if (c === 'divider') return '---';
      if (c === 'image' || tag === 'IMG') {
        const imgs = tag === 'IMG' ? [el] : $$('img', el);
        return imgs.map((i) => `![${alt(i)}](${ctx.imgRef(i)})`).join('\n');
      }
      // A code-block widget: one <pre> plus a small header (language label + copy button).
      const pres = $$('pre', el);
      if (pres.length === 1 && el.innerText.length - pres[0].innerText.length < 60 && !$('p, h1, h2, h3, li, table', el)) return block(pres[0], depth);
      if (ctx.mermaid) {
        const m = flowToMermaid(el);
        if (m) return m;
      }
      const inner = children(el, depth);
      const onlyImages = /^(\s*!\[[^\]]*\]\([^)]*\)\s*)+$/.test(inner);
      if (c === 'box' && visualBox(el) && depth < 3 && inner.trim() && !onlyImages) return quote(inner);
      return inner;
    }

    return children(root);
  }

  /* -------------------------------------------------------------- zip (store) */
  function crc32(buf) {
    let c,
      crc = 0xffffffff;
    const T = (crc32.T ||= Array.from({ length: 256 }, (_, n) => {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    }));
    for (let i = 0; i < buf.length; i++) crc = T[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function zip(files) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 0x0800, true);
      h.setUint16(10, dosTime, true);
      h.setUint16(12, dosDate, true);
      h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true);
      h.setUint32(22, data.length, true);
      h.setUint16(26, name.length, true);
      chunks.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true);
      c.setUint16(12, dosTime, true);
      c.setUint16(14, dosDate, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true);
      c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, files.length, true);
    e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true);
    e.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(e.buffer)]);
  }

  // Exposed for the CLI (--md / tests) and for power users in DevTools.
  window.__csBuildHTML = () => buildSavedHTML().html;
  window.__csExportZipBase64 = async () => {
    const r = exportMarkdown({ assets: true, mermaid: true });
    const blob = zip([{ name: `${r.slug}.md`, data: new TextEncoder().encode(r.md) }, ...r.assets.map((a) => ({ name: a.name, data: a.bytes }))]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  window.__csExportMarkdown = (opts) => {
    const r = exportMarkdown(opts);
    return { md: r.md, slug: r.slug, assets: r.assets.map((a) => ({ name: a.name, base64: btoa(Array.from(a.bytes, (b) => String.fromCharCode(b)).join('')) })) };
  };
})();
