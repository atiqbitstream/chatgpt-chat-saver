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
  const settle = (root, { first = 2500, quiet = 250 } = {}) =>
    new Promise((resolve) => {
      const s0 = performance.now();
      let firstAt = null;
      let timer = setTimeout(done, first);
      const mo = new MutationObserver(() => {
        if (firstAt === null) firstAt = performance.now() - s0;
        clearTimeout(timer);
        timer = setTimeout(done, quiet);
      });
      function done() {
        mo.disconnect();
        if (opts.settleStats) opts.settleStats.push({ firstAt, total: performance.now() - s0, first });
        resolve();
      }
      mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    });

  // ---------- find the conversation: ChatGPT serves two different page layouts ----------
  //  "octane"  share links / logged out:  ol[data-conversation-transcript] > li[data-message-role]
  //  "app"     the full app when logged in (your chats AND share links): turns holding [data-message-author-role]
  function findTurns() {
    const ol = document.querySelector('ol[data-conversation-transcript]');
    if (ol && ol.querySelector(':scope > li')) {
      const turns = [...ol.querySelectorAll(':scope > li')].map((el) => ({ el, role: el.dataset.messageRole === 'user' ? 'user' : 'assistant', id: el.id }));
      return { kind: 'octane', ol, turns };
    }
    const msgs = [...document.querySelectorAll('[data-message-author-role]')].filter((m) => !m.parentElement || !m.parentElement.closest('[data-message-author-role]'));
    if (!msgs.length) return null;
    const turns = [];
    const seen = new Set();
    for (const m of msgs) {
      let el = m.closest('article, [data-testid^="conversation-turn"]') || m;
      // a turn container must never swallow both sides of the conversation
      if (el !== m && el.querySelector('[data-message-author-role="user"]') && el.querySelector('[data-message-author-role]:not([data-message-author-role="user"])')) el = m;
      if (seen.has(el)) continue;
      seen.add(el);
      turns.push({ el, role: m.getAttribute('data-message-author-role') === 'user' ? 'user' : 'assistant', id: m.getAttribute('data-message-id') || '' });
    }
    return { kind: 'app', turns };
  }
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

  progress('Finding the conversation…');
  const t0 = Date.now();
  const onChat = /\/(c|share)\/|\/g\/[^/]+\/c\//.test(location.pathname);
  let found;
  while (!(found = findTurns())) {
    if (Date.now() - t0 > (onChat ? 15000 : 1500)) {
      const err = new Error(onChat
        ? "This ChatGPT page layout wasn't recognised. Press “Copy details” and send them to the developer."
        : 'No conversation on this page. Open a ChatGPT conversation (or share link) and try again.');
      err.details = diagnose();
      throw err;
    }
    await sleep(100);
  }
  log('layout', found.kind, 'turns', found.turns.length);

  // ---------- wait until every answer has rendered and the page has gone quiet ----------
  // Share pages render answers (DIL programs) client-side after load; an already-open chat is usually ready.
  progress('Reading the conversation…');
  const answerLength = (t) => {
    if (found.kind === 'app') return (t.el.innerText || '').trim().length;
    const dil = t.el.querySelector('section[aria-label="DIL content"]');
    const root = t.el.querySelector('[data-assistant-markdown-root]');
    return dil ? dil.innerText.length : root && !root.querySelector('[data-assistant-reasoning-summary]') ? root.innerText.length : 0;
  };
  const streaming = () => !!document.querySelector('[data-testid="stop-button"], .result-streaming');
  const settled = () => found.kind === 'app' || document.documentElement.getAttribute('data-conversation-state-settled') === 'complete';
  let last = '', stableSince = Date.now();
  while (Date.now() - t0 < 120000) {
    if (found.kind === 'app') found = findTurns() || found; // the app can still be adding turns
    const lens = found.turns.filter((t) => t.role === 'assistant').map(answerLength);
    const sig = found.turns.length + ':' + lens.join(',');
    if (sig !== last) {
      last = sig;
      stableSince = Date.now();
      log('rendering answers', sig);
    }
    const quiet = Date.now() - stableSince;
    if (lens.every((n) => n > 0) && !streaming() && settled() && quiet > 300) break;
    if (quiet > 15000) break; // nothing is changing any more; take what we have
    await sleep(100);
  }
  const turns = found.turns;

  // ---------- cleaning ----------
  const DROP = [
    'script', 'template', 'audio', 'noscript', 'link',
    '[data-shared-content-notice]', '[data-conversation-after]', '[data-mobile-disclosure-thread-end]',
    '[data-message-actions]', '[data-message-intervention]', '[data-assistant-placeholder-slot]',
    '[data-conversation-stream-bootstrap]', '[data-thread-bottom-anchor]', '[data-slot="title-layout-content"]',
    '[data-mobile-scroll-to-bottom-threshold-anchor]', '[data-conversation-history-root]', '#ds-end',
    // full (logged-in) app: per-turn action bars, branch arrows, screen-reader "You said:" headings
    '[data-testid$="turn-action-button"]', '[aria-label="Edit message"]', '[aria-label="Previous response"]',
    '[aria-label="Next response"]', 'h5.sr-only', 'h6.sr-only',
  ].join(',');
  const DROP_ATTR = /^(data-octane|data-oai-tooltip|data-submit-message-animation-target|srcset|sizes|data-testid)$|^data-octane/;

  function clean(root) {
    root.querySelectorAll(DROP).forEach((e) => e.remove());
    const w = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    const comments = [];
    while (w.nextNode()) comments.push(w.currentNode);
    comments.forEach((c) => c.remove());
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const a of [...el.attributes]) if (DROP_ATTR.test(a.name) || /^on/i.test(a.name)) el.removeAttribute(a.name);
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

  // ---------- find quizzes (radio-groups that share a container with a DIL button) ----------
  const quizzes = [];
  for (const { el: li, id: messageId } of turns) {
    const byRoot = new Map();
    for (const g of li.querySelectorAll('[data-d-component="radio-group"]')) {
      let q = g.parentElement;
      while (q && q !== li && !q.querySelector('button[data-d-component="button"]')) q = q.parentElement;
      if (!q || q === li) continue;
      if (!byRoot.has(q)) byRoot.set(q, []);
      byRoot.get(q).push(g);
    }
    for (const [q] of byRoot) {
      const id = 'q' + quizzes.length;
      q.setAttribute('data-cs-quiz', id);
      quizzes.push({ id, root: q, messageId });
    }
  }
  log('quizzes found', quizzes.length);

  // ---------- snapshot the conversation BEFORE touching anything ----------
  let transcriptHTML;
  if (found.kind === 'octane') {
    const ol = found.ol;
    const main = ol.closest('main') || ol.parentElement;
    let wrapped = clean(main.cloneNode(true));
    for (let anc = main.parentElement; anc && anc !== document.body; anc = anc.parentElement) {
      const shell = anc.cloneNode(false);
      for (const a of [...shell.attributes]) if (DROP_ATTR.test(a.name) || a.name === 'id') shell.removeAttribute(a.name);
      shell.appendChild(wrapped);
      wrapped = shell;
    }
    transcriptHTML = wrapped.outerHTML;
  } else {
    // Full app: rebuild the same ol > li[data-message-role] structure the saved-file editor expects, around clean
    // copies of each turn. The app's scroll containers are left out (the saved page scrolls normally), and the CSS
    // variables they define (thread width, colours…) are copied onto the wrapper so the turns look the same.
    const main = document.createElement('main');
    main.setAttribute('data-cs-layout', 'app');
    const cs = getComputedStyle(turns[0].el.parentElement || document.body);
    for (let i = 0; i < cs.length; i++) if (cs[i].startsWith('--')) main.style.setProperty(cs[i], cs.getPropertyValue(cs[i]));
    main.style.setProperty('display', 'block');
    main.style.setProperty('padding', '8px 0 96px');
    const ol = document.createElement('ol');
    ol.setAttribute('data-conversation-transcript', '');
    ol.style.cssText = 'list-style:none;margin:0;padding:0';
    turns.forEach((t, i) => {
      const li = document.createElement('li');
      li.setAttribute('data-message-role', t.role);
      li.id = t.id ? 'turn-' + t.id : 'turn-' + i;
      const copy = clean(t.el.cloneNode(true));
      if (t.role === 'user') copy.querySelector('.whitespace-pre-wrap')?.setAttribute('data-user-message-copy', '');
      else copy.querySelector('.markdown')?.setAttribute('data-assistant-markdown-root', '');
      li.appendChild(copy);
      ol.appendChild(li);
    });
    main.appendChild(ol);
    transcriptHTML = main.outerHTML;
  }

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
    document.body.classList.forEach((c) => used.add(c));

    const stripFn = (sel) => sel.replace(/:(not|has|where|is)\((?:[^()]|\([^()]*\))*\)/g, '');
    const selectorUsed = (selText) =>
      selText.split(',').some((s) => (stripFn(s).match(/\.(-?[_a-zA-Z][\w-]*)/g) || []).every((c) => used.has(c.slice(1))));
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
    for (const sheet of document.styleSheets) {
      try {
        css += walkRules(sheet.cssRules);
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
    return { css, sprite, imageUrls: [...imageUrls], kept, dropped };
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
      return { quizzes, css: all.css, sprite: all.sprite, imageUrls: all.imageUrls };
    });
    return {
      ...page, css: base.css, sprite: base.sprite, imageUrls: base.imageUrls,
      quizzes: quizzes.map((q) => ({ id: q.id, messageId: q.messageId, pending: true })),
      quizzesPending: true, quizzesReady,
      stats: { layout: found.kind, messages: turns.length, quizzes: quizzes.length, cssKept: base.kept, cssDropped: base.dropped },
    };
  }

  await recordAll();
  progress('Collecting ChatGPT styles…');
  const { css, sprite, imageUrls, kept, dropped } = collect([transcriptHTML, ...quizHTML()]);
  return {
    ...page,
    css,
    sprite,
    quizzes,
    imageUrls,
    stats: { layout: found.kind, messages: turns.length, quizzes: quizzes.length, cssKept: kept, cssDropped: dropped },
  };
}
