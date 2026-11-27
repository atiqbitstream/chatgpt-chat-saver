// Sandboxed page (own opaque origin, no extension APIs). It receives the finished saver HTML from the
// content script once and replaces itself with it, so the page's inline editor script runs exactly as it
// does when you open a saved .html file.
let rendered = false;
window.addEventListener('message', (e) => {
  if (rendered || e.source !== window.parent || !e.data || typeof e.data.csRender !== 'string') return;
  rendered = true;
  document.open();
  document.write(e.data.csRender);
  document.close();
});
