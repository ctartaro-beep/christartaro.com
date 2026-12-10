// Password lock for the albums list. The list is stored only as albums.enc.json,
// encrypted with AES-256-GCM using a key derived from the password (PBKDF2-SHA256).
// Works the same in browsers and in Node 18+ (globalThis.crypto).
(function (root) {
  "use strict";
  var ITER = 310000;
  var enc = new TextEncoder(), dec = new TextDecoder();
  var b64 = function (buf) {
    var s = "", a = new Uint8Array(buf);
    for (var i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  };
  var unb64 = function (s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
  async function key(password, salt, iter) {
    var base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: iter },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function lock(albums, password) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    var k = await key(password, salt, ITER);
    var ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, k, enc.encode(JSON.stringify(albums)));
    return { v: 1, kdf: "PBKDF2-SHA256", iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(ct) };
  }
  // Throws if the password is wrong.
  async function unlock(box, password) {
    var k = await key(password, unb64(box.salt), box.iter);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k, unb64(box.data));
    return JSON.parse(dec.decode(pt));
  }
  // The cover pictures live in covers.enc.json, locked with a random key that is
  // kept inside the password-locked list, so they open only after the password.
  async function openCovers(box, rawKey) {
    var k = await crypto.subtle.importKey("raw", unb64(rawKey), "AES-GCM", false, ["decrypt"]);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, k, unb64(box.data));
    return JSON.parse(dec.decode(pt)).items;
  }
  // The unlocked data is a list of albums. Its first entry may be a settings entry
  // ({ _meta: true, coversKey }) that pages built before the pictures skip, since it
  // is hidden and has no link. An object { albums, coversKey } is also accepted.
  function albumsOf(data) {
    if (Array.isArray(data)) return data.filter(function (a) { return !(a && a._meta); });
    return (data && data.albums) || [];
  }
  function settingsOf(data) {
    if (Array.isArray(data)) { for (var i = 0; i < data.length; i++) if (data[i] && data[i]._meta) return data[i]; return {}; }
    return data || {};
  }
  function withAlbums(data, albums) {
    if (!data) return albums;
    if (Array.isArray(data)) { var m = data.filter(function (a) { return a && a._meta; }); return m.concat(albums); }
    var out = {}; for (var k in data) out[k] = data[k]; out.albums = albums; return out;
  }
  root.AlbumLock = { lock: lock, unlock: unlock, openCovers: openCovers, albumsOf: albumsOf, settingsOf: settingsOf, withAlbums: withAlbums, unb64: unb64 };
})(typeof window !== "undefined" ? window : globalThis);
