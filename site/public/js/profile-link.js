// A meta refresh drops the fragment. Carry only the public progress view to
// this ID's published profile. Ordinary visits keep the native redirect.
(() => {
  const path = document.currentScript?.dataset.next;
  if (location.hash === "#progress" && /^\/people\/[a-zA-Z0-9-]{1,39}\/$/.test(path)) {
    location.replace(path + "#progress");
  }
})();
