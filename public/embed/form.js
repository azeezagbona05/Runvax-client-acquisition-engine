/* RUNVAX website form. Paste <div data-runvax-form="rvf_..."></div> and this script on any page.
   Draws in a shadow root so the site's styles and the form's styles never clash. All wording is set as text, never as HTML. */
(function () {
  'use strict';
  if (window.RunvaxForms && window.RunvaxForms.__v) return;
  var me = document.currentScript;
  var BASE = (function () { try { return new URL(me && me.src ? me.src : 'https://runvax.com/embed/form.js').origin; } catch (e) { return 'https://runvax.com'; } })();
  var CSS = ':host{display:block;font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1f2937}*{box-sizing:border-box}form{display:grid;gap:12px;max-width:520px}label{display:grid;gap:4px;font-size:14px;font-weight:600}input,textarea,select{font:inherit;font-weight:400;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;width:100%;background:#fff;color:#111827}textarea{min-height:96px;resize:vertical}input:focus,textarea:focus,select:focus{outline:2px solid var(--c);outline-offset:1px}.bad input,.bad textarea,.bad select{border-color:#b91c1c}.err{color:#b91c1c;font-size:13px;font-weight:400}.chk{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:14px}.chk input{width:auto;margin-top:3px}button{font:inherit;font-weight:600;padding:12px 18px;border:0;border-radius:8px;background:var(--c);color:#fff;cursor:pointer}button[disabled]{opacity:.6;cursor:default}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}.ok{padding:16px;border-radius:8px;background:#ecfdf5;color:#065f46}.top{color:#b91c1c;font-size:14px}';
  var NAMES = { name: 'name', email: 'email', phone: 'tel', message: '' };

  // Inside the RUNVAX frame the "page" is the website that holds the frame; it passes its address and tags in the frame's address.
  var FR = location.pathname.indexOf('/embed/frame/') === 0 ? new URLSearchParams(location.search) : null;
  function attribution() {
    if (FR) { try { return JSON.parse(FR.get('a') || '{}') || {}; } catch (e) { return {}; } }
    var out = {}, q = {};
    try { q = new URLSearchParams(location.search); } catch (e) {}
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
      var v = q && q.get ? q.get(k) : null;
      try { if (v) sessionStorage.setItem('rvx_' + k, v); else v = sessionStorage.getItem('rvx_' + k); } catch (e) {}
      if (v) out[k] = v;
    });
    out.referrer = document.referrer || '';
    return out;
  }
  function pageUrl() { return FR ? (FR.get('p') || '') : location.origin + location.pathname; }
  function el(tag, attrs, text) { var n = document.createElement(tag); for (var k in attrs || {}) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; }
  function announce(name, detail) {
    try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
    try { if (window.dataLayer && window.dataLayer.push) window.dataLayer.push({ event: name, runvax: detail }); } catch (e) {}
  }
  function uid() { var a = new Uint8Array(12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.random() * 256; }); return 'w' + Array.prototype.map.call(a, function (b) { return b.toString(36).padStart(2, '0'); }).join('') + Date.now().toString(36); }

  function mount(host) {
    var key = host.getAttribute('data-runvax-form');
    if (!key || host.__rvx) return; host.__rvx = true;
    if (host.getAttribute('data-mode') === 'iframe') return frame(host, key);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.appendChild(el('style', {}, CSS));
    var box = el('div'); root.appendChild(box);
    box.appendChild(el('p', { role: 'status' }, 'Loading…'));
    fetch(BASE + '/api/forms/' + encodeURIComponent(key) + '/config').then(function (r) { return r.ok ? r.json() : Promise.reject(); }).then(function (cfg) {
      draw(host, box, key, cfg);
    }).catch(function () { box.textContent = ''; host.style.display = 'none'; });
  }

  // For sites that strip scripts or block them: the same form on a RUNVAX page, shown in a frame that resizes itself.
  function frame(host, key) {
    var c = host.getAttribute('data-color') || '';
    var src = BASE + '/embed/frame/' + encodeURIComponent(key) + '?o=' + encodeURIComponent(location.origin) + '&p=' + encodeURIComponent(pageUrl()) + '&a=' + encodeURIComponent(JSON.stringify(attribution())) + (/^#[0-9a-f]{6}$/i.test(c) ? '&c=' + encodeURIComponent(c) : '');
    var f = el('iframe', { src: src, title: 'Enquiry form', loading: 'lazy', scrolling: 'no', style: 'border:0;width:100%;max-width:560px;height:420px;display:block;color-scheme:normal' });
    host.appendChild(f);
    window.addEventListener('message', function (e) {
      // Only our own frame, from our own origin, about this form.
      if (e.origin !== BASE || e.source !== f.contentWindow || !e.data || e.data.source !== 'runvax-form') return;
      if (e.data.type === 'resize' && typeof e.data.height === 'number' && e.data.height > 0 && e.data.height < 5000) f.style.height = Math.ceil(e.data.height) + 'px';
      else if (e.data.type === 'lead' && e.data.formKey === key) announce('runvax:lead', { formKey: key, eventId: String(e.data.eventId || '').slice(0, 80) });
      else if (e.data.type === 'form_view' && e.data.formKey === key) announce('runvax:form_view', { formKey: key });
    });
  }

  function draw(host, box, key, cfg) {
    var f = cfg.form, token = cfg.token || '', sid = uid(), mounted = Date.now();
    box.textContent = '';
    if (host.getAttribute('data-color') && /^#[0-9a-f]{6}$/i.test(host.getAttribute('data-color'))) box.style.setProperty('--c', host.getAttribute('data-color')); else box.style.setProperty('--c', '#7c3aed');
    var form = el('form', { novalidate: '' }), inputs = {}, errs = {};
    f.fields.forEach(function (fd) {
      var type = fd.type || ({ name: 'text', email: 'email', phone: 'phone', message: 'textarea' })[fd.key] || 'text';
      var inp, lab;
      if (type === 'checkbox') {
        lab = el('label', { class: 'chk' }); inp = el('input', { name: fd.key, type: 'checkbox' }); lab.appendChild(inp); lab.appendChild(document.createTextNode(fd.label + (fd.required ? ' *' : '')));
      } else {
        lab = el('label'); lab.appendChild(document.createTextNode(fd.label + (fd.required ? ' *' : '')));
        if (type === 'textarea') inp = el('textarea', { name: fd.key, maxlength: '1000' });
        else if (type === 'select') { inp = el('select', { name: fd.key }); inp.appendChild(el('option', { value: '' }, 'Choose…')); (fd.options || []).forEach(function (o) { inp.appendChild(el('option', { value: o }, o)); }); }
        else { inp = el('input', { name: fd.key, type: type === 'email' ? 'email' : type === 'phone' ? 'tel' : type === 'number' ? 'number' : type === 'date' ? 'date' : 'text', maxlength: '200' }); if (type === 'number') inp.setAttribute('step', 'any'); }
        if (fd.placeholder && type !== 'select') inp.setAttribute('placeholder', fd.placeholder);
        if (NAMES[fd.key]) inp.setAttribute('autocomplete', NAMES[fd.key]);
        lab.appendChild(inp);
      }
      var er = el('span', { class: 'err', role: 'alert' }); er.hidden = true;
      lab.appendChild(er); form.appendChild(lab); inputs[fd.key] = inp; errs[fd.key] = { lab: lab, er: er };
    });
    var hp = el('div', { class: 'hp', 'aria-hidden': 'true' }); var hpi = el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' }); hp.appendChild(hpi); form.appendChild(hp);
    var cl = el('label', { class: 'chk' }); var cb = el('input', { type: 'checkbox', name: 'consent' }); cl.appendChild(cb); cl.appendChild(document.createTextNode(f.consentText)); var cer = el('span', { class: 'err', role: 'alert' }); cer.hidden = true; cl.appendChild(cer); form.appendChild(cl);
    var top = el('p', { class: 'top', role: 'alert' }); top.hidden = true; form.appendChild(top);
    var btn = el('button', { type: 'submit' }, f.buttonText); form.appendChild(btn);
    box.appendChild(form);
    announce('runvax:form_view', { formKey: key });
    // Counted on RUNVAX's side so form views and conversion can be measured. Skipped when the visitor or the site asks not to be tracked; no cookie, no visitor details.
    var dnt = navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
    if (!dnt && host.getAttribute('data-measure') !== 'off') { try { fetch(BASE + '/api/forms/' + encodeURIComponent(key) + '/event', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'form_viewed', eventId: 'view:' + sid, attribution: attribution(), pageUrl: pageUrl() }) }).catch(function () {}); } catch (e) {} }

    function clear() { top.hidden = true; cer.hidden = true; for (var k in errs) { errs[k].er.hidden = true; errs[k].lab.classList.remove('bad'); } }
    function mark(keys) { keys.forEach(function (k) { if (k === 'consent') { cer.textContent = 'Please tick this box.'; cer.hidden = false; } else if (errs[k]) { errs[k].er.textContent = 'Please check this.'; errs[k].er.hidden = false; errs[k].lab.classList.add('bad'); } }); }

    form.addEventListener('submit', function (e) {
      e.preventDefault(); clear();
      var data = { consent: cb.checked, website: hpi.value, submissionId: sid, token: token, attribution: attribution(), pageUrl: pageUrl() };
      var bad = [];
      f.fields.forEach(function (fd) { var i = inputs[fd.key]; var v = i.type === 'checkbox' ? i.checked : i.value.trim(); data[fd.key] = v; if (fd.required && !v) bad.push(fd.key); });
      if (!cb.checked) bad.push('consent');
      if (bad.length) { mark(bad); top.textContent = 'Please check the highlighted details.'; top.hidden = false; return; }
      btn.disabled = true; btn.textContent = 'Sending…';
      fetch(BASE + '/api/forms/' + encodeURIComponent(key) + '/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
        .then(function (r) {
          if (r.ok) {
            box.textContent = ''; var ok = el('div', { class: 'ok', role: 'status' }, (r.j && r.j.message) || f.successMessage); box.appendChild(ok);
            // The event id lets the site's own pixel tags de-duplicate. No visitor details are included.
            announce('runvax:lead', { formKey: key, eventId: 'sub:' + sid });
            return;
          }
          if (r.j && r.j.fields) mark(r.j.fields);
          top.textContent = (r.j && r.j.error) || 'Something went wrong. Please try again.'; top.hidden = false; // what was typed is kept
          btn.disabled = false; btn.textContent = f.buttonText;
        }).catch(function () { top.textContent = 'We could not send that. Please check your connection and try again.'; top.hidden = false; btn.disabled = false; btn.textContent = f.buttonText; });
    });
  }

  function mountAll() { var n = document.querySelectorAll('[data-runvax-form]'); for (var i = 0; i < n.length; i++) mount(n[i]); }
  window.RunvaxForms = { __v: 1, mount: mountAll };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountAll); else mountAll();
  // Sites that change pages without reloading (Next.js, Shopify themes) add the placeholder later.
  try { new MutationObserver(function () { mountAll(); }).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
})();
