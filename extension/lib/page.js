/* Generated from src/page.js by scripts/build-extension.mjs — edit the source, not this copy. */
// Assembles the self-contained, offline HTML file from a capture.
// Shared by save-chat.mjs (Node, imported for its side effect) and the Chrome extension (content script),
// so both produce exactly the same file. Plain script on purpose: no import/export, exposes globalThis.csPage.
(function (g) {
  const escHTML = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const safeJSON = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const escScript = (js) => js.replace(/<\/script/gi, '<\\/script');

  // Replace <img src="URL"> with the downloaded data URI and remember the original URL in data-cs-src.
  // `images` maps original URL → data URI (a Map or a plain object).
  function inlineImages(html, images) {
    const get = (k) => (images instanceof Map ? images.get(k) : images && images[k]);
    return html.replace(/<img\b([^>]*?)\ssrc="([^"]+)"/g, (m, pre, src) => {
      const data = get(src.replace(/&amp;/g, '&'));
      return data ? `<img${pre} src="${data}" data-cs-src="${src}"` : m;
    });
  }

  // Replace url("https://…") in CSS with downloaded data URIs (fonts), so the page keeps ChatGPT's font offline.
  function inlineCssUrls(css, files) {
    const get = (k) => (files instanceof Map ? files.get(k) : files && files[k]);
    return css.replace(/url\("(https?:[^"]+)"\)/g, (m, u) => (get(u) ? `url("${get(u)}")` : m));
  }

  // data: result of captureChatGPTShare(); editor: { js, css } source text; extra: additional #cs-data fields;
  // fonts: font URL → data URI.
  function buildPage({ data, images, editor, extra = {}, fonts }) {
    const title = data.title || 'ChatGPT conversation';
    const payload = {
      tool: 'chatgpt-share-saver',
      version: 1,
      title,
      url: data.url,
      capturedAt: data.capturedAt,
      ...extra,
      quizzes: data.quizzes.map((q) => ({
        ...q,
        P: q.P && q.P.map((h) => h && inlineImages(h, images)),
        H: q.H && q.H.map((h) => h && inlineImages(h, images)),
      })),
    };
    const htmlAttrs = `class="${escHTML(data.html.class)}" lang="${escHTML(data.html.lang || 'en')}" dir="${escHTML(data.html.dir || 'ltr')}"`;
    const html = `<!DOCTYPE html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="chatgpt-share-saver${extra.saver ? ' ' + escHTML(extra.saver) : ''}">
<title>${escHTML(title)}</title>
<style id="cs-chatgpt-css">
${inlineCssUrls(data.css, fonts).replace(/<\/style/gi, '<\\/style')}
</style>
<style id="cs-editor-css">
${editor.css}
</style>
</head>
<body class="${escHTML(data.body.class)}">
${data.sprite}
${inlineImages(data.transcriptHTML, images)}
<script type="application/json" id="cs-data">${safeJSON(payload)}</script>
<script id="cs-editor-js">
${escScript(editor.js)}
</script>
</body>
</html>
`;
    return { html, title };
  }

  const slugify = (s) =>
    (s || 'conversation')
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_]+/g, '-')
      .slice(0, 80) || 'conversation';

  g.csPage = { escHTML, safeJSON, escScript, inlineImages, inlineCssUrls, buildPage, slugify };
})(globalThis);
