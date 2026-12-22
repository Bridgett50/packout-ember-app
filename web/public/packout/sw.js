"use strict";
/* PackOut offline shell. Caches only the named shell files below, never every
   GET, never photos, item data, pricing pages, or any other address.
   Photos and items live in the browser storage the app itself manages. */
var CACHE = "packout-shell-v4";
var SHELL = ["./", "index.html", "app.js", "styles.css", "manifest.webmanifest", "icon.svg"];
var SHELL_PATHS = SHELL.map(function (item) { return new URL(item, self.location.href).pathname; });

function isShellRequest(url) {
  return url.origin === self.location.origin && SHELL_PATHS.indexOf(url.pathname) >= 0;
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  var url = new URL(event.request.url);
  // Anything that is not a named shell file goes to the network untouched
  // and is never put in the cache.
  if (!isShellRequest(url)) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(function (cached) {
      var network = fetch(event.request).then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return response;
      }).catch(function () {
        // No signal. For a page open, hand back the saved shell.
        if (event.request.mode === "navigate") return caches.match("index.html");
        return cached;
      });
      return cached || network;
    })
  );
});
