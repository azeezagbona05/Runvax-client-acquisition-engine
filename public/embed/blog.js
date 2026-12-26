/* RUNVAX blog embed. <div data-runvax-blog="YOUR_SITE_ID"></div><script src="https://runvax.com/embed/blog.js" async></script> */
(function () {
  'use strict';
  var script = document.currentScript;
  var origin = script ? new URL(script.src).origin : 'https://runvax.com';
  var css = '.rvx{font:inherit;color:inherit}.rvx-item{display:block;padding:18px 0;border-top:1px solid rgba(128,128,128,.25);text-decoration:none;color:inherit}.rvx-item h3{margin:0 0 6px}.rvx-item img,.rvx-post img{max-width:100%;height:auto;border-radius:8px}.rvx-meta{opacity:.65;font-size:.85em}.rvx-nav{display:flex;gap:12px;margin-top:12px}.rvx button{font:inherit;cursor:pointer;padding:6px 14px}';

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function date(iso) { try { return iso ? new Date(iso).toLocaleDateString() : ''; } catch (e) { return ''; } }
  function image(p) { if (!p.featured_image_url || !/^https:\/\//i.test(p.featured_image_url)) return null; var i = el('img'); i.src = p.featured_image_url; i.alt = p.featured_image_alt || ''; i.loading = 'lazy'; return i; }

  function mount(root) {
    var site = root.getAttribute('data-runvax-blog');
    var limit = parseInt(root.getAttribute('data-limit'), 10) || 10;
    var base = origin + '/api/public/blog/' + encodeURIComponent(site) + '/posts';
    var page = 1, turn = 0, title = document.title;
    root.classList.add('rvx');

    function get(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
    function show(nodes) { root.textContent = ''; nodes.forEach(function (n) { if (n) root.appendChild(n); }); }
    function slug() { var m = /^#post\/([a-z0-9-]+)$/.exec(location.hash); return m ? m[1] : null; }

    function list(mine) {
      return get(base + '?limit=' + limit + '&page=' + page).then(function (res) {
        if (mine !== turn) return;
        document.title = title;
        if (!res.data.length) return show([el('p', '', 'No articles yet.')]);
        var nodes = res.data.map(function (p) {
          var a = el('a', 'rvx-item'); a.href = '#post/' + p.slug;
          [image(p), el('h3', '', p.title), el('div', 'rvx-meta', date(p.published_at)), el('p', '', p.excerpt)].forEach(function (n) { if (n) a.appendChild(n); });
          return a;
        });
        var nav = el('div', 'rvx-nav');
        [['Newer', res.meta.prev_page], ['Older', res.meta.next_page]].forEach(function (b) {
          if (!b[1]) return; var x = el('button', '', b[0]); x.type = 'button'; x.onclick = function () { page = b[1]; render(); }; nav.appendChild(x);
        });
        show(nodes.concat([nav]));
      });
    }
    function post(mine, s) {
      return get(base + '/' + s).then(function (res) {
        if (mine !== turn) return;
        var p = res.data, box = el('article', 'rvx-post'), back = el('a', '', '← All articles'), body = el('div');
        back.href = '#';
        body.innerHTML = p.content_html; // cleaned by RUNVAX before it is sent
        [back, el('h1', '', p.title), el('div', 'rvx-meta', [p.author, date(p.published_at)].filter(Boolean).join(' · ')), image(p), body].forEach(function (n) { if (n) box.appendChild(n); });
        document.title = p.seo_title || p.title;
        show([box]); root.scrollIntoView();
      });
    }
    function render() {
      var mine = ++turn, s = slug();
      (s ? post(mine, s) : list(mine)).catch(function () { if (mine === turn) show([el('p', '', 'Articles could not be loaded right now.')]); });
    }
    window.addEventListener('hashchange', render);
    render();
  }

  function start() {
    var roots = document.querySelectorAll('[data-runvax-blog]:not([data-rvx-ready])');
    if (roots.length && !document.getElementById('rvx-css')) { var st = el('style', '', css); st.id = 'rvx-css'; document.head.appendChild(st); }
    Array.prototype.forEach.call(roots, function (r) { r.setAttribute('data-rvx-ready', '1'); mount(r); });
  }
  window.RunvaxBlog = { start: start }; // single-page apps call this after adding the element
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
