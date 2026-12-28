// Classic early script: applies the same language order as the app before the page paints.
// Valid ?lang, then saved mbrg:lang, then first browser language starting with es, else en. Never saves anything.
(function () {
  var KEY = 'mbrg:lang';
  function valid(value) {
    return value === 'en' || value === 'es';
  }
  var param = null;
  try {
    param = new URLSearchParams(window.location.search).get('lang');
  } catch (e) {
    param = null;
  }
  var saved = null;
  try {
    var raw = window.localStorage.getItem(KEY);
    if (valid(raw)) saved = raw;
  } catch (e) {
    saved = null;
  }
  var first = '';
  try {
    var langs = navigator.languages;
    first = (langs && langs.length > 0 ? langs[0] : navigator.language) || '';
  } catch (e) {
    first = '';
  }
  var lang = valid(param) ? param : valid(saved) ? saved : String(first).trim().toLowerCase().indexOf('es') === 0 ? 'es' : 'en';
  var root = document.documentElement;
  root.lang = lang;
  var titleEs = root.getAttribute('data-title-es');
  var titleEn = root.getAttribute('data-title-en');
  if (titleEs !== null && titleEn !== null) document.title = lang === 'es' ? titleEs : titleEn;
})();
