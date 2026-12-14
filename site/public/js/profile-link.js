// A meta refresh drops the fragment. Carry only known public profile views
// through the numeric alias. Ordinary visits keep the native redirect.
(() => {
  const path = document.currentScript?.dataset.next;
  const view = /^#(?:progress|r-h|reviews-(?:all|30d|7d|any)(?:-(?:any|decided|matched|mismatched|pending|not-counted))?)$/;
  if (view.test(location.hash) && /^\/people\/[a-zA-Z0-9-]{1,39}\/$/.test(path)) {
    location.replace(path + location.hash);
  }
})();
