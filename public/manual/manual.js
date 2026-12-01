// User manual: language switch (English / Khmer / both) and table of contents.
(function () {
  const params = new URLSearchParams(location.search);
  let saved = null;
  try { saved = localStorage.getItem('hr.manual.lang') || (localStorage.getItem('hr.lang') === 'km' ? 'km' : null); } catch (e) { /* private mode */ }
  let lang = ['en', 'km', 'both'].includes(params.get('lang')) ? params.get('lang') : (saved || 'en');

  function apply() {
    document.body.className = 'lang-' + lang;
    document.documentElement.lang = lang === 'km' ? 'km' : 'en';
    document.querySelectorAll('.langs [data-lang]').forEach(b => b.classList.toggle('on', b.dataset.lang === lang));
    document.title = lang === 'km' ? 'សៀវភៅណែនាំការប្រើប្រាស់ – ប្រព័ន្ធធនធានមនុស្សសាលា' : 'User Manual – School HR System';
    buildToc();
  }
  function buildToc() {
    const pick = lang === 'km' ? 'km' : 'en';
    const links = [];
    document.querySelectorAll('main section h2.' + pick + ', main section h3.' + pick).forEach(h => {
      const target = h.id ? h : (h.previousElementSibling && h.previousElementSibling.id ? h.previousElementSibling : h.closest('section'));
      const id = target.id || h.closest('section').id;
      links.push(`<a class="${h.tagName.toLowerCase()}" href="#${id}">${h.textContent}</a>`);
    });
    document.getElementById('toc').innerHTML = links.join('');
  }
  document.querySelectorAll('.langs [data-lang]').forEach(b => b.addEventListener('click', () => {
    lang = b.dataset.lang;
    try { localStorage.setItem('hr.manual.lang', lang); } catch (e) { /* ignore */ }
    apply();
  }));
  apply();
})();
