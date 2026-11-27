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

  // Resolve once the subtree has changed and then gone quiet (DIL runs in a worker, so updates are async).
  const settle = (root, { first = 2500, quiet = 250 } = {}) =>
    new Promise((resolve) => {
      let timer = setTimeout(done, first);
      const mo = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(done, quiet);
      });
      function done() {
        mo.disconnect();
        resolve();
      }
      mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    });

  // ---------- wait for the transcript to be fully rendered ----------
  progress('Waiting for the conversation to finish rendering…');
  const t0 = Date.now();
  while (!document.querySelector('ol[data-conversation-transcript] > li')) {
    if (Date.now() - t0 > 45000) throw new Error('No conversation found on this page. Open a ChatGPT conversation (or share link) and try again.');
    await sleep(250);
  }
  while (document.documentElement.getAttribute('data-conversation-state-settled') !== 'complete' && Date.now() - t0 < 20000) await sleep(250);
  const ol = document.querySelector('ol[data-conversation-transcript]');
  // Assistant answers are DIL programs rendered client-side, one after another (can take 10s+).
  // Wait until every answer has rendered content and nothing has changed for a while.
  const answerLengths = () =>
    [...ol.querySelectorAll(':scope > li[data-message-role="assistant"]')].map((li) => {
      const dil = li.querySelector('section[aria-label="DIL content"]');
      const root = li.querySelector('[data-assistant-markdown-root]');
      return dil ? dil.innerText.length : root && !root.querySelector('[data-assistant-reasoning-summary]') ? root.innerText.length : 0;
    });
  let last = '', stableSince = Date.now();
  while (Date.now() - t0 < 120000) {
    const lens = answerLengths();
    const sig = lens.join(',');
    if (sig !== last) {
      last = sig;
      stableSince = Date.now();
      log('rendering answers', sig);
    }
    if (lens.every((n) => n > 0) && Date.now() - stableSince > 2500) break;
    if (Date.now() - stableSince > 30000) break; // nothing is changing any more; take what we have
    await sleep(300);
  }
  if (answerLengths().some((n) => n === 0)) log('warning: some answers never rendered', last);
  await sleep(500);
  const imgs = [...ol.querySelectorAll('img')];
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? 0
        : new Promise((r) => {
            img.addEventListener('load', r, { once: true });
            img.addEventListener('error', r, { once: true });
            setTimeout(r, 20000);
          })
    )
  );

  // ---------- cleaning ----------
  const DROP = [
    'script', 'template', 'audio', 'noscript', 'link',
    '[data-shared-content-notice]', '[data-conversation-after]', '[data-mobile-disclosure-thread-end]',
    '[data-message-actions]', '[data-message-intervention]', '[data-assistant-placeholder-slot]',
    '[data-conversation-stream-bootstrap]', '[data-thread-bottom-anchor]', '[data-slot="title-layout-content"]',
    '[data-mobile-scroll-to-bottom-threshold-anchor]', '[data-conversation-history-root]', '#ds-end',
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
  const lis = [...ol.querySelectorAll(':scope > li')];
  const quizzes = [];
  for (const li of lis) {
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
      quizzes.push({ id, root: q, messageId: li.id });
    }
  }
  log('quizzes found', quizzes.length);

  // ---------- snapshot the conversation BEFORE touching anything ----------
  const main = ol.closest('main') || ol.parentElement;
  let wrapped = clean(main.cloneNode(true));
  for (let anc = main.parentElement; anc && anc !== document.body; anc = anc.parentElement) {
    const shell = anc.cloneNode(false);
    for (const a of [...shell.attributes]) if (DROP_ATTR.test(a.name) || a.name === 'id') shell.removeAttribute(a.name);
    shell.appendChild(wrapped);
    wrapped = shell;
  }
  const transcriptHTML = wrapped.outerHTML;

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

  for (const quiz of quizzes) {
    const Q = quiz.root;
    if (opts.quiz !== false) progress(`Recording quiz ${quizzes.indexOf(quiz) + 1} of ${quizzes.length}…`);
    if (opts.quiz === false) {
      quiz.error = 'skipped (--no-quiz)';
      delete quiz.root;
      continue;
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
        await settle(Q);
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
            await settle(Q);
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
        await settle(Q, { first: 3000, quiet: 300 });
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
          await settle(Q);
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

  // ---------- CSS: keep only the rules our markup can match ----------
  progress('Collecting ChatGPT styles…');
  const htmlStrings = [transcriptHTML, ...quizzes.flatMap((q) => [...(q.P || []), ...(q.H || [])]).filter(Boolean)];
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

  return {
    url: location.href,
    title: document.title,
    capturedAt: new Date().toISOString(),
    html: { class: document.documentElement.className, lang: document.documentElement.lang, dir: document.documentElement.dir },
    body: { class: document.body.className },
    transcriptHTML,
    css,
    sprite,
    quizzes,
    imageUrls: [...imageUrls],
    stats: { messages: lis.length, quizzes: quizzes.length, cssKept: kept, cssDropped: dropped },
  };
}
