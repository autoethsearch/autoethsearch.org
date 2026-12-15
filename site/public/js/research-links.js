// Preserve bookmarks from the former combined findings page. The same anchors
// are ordinary links to each destination if JavaScript is unavailable.
(function () {
  function followBookmark() {
    switch (location.hash) {
      case "#questions": case "#questions-h": location.replace("/questions/"); break;
      case "#leads": case "#leads-h": location.replace("/leads/"); break;
      case "#graveyard": case "#graveyard-h": location.replace("/graveyard/"); break;
    }
  }
  window.addEventListener("hashchange", followBookmark);
  followBookmark();
})();
