/* Small progressive enhancements. No inline scripts are used (strict Content-Security-Policy). */
(function () {
  'use strict';
  var body = document.body;

  // Mobile menu toggles (portal sidebar and public nav)
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-toggle-nav]');
    if (t) { body.classList.toggle('nav-open'); t.setAttribute('aria-expanded', body.classList.contains('nav-open')); return; }
    if (e.target.classList && e.target.classList.contains('scrim')) body.classList.remove('nav-open');

    var p = e.target.closest('[data-print]');
    if (p) { e.preventDefault(); window.print(); }
  });

  // Confirm dialogs: <form data-confirm="Are you sure?">  or  <button data-confirm="...">
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // Auto-submit selects marked data-autosubmit (e.g. choosing a class)
  document.addEventListener('change', function (e) {
    if (e.target.matches && e.target.matches('[data-autosubmit]')) e.target.form.submit();
  });

  // Payment form: picking a category fills in its outstanding balance
  var cat = document.querySelector('[data-pay-category]');
  var amt = document.querySelector('[data-pay-amount]');
  if (cat && amt) {
    var sync = function () {
      var opt = cat.options[cat.selectedIndex];
      if (opt && opt.getAttribute('data-balance')) amt.value = opt.getAttribute('data-balance');
    };
    cat.addEventListener('change', sync);
    if (!amt.value) sync();
  }

  // Attendance: "mark all present"
  var all = document.querySelector('[data-mark-all]');
  if (all) all.addEventListener('click', function () {
    document.querySelectorAll('input[type=radio][value=present]').forEach(function (r) { r.checked = true; });
  });

  // Disable submit buttons after click to prevent double payments / double posts
  document.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    var b = e.target.querySelector('button[type=submit][data-once]');
    if (b) setTimeout(function () { b.disabled = true; b.textContent = 'Please wait…'; }, 0);
  });
})();
