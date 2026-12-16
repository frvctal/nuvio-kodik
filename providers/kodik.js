let cachedToken = null;
let cachedEndpoint = null;

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

// Опционально: впиши часть названия нужной студии в нижнем регистре (например, "anilibria" или "студийная банда"),
// для приоритета при равном качестве и типе перевода
const MY_STUDIO = "";
const ONLY_MY_STUDIO = false;

const PREFERRED_STUDIOS = [
  "anidub",
  "anilibria",
  "aniliberty",
  "студийная банда",
  "studioband",
  "shiza",
  "animevost",
  "дубляж",
  "reanimedia",
  "dream cast",
  "kansai",
  "sovetromantica"
];

function decodeBase64(str) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  let output = "";
  str = str.replace(/[^A-Za-z0-9+/=]/g, "");
  // Kodik omits Base64 padding. Without it, indexOf("") reads missing
  // characters as zero and appends NUL bytes that tvOS sends as %00.
  if (str.length % 4 === 1) return "";
  while (str.length % 4) str += "=";
  for (let i = 0; i < str.length; ) {
    const e1 = chars.indexOf(str.charAt(i++));
    const e2 = chars.indexOf(str.charAt(i++));
    const e3 = chars.indexOf(str.charAt(i++));
    const e4 = chars.indexOf(str.charAt(i++));
    const c1 = (e1 << 2) | (e2 >> 4);
    const c2 = ((e2 & 15) << 4) | (e3 >> 2);
    const c3 = ((e3 & 3) << 6) | e4;
    output += String.fromCharCode(c1);
    if (e3 !== 64) output += String.fromCharCode(c2);
    if (e4 !== 64) output += String.fromCharCode(c3);
  }
  return output;
}

function decryptToken(tkn) {
  if (!tkn) return null;
  const half = Math.floor(tkn.length / 2);
  const p1 = tkn.slice(0, half).split("").reverse().join("");
  const p2 = tkn.slice(half).split("").reverse().join("");
  return decodeBase64(p2) + decodeBase64(p1);
}

function getKodikToken() {
  if (cachedToken) return Promise.resolve(cachedToken);
  const url = "https://raw.githubusercontent.com/YaNesyTortiK/AnimeParsers/main/kdk_tokns/tokens.json";
  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (data) {
      const pool = [].concat(data.stable || [], data.unstable || []);
      for (let i = 0; i < pool.length; i++) {
        const item = pool[i];
        const avail = item && item.functions_availability;
        if (item && item.tokn && (!avail || avail.search_by_id || avail.search)) {
          cachedToken = decryptToken(item.tokn);
          return cachedToken;
        }
      }
      return null;
    })
    .catch(function () { return null; });
}

function getPlayerEndpoint(host, html) {
  if (cachedEndpoint) return Promise.resolve(cachedEndpoint);
  const scriptMatch = html.match(/src=["']((?:https?:)?\/\/[^"']*\/assets\/js\/app\.[^"']+\.js[^"']*|\/assets\/js\/app\.[^"']+\.js[^"']*)["']/i);
  if (!scriptMatch) return Promise.resolve("/ftor");

  let jsUrl = scriptMatch[1];
  if (jsUrl.startsWith("//")) jsUrl = "https:" + jsUrl;
  else if (jsUrl.startsWith("/")) jsUrl = "https://" + host + jsUrl;

  return fetch(jsUrl, { headers: { "User-Agent": USER_AGENT } })
    .then(function (res) { return res.text(); })
    .then(function (js) {
      const m =
        js.match(/type\s*:\s*["']POST["']\s*,\s*url\s*:\s*atob\(["']([^"']+)["']\)/i) ||
        js.match(/url\s*:\s*atob\(["']([^"']+)["']\)/i);
      if (m && m[1]) {
        const ep = decodeBase64(m[1]).trim();
        if (ep.indexOf("/") === 0) {
          cachedEndpoint = ep;
          return ep;
        }
      }
      return "/ftor";
    })
    .catch(function () { return "/ftor"; });
}

function normalizeHttps(url) {
  if (!url) return null;
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("http://")) return "https://" + url.slice(7);
  return url;
}

function decodeKodikLink(encoded) {
  if (!encoded) return null;
  if (encoded.startsWith("http") || encoded.startsWith("//")) {
    return normalizeHttps(encoded);
  }
  for (let shift = 0; shift < 26; shift++) {
    const rotated = encoded.replace(/[a-zA-Z]/g, function (c) {
      const base = c <= "Z" ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + shift) % 26) + base);
    });
    const decoded = decodeBase64(rotated);
    if (decoded.indexOf(".m3u8") !== -1 || decoded.indexOf("//") === 0 || decoded.indexOf("http") === 0) {
      return normalizeHttps(decoded);
    }
  }
  return null;
}

function getKitsuFallbackMal(kitsuId) {
  return fetch("https://kitsu.io/api/edge/anime/" + encodeURIComponent(kitsuId) + "/mappings")
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      const list = (data && data.data) || [];
      for (let i = 0; i < list.length; i++) {
        const attr = list[i] && list[i].attributes;
        if (attr && attr.externalSite === "myanimelist/anime" && attr.externalId) {
          return Number(attr.externalId);
        }
      }
      return null;
    })
    .catch(function () { return null; });
}

// Cache metadata only. Concurrent requests share the same lookup, failures can retry.
const mappingCache = new Map();
function cachedLookup(key, load) {
  const prior = mappingCache.get(key);
  if (prior && prior.until > Date.now()) return prior.value;
  const entry = { until: Date.now() + 1800000 };
  entry.value = Promise.resolve().then(load).catch(function () { return null; })
    .then(function (value) {
      if (!value && mappingCache.get(key) === entry) mappingCache.delete(key);
      return value;
    });
  if (mappingCache.size >= 24) mappingCache.delete(mappingCache.keys().next().value);
  mappingCache.set(key, entry);
  return entry.value;
}

function readJson(url) {
  return fetch(url).then(function (res) { return res.ok ? res.json() : null; })
    .catch(function () { return null; });
}

function positive(value) {
  return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
}

function parseRequest(rawId, mediaType, season, episode) {
  const parts = String(rawId || "").trim().toLowerCase().split(":");
  let source = "themoviedb";
  if (/^(kitsu|anilist|mal|tmdb|imdb)$/.test(parts[0])) {
    source = parts.shift();
    if (source === "tmdb") source = "themoviedb";
  } else if (/^tt/.test(parts[0])) source = "imdb";
  const id = parts.shift();
  if (source === "imdb" ? !/^tt\d+$/.test(id) : !positive(id)) return null;
  const scoped = source !== "themoviedb" && source !== "imdb";
  const movie = String(mediaType).toLowerCase() === "movie";
  if (parts.length > (scoped ? 1 : 2) || (movie && parts.length)) return null;
  if (parts.length === 2) season = parts.shift();
  if (parts.length) episode = parts.shift();
  if (season == null || season === "") season = 1;
  if (!movie && (!positive(episode) || !positive(season))) return null;
  return { source: source, id: id, scoped: scoped, movie: movie,
    season: movie || scoped ? 1 : Number(season), episode: movie ? 1 : Number(episode) };
}

function releases(req) {
  if (req.source === "mal") return Promise.resolve([{ myanimelist: Number(req.id) }]);
  return cachedLookup(req.source + ":" + req.id, function () {
    const route = req.scoped ? "ids?source=" + req.source + "&id=" : req.source + "?id=";
    return readJson("https://arm.haglund.dev/api/v2/" + route + req.id).then(function (data) {
      const rows = (Array.isArray(data) ? data : [data]).filter(function (row) {
        return row && positive(row.myanimelist) &&
          (!req.scoped || !row[req.source] || String(row[req.source]) === req.id);
      });
      if (rows.length) return rows;
      if (req.source !== "kitsu") return null;
      return getKitsuFallbackMal(req.id).then(function (mal) {
        return positive(mal) ? [{ myanimelist: mal }] : null;
      });
    });
  });
}

// A single TV season can cover multiple MAL releases. Only use unambiguous
// episode coordinates; do not infer parts from release years or title prefixes.
function episodeIndex(mal) {
  return cachedLookup("episodes:" + mal, function () {
    return readJson("https://api.ani.zip/mappings?mal_id=" + mal).then(function (data) {
      if (!data || !data.episodes) return null;
      const index = {};
      Object.keys(data.episodes).forEach(function (local) {
        const ep = data.episodes[local];
        if (!positive(local) || !ep || !positive(ep.seasonNumber) || !positive(ep.episodeNumber)) return;
        const key = ep.seasonNumber + ":" + ep.episodeNumber;
        index[key] = key in index ? 0 : Number(local);
      });
      return Object.keys(index).length ? index : null;
    });
  });
}

function resolveRelease(req) {
  return releases(req).then(function (rows) {
    if (!rows) return null;
    const field = req.source === "imdb" ? "thetvdb-season" : "themoviedb-season";
    const candidates = rows.filter(function (row) {
      if (req.scoped) return true;
      if (req.movie) return row.media === "MOVIE" && row["themoviedb-season"] == null;
      if (!/^(TV|ONA|SPECIAL|OVA)$/.test(row.media)) return false;
      if (row[field] == null) return req.season === 1 && /^(TV|ONA)$/.test(row.media);
      return Number(row[field]) === req.season;
    });
    const ids = candidates.map(function (row) { return Number(row.myanimelist); })
      .filter(function (id, i, all) { return i === all.indexOf(id); });
    if (ids.length === 1) return { mal: ids[0], episode: req.episode };
    if (!ids.length || ids.length > 8 || req.movie || req.scoped) return null;
    if (req.source === "themoviedb" && candidates.some(function (r) {
      return Number(r["thetvdb-season"]) !== req.season;
    })) return null;
    return Promise.all(ids.map(episodeIndex)).then(function (indices) {
      if (indices.some(function (index) { return !index; })) return null;
      const matches = [];
      indices.forEach(function (index, i) {
        const ep = index[req.season + ":" + req.episode];
        if (ep) matches.push({ mal: ids[i], episode: ep });
      });
      return matches.length === 1 ? matches[0] : null;
    });
  });
}

function searchKodik(token, queryParams) {
  const url =
    "https://kodik-api.com/search?token=" + encodeURIComponent(token) +
    "&" + queryParams +
    "&limit=100&with_episodes=true";

  return fetch(url, { method: "POST" })
    .then(function (res) { return res.json(); })
    .catch(function () { return null; });
}

// Called only after narrowing to one exact Shikimori/MAL release.
// Respect absolute numbers. Never substitute the first episode or a player root.
function getEpisodeLink(item, season, episode) {
  if (season !== 1) return null;
  if (!item.seasons || !Object.keys(item.seasons).length) {
    return item.type === "anime" && episode === 1 ? item.link : null;
  }
  const keys = Object.keys(item.seasons).filter(positive).sort(function (a,b) { return a - b; });
  let value = null;
  for (let i = 0; i < keys.length; i++) {
    const part = item.seasons[keys[i]];
    const episodes = (part && part.episodes) || {};
    const candidate = episodes[String(episode)];
    if (!candidate) continue;
    if (value) return null;
    value = candidate;
  }
  return typeof value === "string" ? value : (value && value.link);
}

function voiceScore(item) {
  const t = item.translation || {};
  const name = String(t.title || "").toLowerCase();
  if (/sub|субтит|сабы|original|оригинал/.test(name) || /sub/i.test(t.type)) return 0;
  if (t.type === "voice" || studioScore(item) || /озвуч|русский|дубляж/.test(name)) return 2;
  return 1;
}

function postVideoInfo(url, body, referer, host) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Origin": "https://" + host,
      "Referer": referer,
      "User-Agent": USER_AGENT
    },
    body: body
  })
    .then(function (res) { return res.json(); })
    .catch(function () { return null; });
}

function studioScore(item) {
  const title = ((item.translation && item.translation.title) || "").toLowerCase();
  if (MY_STUDIO && title.indexOf(MY_STUDIO.toLowerCase()) !== -1) {
    return 1000;
  }
  for (let i = 0; i < PREFERRED_STUDIOS.length; i++) {
    if (title.indexOf(PREFERRED_STUDIOS[i]) !== -1) {
      return PREFERRED_STUDIOS.length - i;
    }
  }
  return 0;
}

function extractStream(item, season, episode) {
  const translationTitle = (item.translation && item.translation.title) || "Озвучка";
  const transId = (item.translation && item.translation.id) || translationTitle;
  const animeTitle = item.title || "";
  const rawLink = getEpisodeLink(item, season, episode);
  if (!rawLink) return Promise.resolve(null);

  const fullUrl = normalizeHttps(rawLink);
  const hostMatch = fullUrl.match(/^https?:\/\/([^\/]+)/);
  const playerHost = hostMatch ? hostMatch[1] : "kodikplayer.com";
  const urlParts = fullUrl.match(/\/(seria|video)\/(\d+)\/([a-f0-9]+)/i);

  return fetch(fullUrl, { headers: { "User-Agent": USER_AGENT } })
    .then(function (res) { return res.text(); })
    .then(function (html) {
      let params = {};
      const upMatch = html.match(/urlParams\s*=\s*'(\{[^']+\})'/) || html.match(/urlParams\s*=\s*"(\{[^"]+\})"/);
      if (upMatch) {
        try { params = JSON.parse(upMatch[1]); } catch (e) {}
      }

      const pd = params.pd || (html.match(/pd\s*=\s*["']([^"']+)["']/) || [])[1] || playerHost;

      let type =
        (html.match(/videoInfo\.type\s*=\s*["']([^"']+)["']/) || [])[1] ||
        (html.match(/\btype\s*[:=]\s*["'](seria|video)["']/) || [])[1] ||
        (urlParts && urlParts[1]);

      let id =
        (html.match(/videoInfo\.id\s*=\s*["']([^"']+)["']/) || [])[1] ||
        (html.match(/\bvideoId\s*=\s*["']?(\d+)["']?/) || [])[1] ||
        (urlParts && urlParts[2]);

      let hash =
        (html.match(/videoInfo\.hash\s*=\s*["']([^"']+)["']/) || [])[1] ||
        (html.match(/\bvideoHash\s*=\s*["']([a-f0-9]+)["']/) || [])[1] ||
        (urlParts && urlParts[3]);

      if (!id || !hash) {
        const epRegex = new RegExp('<option[^>]+value="' + String(episode || 1) + '"[^>]+data-id="(\\d+)"[^>]+data-hash="([a-f0-9]+)"', "i");
        const epMatch = html.match(epRegex) || html.match(/data-id="(\d+)"[^>]+data-hash="([a-f0-9]+)"/i);
        if (epMatch) {
          type = "seria";
          id = epMatch[1];
          hash = epMatch[2];
        }
      }

      if (!type || !hash || !id) return null;

      const payload = {};
      Object.keys(params).forEach(function (k) { payload[k] = params[k]; });
      payload.type = type;
      payload.hash = hash;
      payload.id = id;
      payload.bad_user = false;
      payload.cdn_is_working = true;
      payload.info = "{}";

      const body = Object.keys(payload).map(function (k) {
        return encodeURIComponent(k) + "=" + encodeURIComponent(String(payload[k]));
      }).join("&");

      return getPlayerEndpoint(playerHost, html).then(function (endpoint) {
        return postVideoInfo("https://" + pd + endpoint, body, fullUrl, pd);
      });
    })
    .then(function (data) {
      if (!data || !data.links) return null;
      const qualities = Object.keys(data.links).filter(function (q) {
        return positive(q) && data.links[q] && data.links[q][0] && data.links[q][0].src;
      }).sort(function (a, b) { return parseInt(b) - parseInt(a); });
      if (!qualities.length) return null;

      let bestQuality, streamUrl;
      for (let i = 0; i < qualities.length && !streamUrl; i++) {
        bestQuality = qualities[i];
        streamUrl = decodeKodikLink(data.links[bestQuality][0].src);
      }
      if (!streamUrl) return null;

      return {
        id: "kodik-" + String(item.id || item.shikimori_id || "") + "-" + String(transId) + "-" + season + "-" + episode,
        provider: "Kodik RU",
        name: (voiceScore(item) === 0 ? "💬 " : "🎙 ") + translationTitle,
        title: (voiceScore(item) === 0 ? "💬 " : "🎙 ") + translationTitle + " • " + bestQuality + "p" + (animeTitle ? (" • " + animeTitle) : ""),
        url: streamUrl,
        quality: bestQuality + "p"
      };
    })
    .catch(function () { return null; });
}

function resolveItemsToStreams(items, season, episode) {
  let valid = items.filter(function (item) { return !!getEpisodeLink(item, season, episode); });
  if (MY_STUDIO && ONLY_MY_STUDIO) {
    const favorites = valid.filter(function (item) { return studioScore(item) === 1000; });
    if (favorites.length) valid = favorites;
  }
  valid.sort(function (a, b) {
    return voiceScore(b) - voiceScore(a) || studioScore(b) - studioScore(a);
  });

  // Keep the existing six-request concurrency bound. If a batch fails entirely,
  // try the next translations instead of silently losing the episode.
  function batch(start) {
    if (start >= valid.length) return Promise.resolve([]);
    return Promise.all(valid.slice(start, start + 6).map(function (item) {
      return extractStream(item, season, episode).then(function (stream) {
        return stream && { item: item, stream: stream };
      });
    })).then(function (results) {
      const playable = results.filter(Boolean);
      if (!playable.length) return batch(start + 6);
      playable.sort(function (a, b) {
        return voiceScore(b.item) - voiceScore(a.item) ||
          parseInt(b.stream.quality, 10) - parseInt(a.stream.quality, 10) ||
          studioScore(b.item) - studioScore(a.item);
      });
      const seen = new Set();
      return playable.map(function (row) { return row.stream; }).filter(function (stream) {
        if (seen.has(stream.url)) return false;
        seen.add(stream.url);
        return true;
      });
    });
  }
  return batch(0);
}

function getStreams(tmdbId, mediaType, season, episode) {
  const req = parseRequest(tmdbId, mediaType, season, episode);
  if (!req) return Promise.resolve([]);
  return resolveRelease(req).then(function (release) {
    if (!release) return [];
    return getKodikToken().then(function (token) {
      if (!token) return [];
      return searchKodik(token, "shikimori_id=" + release.mal + "&types=anime,anime-serial")
        .then(function (data) {
          if (data && data.error) cachedToken = null;
          if (!data || !Array.isArray(data.results)) return [];
          const items = data.results.filter(function (item) {
            return item && Number(item.shikimori_id) === release.mal;
          });
          return resolveItemsToStreams(items, 1, release.episode);
        });
    });
  }).catch(function () { return []; });
}

module.exports = { getStreams };
