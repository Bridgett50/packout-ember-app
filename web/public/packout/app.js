"use strict";
/* PackOut, phone and iPad. No libraries. Plain words on screen.
   Honesty rules, enforced here in the forms and the math:
   1. No price without a source, a date, and a reason it matches.
   2. Unknown stays unknown. What she paid is never filled from today's price.
   3. No final total while items are not priced or held, a price is old or
      its link is dead, a photo is missing with no reason, how many is not a
      whole number, or an item id repeats. The gap is stated exactly.
   4. Photos are kept exactly as picked. Same photo twice is skipped. */

var app = document.getElementById("app");
var photoInput = document.getElementById("photo-input");
var ITEMS_KEY = "packout.items.v1";
var STALE_DAYS = 30;

var view = "home";        // home, items, item, form, export
var selectedId = null;
var activeTab = "description";
var editingId = null;     // null means a new item
var photoCount = 0;
var queueCount = 0;
var recentPhotos = [];    // newest saved photos with pictures, for Home
var allPhotoMeta = [];    // every saved photo, name and file date only, for picking
var failedQueueCount = 0; // queue entries that failed and are kept on this device
var failedFiles = [];     // files that could not be taken in this visit, kept here for Try again
var photoPickShown = 40;  // how many photo picks the item form is showing
var upload = { running: false, paused: false, phase: "", total: 0, done: 0, saved: 0, duplicates: 0, failed: 0 };

/* ---------- small helpers ---------- */

function esc(v) {
  return String(v === null || v === undefined ? "" : v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function money(n) {
  if (n === null || n === undefined || isNaN(n)) return "Unknown";
  return "$" + round2(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function todayISO() { return new Date().toISOString().slice(0, 10); }
function isoDaysAgo(days) { var d = new Date(); d.setDate(d.getDate() - days); return d.toISOString().slice(0, 10); }
function niceDate(iso) {
  if (!iso) return "Unknown";
  var parts = String(iso).slice(0, 10).split("-");
  if (parts.length !== 3) return String(iso);
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}
function daysSince(iso) {
  if (!iso) return null;
  var then = new Date(String(iso).slice(0, 10) + "T12:00:00");
  return Math.floor((Date.now() - then.getTime()) / 86400000);
}
function unknownOr(v) { return v === null || v === undefined || String(v).trim() === "" ? "Unknown" : String(v); }
function confidenceWords(c) {
  if (c === "High") return "We are sure";
  if (c === "Medium") return "Fairly sure";
  if (c === "Low") return "Not very sure";
  return "Not stated";
}
function newId(prefix) { return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* ---------- items, kept on this device ---------- */

function sampleItems() {
  return [
    {
      id: "SAMPLE-1", sample: true, name: "Sample sofa", description: "Sample only. Three seat sofa, gray fabric, water damage along the base.",
      brand: "", model: "", material: "Fabric", size: "84 inches wide", color: "Gray", quantity: 1,
      room: "Living room", condition: "Good", damage: "Water", disposition: "Non-salvageable",
      ageYears: 6, ageBasis: "Her word", category: "Furniture", confidence: "Medium",
      usefulLifeYears: 15, depreciationCapPercent: 80,
      depreciationBasis: "Sample synthetic basis stated in this sample data: straight line over 15 years, cap 80 percent",
      noPhotoReason: "", photoIds: [], photoNames: ["Sample sofa photo.jpg"],
      pricing: { sourceName: "Sample Store", url: "https://example.com/sample-sofa", whereSeen: "",
        productTitle: "Sample three seat gray fabric sofa", price: 1299.00, dateChecked: isoDaysAgo(4),
        kind: "Regular price", why: "Same size, same fabric, same quality level.", checkedBy: "Sample data",
        snapshot: { title: "Sample three seat gray fabric sofa", priceText: "$1,299.00", date: isoDaysAgo(4), note: "Sample three seat gray fabric sofa | $1,299.00 | sample snapshot" }, differences: "Brand of the lost sofa is unknown." },
      paid: { status: "Known", amount: 899.00, scope: "For this one item", when: "2019", where: "Sample Furniture Store",
        sourceKind: "Receipt", confidence: "High", notes: "Sample receipt." }
    },
    {
      id: "SAMPLE-2", sample: true, name: "Sample dining chairs", description: "Sample only. Wood dining chairs, set of six, mold on the legs.",
      brand: "", model: "", material: "Wood", size: "", color: "Dark brown", quantity: 6,
      room: "Dining room", condition: "Good", damage: "Mold", disposition: "Non-salvageable",
      ageYears: 10, ageBasis: "Estimated", category: "Furniture", confidence: "Medium",
      usefulLifeYears: 15, depreciationCapPercent: 80,
      depreciationBasis: "Sample synthetic basis stated in this sample data: straight line over 15 years, cap 80 percent",
      noPhotoReason: "", photoIds: [], photoNames: ["Sample chairs photo.jpg"],
      pricing: { sourceName: "Sample Store", url: "https://example.com/sample-chair", whereSeen: "",
        productTitle: "Sample wood dining chair", price: 179.99, dateChecked: isoDaysAgo(45),
        kind: "Regular price", why: "Same wood, same style, sold one chair at a time.", checkedBy: "Sample data",
        snapshot: { title: "Sample wood dining chair", priceText: "$179.99", date: isoDaysAgo(45), note: "Sample wood dining chair | $179.99 | sample snapshot" }, differences: "Cushion fabric is a little different." },
      paid: { status: "Unknown", amount: null, scope: "", when: "", where: "", sourceKind: "", confidence: "", notes: "" }
    },
    {
      id: "SAMPLE-3", sample: true, name: "Sample winter coats", description: "Sample only. Winter coats from the hall closet. Brand and size not known yet.",
      brand: "", model: "", material: "", size: "", color: "", quantity: 4,
      room: "Hall closet", condition: "Unknown", damage: "Mold", disposition: "Non-salvageable",
      ageYears: null, ageBasis: "", category: "Clothing", confidence: "Low",
      usefulLifeYears: null, depreciationCapPercent: null, depreciationBasis: "", noPhotoReason: "", photoIds: [], photoNames: ["Sample coats photo.jpg"],
      pricing: null,
      paid: { status: "Not yet checked", amount: null, scope: "", when: "", where: "", sourceKind: "", confidence: "", notes: "" }
    },
    {
      id: "SAMPLE-4", sample: true, name: "Sample television", description: "Sample only. Flat screen television, would not turn on after the water.",
      brand: "SampleBrand", model: "", material: "", size: "55 inches", color: "Black", quantity: 1,
      room: "Living room", condition: "Excellent", damage: "Water", disposition: "Non-salvageable",
      ageYears: null, ageBasis: "", category: "Electronics", confidence: "High",
      usefulLifeYears: 8, depreciationCapPercent: 80,
      depreciationBasis: "Sample synthetic basis stated in this sample data: straight line over 8 years, cap 80 percent",
      noPhotoReason: "", photoIds: [], photoNames: ["Sample television photo.jpg"],
      pricing: { sourceName: "Sample Electronics", url: "https://example.com/sample-television", whereSeen: "",
        productTitle: "Sample 55 inch flat screen television", price: 549.99, dateChecked: isoDaysAgo(2),
        kind: "Sale price", why: "Same size and same quality level.", checkedBy: "Sample data",
        snapshot: { title: "Sample 55 inch flat screen television", priceText: "$549.99", date: isoDaysAgo(2), note: "Sample 55 inch flat screen television | $549.99 | sample snapshot" }, differences: "Newer model year." },
      paid: { status: "Partly known", amount: null, scope: "", when: "2021", where: "Sample Electronics",
        sourceKind: "Her word", confidence: "Medium", notes: "Sample only. She remembers where and roughly when, not the amount." }
    }
  ];
}

function loadItems() {
  try {
    var raw = localStorage.getItem(ITEMS_KEY);
    if (raw === null) {
      var seeded = sampleItems();
      localStorage.setItem(ITEMS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}
var items = loadItems();
function saveItems() { localStorage.setItem(ITEMS_KEY, JSON.stringify(items)); }
function findItem(id) { return items.filter(function (i) { return i.id === id; })[0] || null; }
function hasSamples() { return items.some(function (i) { return i.sample; }); }

/* ---------- the money math, one place only ---------- */

function pricingComplete(item) {
  var p = item.pricing;
  // No price without a source, a product title, who checked it, and the
  // snapshot note that keeps the evidence if the link dies. A record missing
  // any of that is not priced, however it got saved.
  return !!(p && Number(p.price) > 0 && trimmed(p.sourceName) &&
    (trimmed(p.url) || trimmed(p.whereSeen)) && trimmed(p.productTitle) &&
    trimmed(p.dateChecked) && trimmed(p.why) && trimmed(p.checkedBy) &&
    p.snapshot && trimmed(p.snapshot.title) && trimmed(p.snapshot.priceText) && trimmed(p.snapshot.date));
}
function isPriced(item) { return pricingComplete(item); }
function inScope(item) { return item.disposition !== "Excluded"; }
function validQuantity(item) {
  // How many must be a positive whole number. A half, zero, or missing
  // quantity is never rounded up to 1 and never carries money.
  return typeof item.quantity === "number" && Number.isSafeInteger(item.quantity) && item.quantity >= 1;
}
function priceIsOld(item) {
  if (!isPriced(item)) return false;
  var d = daysSince(item.pricing.dateChecked);
  // An unreadable check date is never called fresh, the same as the server.
  return d === null || isNaN(d) || d > STALE_DAYS;
}
function priceLinkDead(item) {
  // The chosen pricing link is dead, marked on the pricing record. The
  // snapshot stays as evidence, but a dead link price carries no final total.
  return isPriced(item) && (item.pricing.status === "dead_link" || item.pricing.deadLink === true);
}
function photoMissing(item) {
  return !(item.photoNames && item.photoNames.length) &&
    !(item.photoIds && item.photoIds.length) && !trimmed(item.noPhotoReason);
}
function itemValue(item) {
  if (!validQuantity(item)) return { priced: false, badQuantity: true };
  if (!isPriced(item)) return { priced: false };
  var unit = round2(item.pricing.price);
  var replacement = round2(unit * item.quantity);
  var out = { priced: true, unit: unit, replacement: replacement, needsAge: false,
              needsBasis: false, depreciationPercent: null, depreciation: null, actualCashValue: null };
  var age = item.ageYears;
  if (age === null || age === undefined || age === "" ||
      !(Number(age) >= 0 && Number(age) <= 150) || !trimmed(item.ageBasis)) out.needsAge = true;
  // No invented depreciation. No default life, no house cap, no made up basis
  // words. Life, cap, and written basis all have to be stated on the item.
  var life = Number(item.usefulLifeYears);
  var cap = item.depreciationCapPercent;
  if (!(life > 0) || cap === null || cap === undefined || cap === "" ||
      !(Number(cap) >= 0 && Number(cap) <= 100) || !trimmed(item.depreciationBasis)) out.needsBasis = true;
  if (out.needsAge || out.needsBasis) return out;
  var pct = Math.min(Math.max(Number(age) / life, 0), Number(cap) / 100);
  out.depreciationPercent = pct;
  out.depreciation = round2(replacement * pct);
  out.actualCashValue = round2(replacement - out.depreciation);
  return out;
}
function claimSummary() {
  // Held items stay in scope and block a final total, the same as the server.
  // Their money sits out of the released subtotal, never mixed in. A stale or
  // dead chosen price, a missing photo with no plain reason, a bad quantity,
  // and a repeated item id also block a final total. Repeats are never
  // counted again: the first record stands, the same as the server.
  var seen = Object.create(null), duplicateIds = [], unique = [];
  items.forEach(function (i) {
    if (seen[i.id]) { if (duplicateIds.indexOf(i.id) < 0) duplicateIds.push(i.id); return; }
    seen[i.id] = true; unique.push(i);
  });
  var scoped = unique.filter(inScope);
  var heldItems = scoped.filter(function (i) { return i.disposition === "Held"; });
  var released = scoped.filter(function (i) { return i.disposition !== "Held"; });
  var priced = scoped.filter(isPriced);
  var unpriced = scoped.filter(function (i) { return !isPriced(i); });
  var staleItems = scoped.filter(priceIsOld);
  var deadItems = scoped.filter(priceLinkDead);
  var noPhotoItems = scoped.filter(photoMissing);
  var badQuantityItems = scoped.filter(function (i) { return !validQuantity(i); });
  var names = function (list) { return list.map(function (i) { return i.name; }); };
  var replacement = 0, depreciation = 0, actual = 0, needsAge = 0, needsBasis = 0, valued = 0, heldMoney = 0;
  released.forEach(function (i) {
    var v = itemValue(i);
    if (!v.priced) return; // unpriced, or a bad quantity: no money either way
    replacement = round2(replacement + v.replacement);
    if (v.needsAge) needsAge += 1;
    if (v.needsBasis) needsBasis += 1;
    if (v.actualCashValue !== null) { valued += 1; depreciation = round2(depreciation + v.depreciation); actual = round2(actual + v.actualCashValue); }
  });
  heldItems.forEach(function (i) {
    var v = itemValue(i);
    if (v.priced) heldMoney = round2(heldMoney + v.replacement);
  });
  return {
    total: items.length, inScope: scoped.length, priced: priced.length, unpriced: unpriced.length,
    unpricedNames: names(unpriced),
    held: heldItems.length, heldNames: names(heldItems), heldMoney: heldMoney,
    excluded: unique.filter(function (i) { return i.disposition === "Excluded"; }).length,
    stale: staleItems.length, staleNames: names(staleItems),
    dead: deadItems.length, deadNames: names(deadItems),
    noPhoto: noPhotoItems.length, noPhotoNames: names(noPhotoItems),
    badQuantity: badQuantityItems.length, badQuantityNames: names(badQuantityItems),
    duplicateIds: duplicateIds, duplicates: duplicateIds.length,
    needsAge: needsAge, needsBasis: needsBasis, valued: valued,
    replacement: replacement, depreciation: depreciation, actualCashValue: actual,
    ready: scoped.length > 0 && unpriced.length === 0 && heldItems.length === 0 &&
      staleItems.length === 0 && deadItems.length === 0 && noPhotoItems.length === 0 &&
      badQuantityItems.length === 0 && duplicateIds.length === 0
  };
}
function holdBanner() {
  var s = claimSummary();
  if (s.inScope === 0) return '<div class="banner info"><strong>Nothing to total yet</strong>Add photos and items, and the money will build here.</div>';
  if (!s.ready) {
    var reasons = [];
    if (s.unpriced) reasons.push(s.unpriced + (s.unpriced === 1 ? " item is" : " items are") + " not priced yet");
    if (s.held) reasons.push(s.held + (s.held === 1 ? " item is" : " items are") + " held back (" + esc(s.heldNames.join(", ")) + ")");
    if (s.stale) reasons.push(s.stale + " price check" + (s.stale === 1 ? " is" : "s are") + " older than " + STALE_DAYS + " days (" + esc(s.staleNames.join(", ")) + "). Check the price again before there is a final total");
    if (s.dead) reasons.push(s.dead + " pricing link" + (s.dead === 1 ? " is" : "s are") + " dead (" + esc(s.deadNames.join(", ")) + "). The snapshot is kept, but a dead link price carries no final total. Check it again and pick a live source");
    if (s.noPhoto) reasons.push(s.noPhoto + (s.noPhoto === 1 ? " item has" : " items have") + " no photo and no reason written (" + esc(s.noPhotoNames.join(", ")) + ")");
    if (s.badQuantity) reasons.push(s.badQuantity + (s.badQuantity === 1 ? " item does" : " items do") + " not say how many in whole numbers, 1 or more (" + esc(s.badQuantityNames.join(", ")) + "). No money is figured for " + (s.badQuantity === 1 ? "it" : "them"));
    if (s.duplicates) reasons.push("the same item id appears more than once (" + esc(s.duplicateIds.join(", ")) + "). Repeats are not counted again");
    return '<div class="banner hold"><strong>Not ready to send</strong>' +
      s.priced + " of " + s.inScope + " items priced. " + reasons.join(". ") +
      '. Priced and not held so far: <span class="money">' + money(s.replacement) +
      "</span> to replace" + (s.held ? ", with " + money(s.heldMoney) + " held back" : "") +
      ". This is not a final total.</div>";
  }
  return '<div class="banner ok"><strong>Every item is priced and none are held</strong>Final total to replace: <span class="money">' +
    money(s.replacement) + "</span>." +
    (s.needsAge ? " " + s.needsAge + " priced item" + (s.needsAge === 1 ? " still needs" : "s still need") + " an age before actual cash value is complete." : "") +
    (s.needsBasis ? " " + s.needsBasis + " priced item" + (s.needsBasis === 1 ? " still needs" : "s still need") + " a depreciation basis before actual cash value is complete." : "") +
    "</div>";
}

/* ---------- photo storage on this device ---------- */

function openDb() {
  return new Promise(function (resolve, reject) {
    var req = indexedDB.open("packout", 2);
    req.onupgradeneeded = function (event) {
      var db = req.result;
      if (event.oldVersion < 1) {
        var photos = db.createObjectStore("photos", { keyPath: "id" });
        photos.createIndex("savedAt", "savedAt");
        db.createObjectStore("queue", { keyPath: "qid" });
      }
      var queue = req.transaction.objectStore("queue");
      if (!queue.indexNames.contains("status")) queue.createIndex("status", "status");
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
function dbCall(store, mode, work) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, mode);
      var req = work(tx.objectStore(store));
      tx.oncomplete = function () { db.close(); resolve(req ? req.result : undefined); };
      tx.onerror = function () { db.close(); reject(tx.error); };
      tx.onabort = function () { db.close(); reject(tx.error || new Error("Storage stopped")); };
    });
  });
}
function storeCount(store) { return dbCall(store, "readonly", function (s) { return s.count(); }); }
function firstInQueue() {
  // First waiting entry only. Failed entries are kept in the queue and
  // skipped here, so one bad photo cannot loop the queue or vanish.
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var req = db.transaction("queue", "readonly").objectStore("queue").openCursor();
      req.onsuccess = function () {
        var c = req.result;
        if (!c) { db.close(); resolve(null); }
        else if (c.value.status === "failed") c.continue();
        else { db.close(); resolve(c.value); }
      };
      req.onerror = function () { db.close(); reject(req.error); };
    });
  });
}
function failedQueueTotal() {
  return dbCall("queue", "readonly", function (s) { return s.index("status").count("failed"); })
    .then(function (n) { return n || 0; }).catch(function () { return 0; });
}
function allPhotosMeta() {
  // Every saved photo, newest first, names and file dates only. Pictures are
  // not held in memory, so thousands of photos can be picked from.
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var out = [];
      var req = db.transaction("photos", "readonly").objectStore("photos").index("savedAt").openCursor(null, "prev");
      req.onsuccess = function () {
        var c = req.result;
        if (c) {
          out.push({ id: c.value.id, name: c.value.name, lastModified: c.value.lastModified || null, savedAt: c.value.savedAt });
          c.continue();
        } else { db.close(); resolve(out); }
      };
      req.onerror = function () { db.close(); reject(req.error); };
    });
  });
}
function fileDateWords(photo) {
  if (!photo || !photo.lastModified) return "file date unknown";
  return "file date " + niceDate(new Date(photo.lastModified).toISOString().slice(0, 10));
}
function newestPhotos(limit) {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var out = [];
      var req = db.transaction("photos", "readonly").objectStore("photos").index("savedAt").openCursor(null, "prev");
      req.onsuccess = function () {
        var c = req.result;
        if (c && out.length < limit) { out.push(c.value); c.continue(); }
        else { db.close(); resolve(out); }
      };
      req.onerror = function () { db.close(); reject(req.error); };
    });
  });
}
function refreshPhotoState() {
  return Promise.all([storeCount("photos"), storeCount("queue"), newestPhotos(15), allPhotosMeta(), failedQueueTotal()])
    .then(function (r) {
      photoCount = r[0]; queueCount = r[1]; recentPhotos = r[2]; allPhotoMeta = r[3]; failedQueueCount = r[4];
    })
    .catch(function () { photoCount = 0; queueCount = 0; recentPhotos = []; allPhotoMeta = []; failedQueueCount = 0; });
}

function photoFingerprint(buffer) {
  if (window.crypto && crypto.subtle && crypto.subtle.digest) {
    return crypto.subtle.digest("SHA-256", buffer).then(function (hash) {
      return Array.prototype.map.call(new Uint8Array(hash), function (b) {
        return ("0" + b.toString(16)).slice(-2);
      }).join("");
    });
  }
  // Older browser fallback: still reads every byte, so the same photo matches itself.
  var bytes = new Uint8Array(buffer), h1 = 2166136261, h2 = 424242;
  for (var i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619);
    h2 = Math.imul(h2 + bytes[i], 31) ^ i;
  }
  return Promise.resolve("fallback-" + bytes.length + "-" + (h1 >>> 0).toString(16) + "-" + (h2 >>> 0).toString(16));
}

function uploadWords() {
  if (!upload.running && !upload.total) return "";
  if (upload.phase === "ready") return "Getting " + upload.total + " photo" + (upload.total === 1 ? "" : "s") + " ready. " + upload.done + " of " + upload.total + " taken in.";
  var words = upload.done + " of " + upload.total + " done. " + upload.saved + " saved on this device.";
  if (upload.duplicates) words += " " + upload.duplicates + " duplicate" + (upload.duplicates === 1 ? "" : "s") + " skipped.";
  if (upload.failed) words += " " + upload.failed + " could not be saved yet and " + (upload.failed === 1 ? "is" : "are") + " kept below for Try again.";
  if (upload.paused) words += " Paused. Waiting and failed photos stay kept. Nothing queued is deleted.";
  else if (!upload.running && upload.total) words += " Finished.";
  return words;
}
function paintUpload() {
  var words = document.getElementById("upload-words");
  var bar = document.getElementById("upload-bar");
  var controls = document.getElementById("upload-controls");
  if (words) words.textContent = uploadWords();
  if (bar) bar.style.width = (upload.total ? Math.round(100 * upload.done / upload.total) : 0) + "%";
  if (controls) {
    controls.innerHTML = !upload.running ? "" : (upload.paused
      ? '<button type="button" class="primary" data-action="resume-upload">Keep going</button>'
      : '<button type="button" data-action="pause-upload">Pause</button>');
  }
}
function waitWhilePaused() {
  if (!upload.paused) return Promise.resolve();
  paintUpload();
  return sleep(300).then(waitWhilePaused);
}

function processQueue() {
  upload.phase = "saving";
  function step() {
    return waitWhilePaused().then(firstInQueue).then(function (entry) {
      if (!entry) return null;
      var failed = false;
      return entry.blob.arrayBuffer()
        .then(photoFingerprint)
        .then(function (id) {
          return dbCall("photos", "readonly", function (s) { return s.get(id); }).then(function (already) {
            if (already) { upload.duplicates += 1; return null; }
            return dbCall("photos", "readwrite", function (s) {
              return s.put({ id: id, name: entry.name, type: entry.type, size: entry.size,
                             lastModified: entry.lastModified, savedAt: Date.now(), blob: entry.blob });
            }).then(function () { upload.saved += 1; });
          });
        })
        .catch(function (e) {
          // Kept, not lost: the queue entry stays on this device, marked
          // failed with the reason, until Try again or a person rules on it.
          failed = true; upload.failed += 1; failedQueueCount += 1;
          var kept = Object.assign({}, entry, { status: "failed",
            error: e && e.message ? String(e.message) : "Could not be saved" });
          return dbCall("queue", "readwrite", function (s) { return s.put(kept); }).catch(function () { return null; });
        })
        .then(function () {
          if (failed) return null;
          return dbCall("queue", "readwrite", function (s) { return s.delete(entry.qid); })
            .then(function () { queueCount = Math.max(0, queueCount - 1); });
        })
        .then(function () { upload.done += 1; paintUpload(); return step(); });
    });
  }
  return step();
}
function requeueFailedPhotos() {
  return openDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction("queue", "readwrite");
      var req = tx.objectStore("queue").openCursor();
      req.onsuccess = function () {
        var c = req.result;
        if (c) {
          if (c.value.status === "failed") c.update(Object.assign({}, c.value, { status: "queued", error: "" }));
          c.continue();
        }
      };
      tx.oncomplete = function () { db.close(); failedQueueCount = 0; resolve(null); };
      tx.onerror = function () { db.close(); reject(tx.error); };
    });
  });
}
function retryFailedPhotos() {
  if (upload.running) return;
  var files = failedFiles; failedFiles = [];
  requeueFailedPhotos().then(function () {
    if (files.length) startUpload(files);
    else resumeQueue();
  }).catch(function () { failedFiles = files.concat(failedFiles); render(); });
}
function startUpload(files) {
  var list = Array.prototype.slice.call(files || []);
  if (!list.length || upload.running) return;
  upload = { running: true, paused: false, phase: "ready", total: list.length, done: 0, saved: 0, duplicates: 0, failed: 0 };
  view = "home"; render();
  var chain = Promise.resolve();
  list.forEach(function (file, index) {
    chain = chain.then(waitWhilePaused).then(function () {
      return dbCall("queue", "readwrite", function (s) {
        return s.put({ qid: Date.now() + "-" + index + "-" + Math.random().toString(36).slice(2, 8),
                       name: file.name, type: file.type, size: file.size,
                       lastModified: file.lastModified || null, status: "queued", blob: file });
      }).then(function () { upload.done += 1; queueCount += 1; paintUpload(); })
        .catch(function () {
          // Storage refused this one, so it cannot be kept in storage. It
          // stays listed in this visit for Try again, and the count stands.
          upload.failed += 1; upload.done += 1; failedFiles.push(file); paintUpload();
        });
    });
  });
  chain.then(function () {
    // Failed count is never reset. Saving starts from the photos that could
    // not be taken in, plus every waiting queue entry.
    upload.done = failedFiles.length;
    upload.total = failedFiles.length + Math.max(0, queueCount - failedQueueCount);
    paintUpload();
    return processQueue();
  }).then(finishUpload).catch(finishUpload);
}
function resumeQueue() {
  if (upload.running) { upload.paused = false; paintUpload(); return; }
  var waiting = Math.max(0, queueCount - failedQueueCount);
  if (!waiting) return;
  upload = { running: true, paused: false, phase: "saving", total: waiting, done: 0, saved: 0, duplicates: 0, failed: 0 };
  render();
  processQueue().then(finishUpload).catch(finishUpload);
}
function finishUpload() {
  upload.running = false; upload.paused = false;
  refreshPhotoState().then(render);
}

/* ---------- screens ---------- */

function sampleTag(item) { return item && item.sample ? ' <span class="sample-tag">Sample</span>' : ""; }
function sampleBanner() {
  if (!hasSamples()) return "";
  return '<div class="banner info"><strong>Sample data is showing</strong>' +
    "Four made up items, so you can see every screen. They are not claim items. " +
    '<div class="row" style="margin-top:12px"><button type="button" data-action="clear-samples">Clear the samples</button></div></div>';
}
function itemPills(item) {
  var pills = [];
  if (!validQuantity(item)) pills.push('<span class="pill bad">How many needs fixing</span>');
  if (!isPriced(item)) pills.push('<span class="pill warn">Needs price</span>');
  else if (priceLinkDead(item)) pills.push('<span class="pill bad">Pricing link is dead</span>');
  else if (priceIsOld(item)) pills.push('<span class="pill warn">Price check is old</span>');
  else pills.push('<span class="pill ok">Priced</span>');
  if (isPriced(item) && itemValue(item).needsAge) pills.push('<span class="pill warn">Needs age</span>');
  if (isPriced(item) && itemValue(item).needsBasis) pills.push('<span class="pill warn">Needs depreciation basis</span>');
  if (!item.photoNames || !item.photoNames.length) pills.push('<span class="pill warn">No photo yet</span>');
  if (item.paid && item.paid.status === "Unknown") pills.push('<span class="pill">What she paid: Unknown</span>');
  if (item.paid && item.paid.status === "Not yet checked") pills.push('<span class="pill">Paid not checked</span>');
  if (item.disposition === "Held" || item.disposition === "Excluded") pills.push('<span class="pill bad">' + esc(item.disposition) + "</span>");
  return '<div class="pills">' + pills.join("") + "</div>";
}

function homeScreen() {
  var s = claimSummary();
  var thumbs = recentPhotos.slice(0, 15).map(function (p) {
    return '<figure><img alt="" src="' + URL.createObjectURL(p.blob) + '"><figcaption>' + esc(p.name) + "<br>" + esc(fileDateWords(p)) + "</figcaption></figure>";
  }).join("");
  return "<h1>Your packout, on this device</h1>" +
    '<p class="lead">Add the photos first. Then each item gets four plain tabs: what it is, the pricing link, the value, and what she paid. It keeps working without signal after the first load.</p>' +
    sampleBanner() +
    '<section class="card"><h2>Photos</h2>' +
    '<p class="muted">Pick as many as you like from the gallery at one time. Originals are kept exactly as they are, the file date is kept (the date on the file itself, not the camera date inside the photo), and the same photo twice is skipped.</p>' +
    '<button type="button" class="gold huge" data-action="add-photos">Add Photos</button>' +
    '<div class="progress-wrap" aria-live="polite">' +
    (upload.total ? '<div class="progress-track"><div class="progress-bar" id="upload-bar"></div></div><p class="progress-words" id="upload-words">' + esc(uploadWords()) + "</p>" : '<p class="progress-words" id="upload-words"></p>') +
    '<div class="row" id="upload-controls"></div></div>' +
    (Math.max(0, queueCount - failedQueueCount) && !upload.running
      ? '<div class="banner hold"><strong>' + Math.max(0, queueCount - failedQueueCount) + " photo" + (Math.max(0, queueCount - failedQueueCount) === 1 ? " is" : "s are") + ' still waiting</strong>They are kept on this device. Tap Keep going when you are ready.<div class="row" style="margin-top:12px"><button type="button" class="primary" data-action="resume-upload">Keep going</button></div></div>'
      : "") +
    ((failedQueueCount + failedFiles.length) && !upload.running
      ? '<div class="banner hold"><strong>' + (failedQueueCount + failedFiles.length) + " photo" + ((failedQueueCount + failedFiles.length) === 1 ? "" : "s") + ' could not be saved yet</strong>' +
        (failedQueueCount ? failedQueueCount + " kept on this device in the queue. " : "") +
        (failedFiles.length ? failedFiles.length + " could not be taken into storage and " + (failedFiles.length === 1 ? "is" : "are") + " held in this visit only, so try again before closing. " : "") +
        'Nothing failed is deleted here.<div class="row" style="margin-top:12px"><button type="button" class="primary" data-action="retry-failed">Try again</button></div></div>'
      : "") +
    '<p><strong>' + photoCount + "</strong> photo" + (photoCount === 1 ? "" : "s") + " saved on this device.</p>" +
    (thumbs ? '<div class="thumbs">' + thumbs + "</div>" : '<p class="muted">No photos here yet.</p>') +
    "</section>" +
    '<div class="counts">' +
      '<div class="count"><b>' + s.total + "</b><span>Items</span></div>" +
      '<div class="count"><b>' + s.priced + " of " + s.inScope + "</b><span>Priced</span></div>" +
      '<div class="count"><b>' + s.unpriced + "</b><span>Not priced yet</span></div>" +
      '<div class="count"><b>' + photoCount + "</b><span>Photos saved</span></div>" +
    "</div>" +
    holdBanner() +
    '<div class="row"><button type="button" class="primary" data-action="go-items">See the items</button>' +
    '<button type="button" data-action="go-export">Check and download</button></div>';
}

function itemsScreen() {
  if (!items.length) {
    return "<h1>Items</h1>" + holdBanner() +
      '<section class="card"><h2>No items yet</h2><p class="muted">Add photos on Home, then add the first item.</p>' +
      '<button type="button" class="primary huge" data-action="go-add">Add an item</button></section>';
  }
  var cards = items.map(function (item) {
    var v = itemValue(item);
    return '<button type="button" class="item-card" data-action="open-item" data-id="' + esc(item.id) + '">' +
      "<h3>" + esc(item.name) + sampleTag(item) + "</h3>" +
      '<div class="where">' + esc(unknownOr(item.room)) + " &middot; " + esc(item.quantity) + " &middot; " + esc(unknownOr(item.category)) + "</div>" +
      itemPills(item) +
      (v.priced ? '<div><strong class="money">' + money(v.replacement) + "</strong> <span class=\"muted\">to replace</span></div>"
                : '<div class="muted">Not priced yet</div>') +
      "</button>";
  }).join("");
  return "<h1>Items</h1>" + sampleBanner() + holdBanner() +
    '<p class="lead">Tap an item. Inside are the four tabs.</p><div class="item-grid">' + cards + "</div>";
}

function fact(label, value) {
  return "<div><dt>" + esc(label) + "</dt><dd>" + value + "</dd></div>";
}
function tabBadge(item, tab) {
  if (tab === "description") return item.photoNames && item.photoNames.length ? "Done" : "Needs photo";
  if (tab === "pricing") return !isPriced(item) ? "Needs price" : (priceIsOld(item) ? "Check is old" : "Done");
  if (tab === "value") return !isPriced(item) ? "Needs price"
    : itemValue(item).needsAge ? "Needs age" : itemValue(item).needsBasis ? "Needs depreciation basis" : "Done";
  if (tab === "paid") return item.paid ? item.paid.status : "Not yet checked";
  return "";
}

function descriptionTab(item) {
  return '<section class="card"><h2>What it is</h2>' +
    (item.description ? "<p>" + esc(item.description) + "</p>" : '<p class="muted">No full description yet.</p>') +
    '<dl class="facts">' +
    fact("Brand", esc(unknownOr(item.brand))) +
    fact("Model", esc(unknownOr(item.model))) +
    fact("Material", esc(unknownOr(item.material))) +
    fact("Size", esc(unknownOr(item.size))) +
    fact("Color", esc(unknownOr(item.color))) +
    fact("How many", esc(item.quantity)) +
    fact("Room", esc(unknownOr(item.room))) +
    fact("Category", esc(unknownOr(item.category))) +
    fact("Condition before the loss", esc(unknownOr(item.condition))) +
    fact("Damage", esc(unknownOr(item.damage))) +
    fact("What happens to it", esc(unknownOr(item.disposition))) +
    fact("Age", item.ageYears === null || item.ageYears === "" ? "Unknown"
      : esc(item.ageYears) + " years" + (item.ageBasis ? " (" + esc(item.ageBasis.toLowerCase()) + ")" : "")) +
    fact("How sure we are", esc(confidenceWords(item.confidence))) +
    fact("Photos", item.photoNames && item.photoNames.length ? item.photoNames.map(esc).join("<br>") : "No photo yet") +
    (item.noPhotoReason ? fact("Why no photo", esc(item.noPhotoReason)) : "") +
    "</dl>" +
    '<p class="muted small" style="margin-top:12px">Unknown means we checked and we do not know. Nothing here is guessed.</p>' +
    '<div class="row"><button type="button" class="primary" data-action="edit-item" data-id="' + esc(item.id) + '">Change these details</button></div></section>';
}

function pricingTab(item) {
  var p = item.pricing || {};
  var current = "";
  if (isPriced(item)) {
    var age = daysSince(p.dateChecked);
    current = '<section class="card"><h2>The price and where it came from</h2>' +
      (priceIsOld(item) ? '<div class="banner hold"><strong>This price check is old</strong>It was checked ' + esc(age) + " days ago, on " + esc(niceDate(p.dateChecked)) + ". Check it again before this goes anywhere. The old price stays here until you replace it.</div>" : "") +
      '<p class="big-money money">' + money(p.price) + '</p><p class="muted">for one' + (p.kind ? " &middot; " + esc(p.kind) : "") + "</p>" +
      '<dl class="facts">' +
      fact("Store or source", esc(p.sourceName)) +
      fact("Product", esc(unknownOr(p.productTitle))) +
      fact("Date checked", esc(niceDate(p.dateChecked))) +
      fact("Checked by", esc(unknownOr(p.checkedBy))) +
      fact("Snapshot note", esc(p.snapshot && p.snapshot.note ? p.snapshot.note : "Not recorded")) +
      fact("Why this one matches", esc(p.why)) +
      (p.differences ? fact("Honest differences", esc(p.differences)) : "") +
      (p.whereSeen ? fact("Where it was seen", esc(p.whereSeen)) : "") +
      "</dl>" +
      (priceLinkDead(item) ? '<div class="banner hold"><strong>This pricing link is dead</strong>The snapshot note above is kept as evidence, but this price carries no final total. Check it again and save a live source.</div>' : "") +
      (p.url ? '<a class="big-link primary huge" style="margin-top:16px" href="' + esc(p.url) + '" target="_blank" rel="noopener">Open pricing link</a>' +
               '<div class="row" style="margin-top:12px">' + (priceLinkDead(item)
                 ? '<button type="button" data-action="price-live">The link works again</button>'
                 : '<button type="button" data-action="price-dead">This link is dead</button>') + "</div>"
             : '<p class="muted" style="margin-top:12px">No link. This price was seen in person or on paper, and where is written above.</p>') +
      "</section>";
  } else {
    current = '<div class="banner hold"><strong>Not priced yet</strong>A price can only be saved with its source, the date it was checked, and why it matches. No price without a source, ever.</div>';
  }
  return current +
    '<section class="card"><h2>' + (isPriced(item) ? "Replace this price" : "Add the price") + "</h2>" +
    '<form id="pricing-form" novalidate><div id="form-error"></div>' +
    '<label>Price for one<input name="price" type="number" inputmode="decimal" min="0" step="0.01" value="' + esc(p.price || "") + '" placeholder="1299.00"></label>' +
    '<label>Store or source name<input name="sourceName" type="text" value="' + esc(p.sourceName || "") + '" placeholder="Name of the store"></label>' +
    '<label>Pricing link<span class="hint">The product page itself, not a search page.</span><input name="url" type="url" inputmode="url" value="' + esc(p.url || "") + '" placeholder="https://"></label>' +
    '<label>Or, where you saw it in person<span class="hint">Only if there is no link. Store, catalog, or written quote.</span><input name="whereSeen" type="text" value="' + esc(p.whereSeen || "") + '"></label>' +
    '<label>Product name at the store<span class="hint">Needed, exactly as the store shows it.</span><input name="productTitle" type="text" value="' + esc(p.productTitle || "") + '"></label>' +
    '<label>Checked by<span class="hint">Who saw this price. Plain words are fine.</span><input name="checkedBy" type="text" value="' + esc(p.checkedBy || "Me") + '"></label>' +
    '<label>Date checked<input name="dateChecked" type="date" value="' + esc(p.dateChecked || todayISO()) + '"></label>' +
    '<label>Kind of price<select name="kind">' +
      ["Regular price", "Sale price", "Clearance", "Used", "Written estimate"].map(function (k) {
        return '<option' + (p.kind === k ? " selected" : "") + ">" + k + "</option>";
      }).join("") + "</select></label>" +
    '<label>Why this one matches<span class="hint">One plain sentence. Same brand and model, or same material, size, and quality.</span><textarea name="why">' + esc(p.why || "") + "</textarea></label>" +
    '<label>Honest differences<span class="hint">Anything different from the lost item. Say it plainly.</span><textarea name="differences">' + esc(p.differences || "") + "</textarea></label>" +
    '<button type="submit" class="primary huge">Save the price</button></form></section>';
}

function valueTab(item) {
  var v = itemValue(item);
  var s = claimSummary();
  var body;
  if (v.badQuantity) {
    body = '<section class="card"><h2>No value yet</h2><p>How many must be a whole number, 1 or more. No money is figured until that is fixed, and nothing is rounded up for you.</p></section>';
  } else if (!v.priced) {
    body = '<section class="card"><h2>No value yet</h2><p>This item is not priced, so there is no honest number to show. Add a price with its source on the Pricing Link tab.</p>' +
      '<button type="button" class="primary huge" data-action="tab" data-tab="pricing">Go to Pricing Link</button></section>';
  } else {
    body = '<section class="card"><h2>What this item is worth on paper</h2><dl class="facts">' +
      fact("Price for one", '<span class="money">' + money(v.unit) + "</span>") +
      fact("How many", esc(item.quantity)) +
      fact("Replacement cost", '<span class="money">' + money(v.replacement) + "</span>") +
      (v.actualCashValue === null
        ? fact("Depreciation", v.needsAge ? "Needs age" : "Needs depreciation basis") +
          fact("Actual cash value", v.needsAge ? "Needs age" : "Needs depreciation basis")
        : fact("Age used", esc(item.ageYears) + " years (" + esc(String(item.ageBasis).toLowerCase()) + ")") +
          fact("Usually lasts", esc(item.usefulLifeYears) + " years, cap " + esc(item.depreciationCapPercent) + " percent, both as stated on this item") +
          fact("Depreciation", (v.depreciationPercent * 100).toFixed(1) + ' percent, <span class="money">' + money(v.depreciation) + "</span>") +
          fact("Actual cash value", '<span class="money">' + money(v.actualCashValue) + "</span>")) +
      fact("How depreciation was figured", trimmed(item.depreciationBasis) ? esc(item.depreciationBasis) : "Needs depreciation basis") +
      "</dl>" +
      (v.needsAge ? '<div class="banner hold" style="margin-top:14px"><strong>Replacement cost stands. Actual cash value needs an age.</strong>Age, or how the age is known, is missing for this item, so nothing is taken off and nothing is guessed.</div>' : "") +
      (v.needsBasis ? '<div class="banner hold" style="margin-top:14px"><strong>Needs depreciation basis.</strong>How long it usually lasts, the cap, and the written basis all have to be stated. No default life and no house cap are invented here, so actual cash value is not shown.</div>' : "") +
      '<p class="muted small">The price itself lives on the Pricing Link tab, with its source.</p></section>';
  }
  return holdBanner() + body +
    '<section class="card"><h2>Everything together</h2><dl class="facts">' +
    fact("Items priced", s.priced + " of " + s.inScope) +
    fact("Items not priced yet", String(s.unpriced)) +
    fact(s.ready ? "Final total to replace" : "Priced subtotal to replace", '<span class="money">' + money(s.replacement) + "</span>") +
    fact("Depreciation on valued items", '<span class="money">' + money(s.depreciation) + "</span>") +
    fact("Actual cash value, valued items", '<span class="money">' + money(s.actualCashValue) + "</span>") +
    fact("Priced items still needing an age", String(s.needsAge)) +
    fact("Priced items needing a depreciation basis", String(s.needsBasis)) +
    fact("Money held back", '<span class="money">' + money(s.heldMoney) + "</span>") +
    fact("Price checks that are old", String(s.stale)) +
    fact("Pricing links that are dead", String(s.dead)) +
    fact("Items with no photo and no reason", String(s.noPhoto)) +
    fact("Items whose how many needs fixing", String(s.badQuantity)) +
    fact("Item ids that appear more than once", s.duplicateIds.length ? esc(s.duplicateIds.join(", ")) : "None") +
    fact("Held back", String(s.held)) +
    fact("Left out", String(s.excluded)) +
    "</dl>" +
    (s.unpriced ? '<p><strong>Not priced yet:</strong> ' + esc(s.unpricedNames.join(", ")) + "</p>" : "") +
    "</section>";
}

function paidTab(item) {
  var p = item.paid || { status: "Not yet checked" };
  var known = p.amount !== null && p.amount !== undefined && p.amount !== "";
  return '<section class="card"><h2>What she paid</h2>' +
    '<p class="muted">What she actually paid back then. It is never filled in from today\'s price, and Unknown is a fine, honest answer.</p>' +
    '<dl class="facts">' +
    fact("What we know", esc(p.status || "Not yet checked")) +
    fact("Amount paid", known ? '<span class="money">' + money(p.amount) + "</span>" + (p.scope ? " (" + esc(p.scope.toLowerCase()) + ")" : "") : "Unknown") +
    fact("When", esc(unknownOr(p.when))) +
    fact("Where", esc(unknownOr(p.where))) +
    fact("How we know", esc(unknownOr(p.sourceKind))) +
    fact("How sure we are", p.confidence ? esc(confidenceWords(p.confidence)) : "Not stated") +
    (p.notes ? fact("Notes", esc(p.notes)) : "") +
    "</dl>" +
    '<div class="row" style="margin-top:14px"><button type="button" data-action="paid-unknown">Unknown. Move on</button></div></section>' +
    '<section class="card"><h2>Fast entry</h2><p class="muted">Fill in only what is truly known. A year by itself is fine.</p>' +
    '<form id="paid-form" novalidate><div id="form-error"></div>' +
    '<label>Amount paid<span class="hint">Leave it empty if the amount is not known.</span><input name="amount" type="number" inputmode="decimal" min="0" step="0.01" value="' + esc(known ? p.amount : "") + '"></label>' +
    '<label>That amount was for<select name="scope">' +
      ["", "For this one item", "For the set", "For the whole lot"].map(function (o) {
        return '<option value="' + esc(o) + '"' + (p.scope === o ? " selected" : "") + ">" + (o || "Pick one if an amount is entered") + "</option>";
      }).join("") + "</select></label>" +
    '<label>When<span class="hint">A year, a month and year, or a full date. Whatever is truly known.</span><input name="when" type="text" value="' + esc(p.when || "") + '" placeholder="2019"></label>' +
    '<label>Where<input name="where" type="text" value="' + esc(p.where || "") + '" placeholder="Store or seller"></label>' +
    '<label>How we know<select name="sourceKind">' +
      ["", "Receipt", "Card or bank statement", "Order record", "Warranty or manual", "Photo of the tag", "Her word", "Other record"].map(function (o) {
        return '<option value="' + esc(o) + '"' + (p.sourceKind === o ? " selected" : "") + ">" + (o || "Pick one if anything is known") + "</option>";
      }).join("") + "</select></label>" +
    '<label>How sure are we<select name="confidence">' +
      [["", "Not stated"], ["High", "We are sure"], ["Medium", "Fairly sure"], ["Low", "Not very sure"]].map(function (o) {
        return '<option value="' + o[0] + '"' + (p.confidence === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
      }).join("") + "</select></label>" +
    '<label>Notes<textarea name="notes">' + esc(p.notes || "") + "</textarea></label>" +
    '<button type="submit" class="primary huge">Save what she paid</button></form></section>';
}

function itemScreen(item) {
  var tabs = [["description", "Description"], ["pricing", "Pricing Link"], ["value", "Value"], ["paid", "What She Paid"]];
  var body = activeTab === "pricing" ? pricingTab(item)
    : activeTab === "value" ? valueTab(item)
    : activeTab === "paid" ? paidTab(item)
    : descriptionTab(item);
  return '<button type="button" class="quiet back" data-action="go-items">Back to items</button>' +
    "<h1>" + esc(item.name) + sampleTag(item) + "</h1>" +
    '<p class="lead">' + esc(unknownOr(item.room)) + " &middot; " + esc(item.quantity) + " &middot; " + esc(unknownOr(item.category)) + "</p>" +
    itemPills(item) +
    '<div class="tabs" role="tablist">' + tabs.map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (activeTab === t[0]) + '" data-action="tab" data-tab="' + t[0] + '">' +
        t[1] + "<small>" + esc(tabBadge(item, t[0])) + "</small></button>";
    }).join("") + "</div>" + body;
}

function options(list, current) {
  return list.map(function (o) {
    var value = Array.isArray(o) ? o[0] : o, label = Array.isArray(o) ? o[1] : o;
    return '<option value="' + esc(value) + '"' + (current === value ? " selected" : "") + ">" + esc(label) + "</option>";
  }).join("");
}
function field(label, name, value, hint, type) {
  return "<label>" + label + (hint ? '<span class="hint">' + hint + "</span>" : "") +
    '<input name="' + name + '" type="' + (type || "text") + '" value="' + esc(value === null || value === undefined ? "" : value) + '"></label>';
}

function photoPickHtml(photo, chosen) {
  return '<label class="check"><input type="checkbox" name="photoIds" value="' + esc(photo.id) + '"' +
    (chosen.indexOf(photo.id) >= 0 ? " checked" : "") + "><span>" + esc(photo.name) +
    " (" + esc(fileDateWords(photo)) + ")</span></label>";
}
function formScreen() {
  var item = editingId ? findItem(editingId) : null;
  var i = item || { name: "", description: "", brand: "", model: "", material: "", size: "", color: "",
    quantity: 1, room: "", condition: "Unknown", damage: "", disposition: "Non-salvageable",
    ageYears: null, ageBasis: "", category: "", confidence: "Medium", usefulLifeYears: null,
    depreciationCapPercent: null, depreciationBasis: "", noPhotoReason: "", photoIds: [], photoNames: [] };
  var chosen = i.photoIds || [];
  photoPickShown = Math.min(40, allPhotoMeta.length);
  var photoPicks = allPhotoMeta.length
    ? '<label>Photos for this item<span class="hint">Every saved photo can be picked, newest first. Tick the ones that show this item.</span></label>' +
      '<p class="muted" id="photo-pick-count">Showing ' + photoPickShown + " of " + allPhotoMeta.length + " saved photos.</p>" +
      '<div id="photo-picks">' +
      allPhotoMeta.slice(0, photoPickShown).map(function (p) { return photoPickHtml(p, chosen); }).join("") +
      "</div>" +
      (allPhotoMeta.length > photoPickShown
        ? '<div class="row"><button type="button" data-action="show-more-photos" id="show-more-photos">Show more photos</button></div>' : "")
    : '<p class="muted">No saved photos on this device yet. Add photos on Home and they can be ticked here.</p>';
  return "<h1>" + (item ? "Change item" : "Add an item") + "</h1>" +
    '<p class="lead">Only what is truly known. Anything left empty shows as Unknown, and that is honest.</p>' +
    '<section class="card"><form id="item-form" novalidate><div id="form-error"></div>' +
    field("Item name", "name", i.name, "Short and plain. This one is needed.") +
    '<label>Full description<textarea name="description">' + esc(i.description) + "</textarea></label>" +
    field("Brand", "brand", i.brand, "Only if it is seen or written down. Never guessed from the style.") +
    field("Model", "model", i.model) +
    field("Material", "material", i.material) +
    field("Size", "size", i.size, "For example: 84 inches wide.") +
    field("Color", "color", i.color) +
    '<label>How many<input name="quantity" type="number" inputmode="numeric" min="1" step="1" value="' + esc(i.quantity) + '"></label>' +
    field("Room", "room", i.room, "Leave empty and it shows as Unknown, never hidden.") +
    field("Category", "category", i.category, "Furniture, clothing, electronics, and so on.") +
    '<label>Condition before the loss<select name="condition">' + options(["Unknown", "Excellent", "Good", "Fair", "Worn"], i.condition) + "</select></label>" +
    field("Damage", "damage", i.damage, "Water, mold, smoke, breakage, missing, other, none.") +
    '<label>What happens to it<select name="disposition">' + options(["Non-salvageable", "Salvageable", "Needs cleaning", "Stored", "Held", "Excluded"], i.disposition) + "</select></label>" +
    '<label>Age in years<span class="hint">Leave empty if the age is Unknown.</span><input name="ageYears" type="number" inputmode="decimal" min="0" step="0.5" value="' + esc(i.ageYears === null ? "" : i.ageYears) + '"></label>' +
    '<label>How the age is known<select name="ageBasis">' + options([["", "Not stated"], "Documented", "Her word", "Estimated"], i.ageBasis) + "</select></label>" +
    '<label>How sure are we<select name="confidence">' + options([["High", "We are sure"], ["Medium", "Fairly sure"], ["Low", "Not very sure"]], i.confidence) + "</select></label>" +
    '<label>How long this kind of item usually lasts, in years<span class="hint">Only from a stated basis. Leave empty and actual cash value shows Needs depreciation basis. Nothing is defaulted.</span><input name="usefulLifeYears" type="number" inputmode="numeric" min="1" step="1" value="' + esc(i.usefulLifeYears === null || i.usefulLifeYears === undefined ? "" : i.usefulLifeYears) + '"></label>' +
    '<label>Depreciation cap, percent<span class="hint">The most the stated basis ever takes off. Leave empty if no basis states one.</span><input name="depreciationCapPercent" type="number" inputmode="decimal" min="0" max="100" step="1" value="' + esc(i.depreciationCapPercent === null || i.depreciationCapPercent === undefined ? "" : i.depreciationCapPercent) + '"></label>' +
    field("How depreciation is figured", "depreciationBasis", i.depreciationBasis, "The table or written basis, in plain words an adjuster can follow.") +
    field("Why there is no photo", "noPhotoReason", i.noPhotoReason, "Only if there truly is no photo.") +
    photoPicks +
    '<button type="submit" class="primary huge" style="margin-top:18px">' + (item ? "Save the changes" : "Save the item") + "</button>" +
    "</form></section>" +
    (item ? '<div class="row"><button type="button" class="danger" data-action="delete-item" data-id="' + esc(item.id) + '">Remove this item</button></div>' : "");
}

function completeness() {
  var s = claimSummary();
  var lines = [];
  lines.push(s.priced + " of " + s.inScope + " items priced.");
  if (s.unpriced) lines.push(s.unpriced + " not priced yet: " + s.unpricedNames.join(", ") + ".");
  if (s.stale) lines.push(s.stale + " price check" + (s.stale === 1 ? " is" : "s are") + " older than " + STALE_DAYS + " days (" + s.staleNames.join(", ") + "). An old price blocks a final total until it is checked again.");
  if (s.dead) lines.push(s.dead + " pricing link" + (s.dead === 1 ? " is" : "s are") + " dead (" + s.deadNames.join(", ") + "). A dead link price blocks a final total. The snapshot is kept as evidence.");
  if (s.badQuantity) lines.push(s.badQuantity + (s.badQuantity === 1 ? " item does" : " items do") + " not say how many in whole numbers, 1 or more (" + s.badQuantityNames.join(", ") + "). No money is figured for " + (s.badQuantity === 1 ? "it" : "them") + ".");
  if (s.duplicates) lines.push("The same item id appears more than once (" + s.duplicateIds.join(", ") + "). Repeats are not counted again, and there is no final total until that is fixed.");
  if (s.needsAge) lines.push(s.needsAge + " priced item" + (s.needsAge === 1 ? " needs" : "s need") + " an age before actual cash value is complete.");
  if (s.noPhoto) lines.push(s.noPhoto + " item" + (s.noPhoto === 1 ? " has" : "s have") + " no photo and no reason written: " + s.noPhotoNames.join(", ") + ". That blocks a final total.");
  var paidUnknown = items.filter(function (i) { return i.paid && i.paid.status === "Unknown"; }).length;
  var paidUnchecked = items.filter(function (i) { return !i.paid || i.paid.status === "Not yet checked"; }).length;
  if (paidUnknown) lines.push("What she paid is Unknown on " + paidUnknown + " item" + (paidUnknown === 1 ? "" : "s") + ". That is allowed and it prints as Unknown.");
  if (paidUnchecked) lines.push("What she paid has not been checked on " + paidUnchecked + " item" + (paidUnchecked === 1 ? "" : "s") + ".");
  if (s.needsBasis) lines.push(s.needsBasis + " priced item" + (s.needsBasis === 1 ? " needs" : "s need") + " a depreciation basis before actual cash value is complete. No basis is invented.");
  if (s.held) lines.push(s.held + " item" + (s.held === 1 ? " is" : "s are") + " held back (" + s.heldNames.join(", ") + "). Held items block a final total and their money is kept separate.");
  if (s.excluded) lines.push(s.excluded + " item" + (s.excluded === 1 ? " is" : "s are") + " left out on purpose.");
  var waiting = Math.max(0, queueCount - failedQueueCount);
  lines.push(photoCount + " photo" + (photoCount === 1 ? "" : "s") + " saved on this device" +
    (waiting ? ", " + waiting + " still waiting to finish saving" : "") +
    ((failedQueueCount + failedFiles.length) ? ", and " + (failedQueueCount + failedFiles.length) + " failed and kept for Try again" : "") + ".");
  return lines;
}

function exportScreen() {
  var s = claimSummary();
  return "<h1>Check and download</h1>" + sampleBanner() + holdBanner() +
    '<section class="card"><h2>Is it complete?</h2><ul class="plain">' +
    completeness().map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("") + "</ul>" +
    (s.ready
      ? '<p><strong>Every item in scope is priced and none are held.</strong> Final total to replace: <span class="money">' + money(s.replacement) + "</span>.</p>"
      : "<p><strong>Not ready to send.</strong> You can still download the working file for yourself. It will say plainly what is blocking it, and it carries no final total.</p>") +
    "</section>" +
    '<section class="card"><h2>The file</h2>' +
    '<p class="muted">One row per item, with all four tabs and the photo names: description, pricing link with its source and date, value, and what she paid or Unknown. Nothing is sent anywhere. The file downloads to this device only.</p>' +
    '<button type="button" class="primary huge" data-action="download-csv">Download the spreadsheet</button>' +
    '<p class="muted small" style="margin-top:10px">It opens in Excel, Numbers, and Google Sheets.</p></section>' +
    '<section class="card"><h2>Backup of the items</h2>' +
    '<p class="muted">Items live on this device only. Download a backup file and keep it somewhere safe, or bring it to another phone, iPad, or computer and restore it there. Restoring never writes over an item that is already here: the copy already on this device stands, and only new items are added. Photos stay on the device that took them in; the backup carries the item details and the photo names.</p>' +
    '<div class="row"><button type="button" class="primary huge" data-action="download-backup">Download a backup</button>' +
    '<button type="button" class="huge" data-action="restore-backup">Restore a backup</button></div>' +
    '<p class="muted small" id="backup-words" style="margin-top:10px"></p></section>';
}

/* ---------- download ---------- */

function csvCell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  var text = String(v);
  // Formula injection guard, same rule as the server: a spreadsheet must
  // never run a description. Leading equals, plus, minus, at sign, tab, or
  // carriage return, after any whitespace, gets a plain apostrophe in front.
  if (/^\s*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
function buildCsv() {
  var head = ["Item ID", "Sample data", "Item name", "Description", "Brand", "Model", "Material", "Size", "Color",
    "Quantity", "Room", "Category", "Condition before loss", "Damage", "Disposition", "Age years", "Age basis",
    "How sure we are", "Photo names", "No photo reason",
    "Priced or not", "Price for one", "Store or source", "Pricing link", "Where seen in person", "Product name",
    "Date checked", "Checked by", "Snapshot note", "Price check old", "Kind of price", "Why this one matches", "Honest differences",
    "Replacement cost", "Usually lasts years", "Depreciation cap percent", "Depreciation percent", "Depreciation amount", "Actual cash value",
    "How depreciation was figured",
    "What she paid status", "Amount paid", "Amount was for", "When bought", "Where bought", "How we know",
    "Paid how sure", "Paid notes"];
  var rows = items.map(function (i) {
    var v = itemValue(i);
    var p = v.priced ? i.pricing : {}, paid = i.paid || {};
    var needsWords = v.needsAge ? "Needs age" : v.needsBasis ? "Needs depreciation basis" : "";
    var paidKnown = paid.amount !== null && paid.amount !== undefined && paid.amount !== "";
    // Unknown and Not yet checked export as that one plain status and nothing
    // else. No amount, date, place, source, confidence, or note rides along,
    // however the record got saved. Unknown is never backfilled.
    var paidStatus = paid.status || "Not yet checked";
    var paidBlank = paidStatus === "Unknown" || paidStatus === "Not yet checked";
    return [i.id, i.sample ? "Sample" : "", i.name, i.description, unknownOr(i.brand), unknownOr(i.model),
      unknownOr(i.material), unknownOr(i.size), unknownOr(i.color), i.quantity, unknownOr(i.room),
      unknownOr(i.category), unknownOr(i.condition), unknownOr(i.damage), i.disposition,
      i.ageYears === null || i.ageYears === "" ? "Unknown" : i.ageYears, i.ageBasis || "",
      confidenceWords(i.confidence), (i.photoNames || []).join("; "), i.noPhotoReason || "",
      v.priced ? "Priced" : "Not priced yet", v.priced ? v.unit.toFixed(2) : "", p.sourceName || "", p.url || "",
      p.whereSeen || "", p.productTitle || "", p.dateChecked || "", p.checkedBy || "",
      p.snapshot ? p.snapshot.note || "" : "", v.priced ? (priceLinkDead(i) ? "Link dead, check again" : priceIsOld(i) ? "Yes, check again" : "No") : "",
      p.kind || "", p.why || "", p.differences || "",
      v.priced ? v.replacement.toFixed(2) : "",
      i.usefulLifeYears === null || i.usefulLifeYears === undefined ? "" : i.usefulLifeYears,
      i.depreciationCapPercent === null || i.depreciationCapPercent === undefined ? "" : i.depreciationCapPercent,
      v.actualCashValue !== null && v.actualCashValue !== undefined ? (v.depreciationPercent * 100).toFixed(1) : (v.priced ? needsWords : ""),
      v.actualCashValue !== null && v.actualCashValue !== undefined ? v.depreciation.toFixed(2) : "",
      v.actualCashValue !== null && v.actualCashValue !== undefined ? v.actualCashValue.toFixed(2) : (v.priced ? needsWords : ""),
      i.depreciationBasis || "",
      paidStatus,
      paidBlank ? "" : (paidKnown ? Number(paid.amount).toFixed(2) : "Unknown"),
      paidBlank ? "" : paid.scope || "",
      paidBlank ? "" : unknownOr(paid.when),
      paidBlank ? "" : unknownOr(paid.where),
      paidBlank ? "" : unknownOr(paid.sourceKind),
      paidBlank ? "" : (paid.confidence ? confidenceWords(paid.confidence) : ""),
      paidBlank ? "" : paid.notes || ""];
  });
  return [head].concat(rows).map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n";
}
function downloadCsv() {
  var blob = new Blob(["﻿" + buildCsv()], { type: "text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "packout-items-" + todayISO() + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
}

/* ---------- backup of the items, off this device and back ---------- */

function buildBackup() {
  return JSON.stringify({
    kind: "packout-items-backup", version: 1, savedAt: new Date().toISOString(),
    itemCount: items.length, items: items
  }, null, 2);
}
function parseBackup(text) {
  // A backup that does not check out is refused whole. Nothing half loads.
  var raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error("That file is not a PackOut backup. Nothing was restored."); }
  if (!raw || raw.kind !== "packout-items-backup" || raw.version !== 1 || !Array.isArray(raw.items))
    throw new Error("That file is not a PackOut backup. Nothing was restored.");
  raw.items.forEach(function (i) {
    if (!i || typeof i.id !== "string" || !i.id || typeof i.name !== "string")
      throw new Error("That backup holds an item with no id or no name. Nothing was restored.");
  });
  return raw.items;
}
function restoreBackup(text) {
  var incoming = parseBackup(text);
  var seen = Object.create(null);
  items.forEach(function (i) { seen[i.id] = true; });
  var added = 0, skipped = 0;
  incoming.forEach(function (i) {
    if (seen[i.id]) { skipped += 1; return; }  // the copy already here stands, never overwritten
    seen[i.id] = true; items.push(i); added += 1;
  });
  if (added) saveItems();
  return { added: added, skipped: skipped };
}
function downloadBackup() {
  var blob = new Blob([buildBackup()], { type: "application/json" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "packout-backup-" + todayISO() + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
}
function pickBackupFile() {
  var input = document.createElement("input");
  input.type = "file"; input.accept = ".json,application/json";
  input.addEventListener("change", function () {
    var file = input.files && input.files[0];
    if (!file) return;
    var done = function (text) {
      var words = document.getElementById("backup-words");
      try {
        var r = restoreBackup(text);
        if (words) words.textContent = "Backup restored. " + r.added + " new item" + (r.added === 1 ? "" : "s") +
          " added" + (r.skipped ? ", " + r.skipped + " already here and left exactly as they were" : "") + ".";
        render();
        var w2 = document.getElementById("backup-words");
        if (w2 && words) w2.textContent = words.textContent;
      } catch (e) {
        var w3 = document.getElementById("backup-words");
        if (w3) w3.textContent = e && e.message ? String(e.message) : "That file could not be restored.";
      }
    };
    if (file.text) file.text().then(done);
    else { var reader = new FileReader(); reader.onload = function () { done(String(reader.result || "")); }; reader.readAsText(file); }
  });
  input.click();
}

/* ---------- saving forms, with the honesty rules ---------- */

function showErrors(errors) {
  var box = document.getElementById("form-error");
  if (!box) return;
  box.innerHTML = errors.length
    ? '<div class="error" role="alert"><strong>Not saved yet. Here is what is missing:</strong><ul>' +
      errors.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul></div>"
    : "";
  if (errors.length) box.scrollIntoView({ behavior: "smooth", block: "center" });
}
function formValues(form) {
  var data = new FormData(form), out = {};
  data.forEach(function (value, key) {
    if (out[key] === undefined) out[key] = value;
    else if (Array.isArray(out[key])) out[key].push(value);
    else out[key] = [out[key], value];
  });
  return out;
}
function trimmed(v) { return String(v === null || v === undefined ? "" : v).trim(); }

function saveItemForm(form) {
  var f = formValues(form), errors = [];
  var quantity = parseInt(f.quantity, 10);
  var age = trimmed(f.ageYears) === "" ? null : Number(f.ageYears);
  var life = trimmed(f.usefulLifeYears) === "" ? null : Number(f.usefulLifeYears);
  var cap = trimmed(f.depreciationCapPercent) === "" ? null : Number(f.depreciationCapPercent);
  if (!trimmed(f.name)) errors.push("The item needs a name.");
  if (!(quantity >= 1)) errors.push("How many must be 1 or more.");
  if (age !== null && !(age >= 0)) errors.push("Age cannot be below zero. Leave it empty for Unknown.");
  if (life !== null && !(life > 0)) errors.push("How long this kind of item usually lasts must be more than zero years, or empty for Needs depreciation basis.");
  if (cap !== null && !(cap >= 0 && cap <= 100)) errors.push("The depreciation cap must be between 0 and 100 percent, or empty.");
  if (errors.length) return showErrors(errors);

  var existing = editingId ? findItem(editingId) : null;
  var picked = f.photoIds === undefined ? [] : (Array.isArray(f.photoIds) ? f.photoIds : [f.photoIds]);
  // Only picks actually on screen can be unticked. Photos further down the
  // Show more list keep their tick even if this save never showed them.
  var shownIds = Array.prototype.map.call(
    document.querySelectorAll('input[name="photoIds"]'), function (box) { return box.value; });
  var keptIds = (existing ? existing.photoIds || [] : []).filter(function (id) { return shownIds.indexOf(id) < 0; });
  var photoIds = keptIds.concat(picked);
  var nameById = {};
  allPhotoMeta.forEach(function (p) { nameById[p.id] = p.name; });
  var oldNames = {};
  if (existing) (existing.photoIds || []).forEach(function (id, idx) { oldNames[id] = (existing.photoNames || [])[idx]; });
  var photoNames = photoIds.map(function (id) { return nameById[id] || oldNames[id] || "Saved photo"; });
  if (existing && !(existing.photoIds || []).length && !photoIds.length) photoNames = existing.photoNames || [];

  var item = existing || { id: newId("ITEM"), sample: false, pricing: null,
    paid: { status: "Not yet checked", amount: null, scope: "", when: "", where: "", sourceKind: "", confidence: "", notes: "" } };
  ["name", "description", "brand", "model", "material", "size", "color", "room", "category", "condition",
   "damage", "disposition", "ageBasis", "confidence", "depreciationBasis", "noPhotoReason"]
    .forEach(function (key) { item[key] = trimmed(f[key]); });
  item.quantity = quantity; item.ageYears = age; item.usefulLifeYears = life; item.depreciationCapPercent = cap;
  item.photoIds = photoIds; item.photoNames = photoNames;
  if (!existing) items.push(item);
  saveItems();
  selectedId = item.id; editingId = null; view = "item"; activeTab = "description"; render();
}

function savePricingForm(form) {
  var item = findItem(selectedId); if (!item) return;
  var f = formValues(form), errors = [];
  var price = trimmed(f.price) === "" ? null : Number(f.price);
  if (price === null || !(price > 0)) errors.push("The price for one.");
  if (!trimmed(f.sourceName)) errors.push("The store or source name. No price without a source.");
  if (!trimmed(f.url) && !trimmed(f.whereSeen)) errors.push("The pricing link, or where you saw it in person.");
  if (trimmed(f.url) && !/^https?:\/\/\S+\.\S+/.test(trimmed(f.url))) errors.push("A full pricing link, starting with https.");
  if (!trimmed(f.productTitle)) errors.push("The product name at the store, exactly as shown.");
  if (!trimmed(f.checkedBy)) errors.push("Who checked this price.");
  if (!trimmed(f.dateChecked)) errors.push("The date the price was checked.");
  if (!trimmed(f.why)) errors.push("Why this one matches, in one plain sentence.");
  if (errors.length) return showErrors(errors);
  // Snapshot note recorded automatically at save: product title, price text,
  // and date. If the link dies later, the evidence still stands here.
  var snapshot = { title: trimmed(f.productTitle), priceText: money(round2(price)),
    date: trimmed(f.dateChecked) };
  snapshot.note = snapshot.title + " | " + snapshot.priceText + " | checked " + snapshot.date;
  item.pricing = { price: round2(price), sourceName: trimmed(f.sourceName), url: trimmed(f.url),
    whereSeen: trimmed(f.whereSeen), productTitle: trimmed(f.productTitle), dateChecked: trimmed(f.dateChecked),
    checkedBy: trimmed(f.checkedBy), snapshot: snapshot,
    kind: trimmed(f.kind), why: trimmed(f.why), differences: trimmed(f.differences) };
  saveItems(); render();
}

function savePaidForm(form) {
  var item = findItem(selectedId); if (!item) return;
  var f = formValues(form), errors = [];
  var amount = trimmed(f.amount) === "" ? null : Number(f.amount);
  var anyFact = amount !== null || trimmed(f.when) || trimmed(f.where);
  if (amount !== null && !(amount >= 0)) errors.push("The amount paid cannot be below zero.");
  if (amount !== null && !trimmed(f.scope)) errors.push("Whether that amount was for one item, the set, or the whole lot.");
  if (anyFact && !trimmed(f.sourceKind)) errors.push("How we know. A receipt, a statement, her word, or another record.");
  if (errors.length) return showErrors(errors);
  item.paid = {
    status: amount !== null ? "Known" : (anyFact ? "Partly known" : "Unknown"),
    amount: amount === null ? null : round2(amount), scope: trimmed(f.scope), when: trimmed(f.when),
    where: trimmed(f.where), sourceKind: trimmed(f.sourceKind), confidence: trimmed(f.confidence),
    notes: trimmed(f.notes)
  };
  saveItems(); render();
}

/* ---------- wiring ---------- */

function render() {
  var item = selectedId ? findItem(selectedId) : null;
  if (view === "item" && !item) view = "items";
  app.innerHTML = view === "items" ? itemsScreen()
    : view === "item" ? itemScreen(item)
    : view === "form" ? formScreen()
    : view === "export" ? exportScreen()
    : homeScreen();
  var current = view === "item" ? "items" : view === "form" ? (editingId ? "items" : "add") : view;
  document.querySelectorAll("[data-nav]").forEach(function (b) {
    if (b.getAttribute("data-nav") === current) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (view === "home") paintUpload();
  window.scrollTo(0, 0);
}

document.addEventListener("click", function (event) {
  var nav = event.target.closest("[data-nav]");
  if (nav) {
    var target = nav.getAttribute("data-nav");
    if (target === "add") { editingId = null; view = "form"; }
    else view = target;
    render(); return;
  }
  var button = event.target.closest("[data-action]");
  if (!button) return;
  var action = button.getAttribute("data-action");
  if (action === "add-photos") photoInput.click();
  else if (action === "pause-upload") { upload.paused = true; paintUpload(); }
  else if (action === "resume-upload") resumeQueue();
  else if (action === "retry-failed") retryFailedPhotos();
  else if (action === "show-more-photos") {
    // Append the next page in place. The form is never re-rendered, so typed
    // details and ticks already made stay exactly as they are.
    var box = document.getElementById("photo-picks");
    var current = editingId ? (findItem(editingId) || {}).photoIds || [] : [];
    var next = allPhotoMeta.slice(photoPickShown, photoPickShown + 40);
    photoPickShown += next.length;
    if (box) box.insertAdjacentHTML("beforeend", next.map(function (p) { return photoPickHtml(p, current); }).join(""));
    var count = document.getElementById("photo-pick-count");
    if (count) count.textContent = "Showing " + photoPickShown + " of " + allPhotoMeta.length + " saved photos.";
    if (photoPickShown >= allPhotoMeta.length) button.remove();
  }
  else if (action === "go-items") { view = "items"; render(); }
  else if (action === "go-export") { view = "export"; render(); }
  else if (action === "go-add") { editingId = null; view = "form"; render(); }
  else if (action === "open-item") { selectedId = button.getAttribute("data-id"); activeTab = "description"; view = "item"; render(); }
  else if (action === "tab") { activeTab = button.getAttribute("data-tab"); render(); }
  else if (action === "edit-item") { editingId = button.getAttribute("data-id"); view = "form"; render(); }
  else if (action === "delete-item") {
    var gone = findItem(button.getAttribute("data-id"));
    if (gone && confirm("Remove " + gone.name + "? This cannot be undone.")) {
      items = items.filter(function (i) { return i.id !== gone.id; });
      saveItems(); editingId = null; selectedId = null; view = "items"; render();
    }
  }
  else if (action === "paid-unknown") {
    var item = findItem(selectedId);
    if (item) {
      item.paid = { status: "Unknown", amount: null, scope: "", when: "", where: "", sourceKind: "", confidence: "", notes: (item.paid && item.paid.notes) || "" };
      saveItems(); render();
    }
  }
  else if (action === "price-dead" || action === "price-live") {
    var pricedItem = findItem(selectedId);
    if (pricedItem && pricedItem.pricing) {
      pricedItem.pricing.status = action === "price-dead" ? "dead_link" : "current";
      delete pricedItem.pricing.deadLink;
      saveItems(); render();
    }
  }
  else if (action === "clear-samples") {
    if (confirm("Clear the four sample items? Your own items and photos stay.")) {
      items = items.filter(function (i) { return !i.sample; });
      saveItems(); selectedId = null; if (view === "item") view = "items"; render();
    }
  }
  else if (action === "download-csv") downloadCsv();
  else if (action === "download-backup") downloadBackup();
  else if (action === "restore-backup") pickBackupFile();
});

document.addEventListener("submit", function (event) {
  event.preventDefault();
  if (event.target.id === "item-form") saveItemForm(event.target);
  else if (event.target.id === "pricing-form") savePricingForm(event.target);
  else if (event.target.id === "paid-form") savePaidForm(event.target);
});

photoInput.addEventListener("change", function () {
  startUpload(photoInput.files);
  photoInput.value = "";
});

function paintNet() {
  document.getElementById("net-status").textContent = navigator.onLine ? "Ready" : "No signal. Still working";
}
window.addEventListener("online", paintNet);
window.addEventListener("offline", paintNet);
paintNet();

if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("sw.js").catch(function () { /* the app still works this visit */ });
}

refreshPhotoState().then(render);
render();
