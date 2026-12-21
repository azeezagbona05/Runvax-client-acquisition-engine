/* Runs inside the RUNVAX form frame. Tells the page that holds the frame how tall it is and when an enquiry was sent.
   Messages go ONLY to the exact origin the page said it has (?o=), never to "*". Without ?o= the frame stays silent and scrolls instead. */
(function () {
  'use strict';
  var q = new URLSearchParams(location.search), target = '';
  try { var u = new URL(q.get('o') || ''); if (/^https?:$/.test(u.protocol) && u.origin === q.get('o')) target = u.origin; } catch (e) {}
  if (!target || window.parent === window) return;
  function send(m) { m.source = 'runvax-form'; try { window.parent.postMessage(m, target); } catch (e) {} }
  var last = 0;
  function size() { var h = Math.ceil(document.documentElement.getBoundingClientRect().height); if (h && h !== last) { last = h; send({ type: 'resize', height: h }); } }
  try { new ResizeObserver(size).observe(document.documentElement); } catch (e) { setInterval(size, 500); }
  window.addEventListener('load', size); size();
  document.addEventListener('runvax:lead', function (e) { send({ type: 'lead', formKey: e.detail && e.detail.formKey, eventId: e.detail && e.detail.eventId }); });
  document.addEventListener('runvax:form_view', function (e) { send({ type: 'form_view', formKey: e.detail && e.detail.formKey }); });
})();
