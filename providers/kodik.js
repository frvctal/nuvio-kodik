let cachedToken = null;
let cachedEndpoint = null;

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

  return fetch(jsUrl, { headers: { "User-Agent": "Mozilla/5.0" } })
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

function decodeKodikLink(encoded) {
  if (!encoded) return null;
  if (encoded.startsWith("http") || encoded.startsWith("//")) {
    return encoded.startsWith("//") ? "https:" + encoded : encoded;
  }
  for (let shift = 0; shift < 26; shift++) {
    const rotated = encoded.replace(/[a-zA-Z]/g, function (c) {
      const base = c <= "Z" ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + shift) % 26) + base);
    });
    const decoded = decodeBase64(rotated);
    if (decoded.indexOf(".m3u8") !== -1 || decoded.indexOf("//") === 0 || decoded.indexOf("http") === 0) {
      return decoded.startsWith("//") ? "https:" + decoded : decoded;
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

function getIds(rawId) {
  const strId = String(rawId || "").trim();
  const isKitsu = strId.indexOf("kitsu:") === 0;
  const isImdb = strId.indexOf("tt") === 0;

  if (isKitsu) {
    const kitsuId = strId.split(":")[1];
    if (!kitsuId) return Promise.resolve({ imdb: null, malList: [] });

    return fetch("https://arm.haglund.dev/api/v2/kitsu?id=" + encodeURIComponent(kitsuId))
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        const list = Array.isArray(data) ? data : (data ? [data] : []);
        let imdb = null;
        const malList = [];
        for (let i = 0; i < list.length; i++) {
          if (list[i] && list[i].imdb && !imdb) imdb = list[i].imdb;
          if (list[i] && list[i].myanimelist && malList.indexOf(list[i].myanimelist) === -1) {
            malList.push(list[i].myanimelist);
          }
        }
        if (malList.length) return { imdb: imdb, malList: malList };
        return getKitsuFallbackMal(kitsuId).then(function (fallbackMal) {
          return { imdb: imdb, malList: fallbackMal ? [fallbackMal] : [] };
        });
      })
      .catch(function () {
        return getKitsuFallbackMal(kitsuId).then(function (fallbackMal) {
          return { imdb: null, malList: fallbackMal ? [fallbackMal] : [] };
        });
      });
  }

  const url = isImdb
    ? "https://arm.haglund.dev/api/v2/imdb?id=" + encodeURIComponent(strId)
    : "https://arm.haglund.dev/api/v2/themoviedb?id=" + encodeURIComponent(strId);

  return fetch(url)
    .then(function (res) {
      if (!res.ok) return { imdb: null, malList: [] };
      return res.json();
    })
    .then(function (data) {
      const list = Array.isArray(data) ? data : (data ? [data] : []);
      let imdb = isImdb ? strId : null;
      const malList = [];
      for (let i = 0; i < list.length; i++) {
        if (list[i] && list[i].imdb && !imdb) imdb = list[i].imdb;
        if (list[i] && list[i].myanimelist && malList.indexOf(list[i].myanimelist) === -1) {
          malList.push(list[i].myanimelist);
        }
      }
      return { imdb: imdb, malList: malList };
    })
    .catch(function () {
      return { imdb: null, malList: [] };
    });
}

function searchKodik(token, idParam) {
  const url =
    "https://kodik-api.com/search?token=" + encodeURIComponent(token) +
    "&" + idParam +
    "&types=anime,anime-serial&with_episodes=true";

  return fetch(url, { method: "POST" })
    .then(function (res) { return res.json(); })
    .catch(function () { return null; });
}

function searchAllMal(token, malList) {
  const capped = malList.slice(0, 6);
  const requests = capped.map(function (malId) {
    return searchKodik(token, "shikimori_id=" + encodeURIComponent(String(malId)));
  });

  return Promise.all(requests).then(function (responses) {
    const merged = [];
    const seen = {};
    let hasAuthError = false;

    for (let i = 0; i < responses.length; i++) {
      const data = responses[i];
      if (!data) continue;
      if (data.error) {
        hasAuthError = true;
        continue;
      }
      if (data.results && data.results.length) {
        for (let j = 0; j < data.results.length; j++) {
          const item = data.results[j];
          const key = item.id || (String(item.shikimori_id) + "_" + String(item.translation && item.translation.id));
          if (!seen[key]) {
            seen[key] = true;
            merged.push(item);
          }
        }
      }
    }

    if (!merged.length && hasAuthError) {
      cachedToken = null;
    }

    return merged;
  });
}

function getEpisodeLink(item, season, episode) {
  if (item.seasons) {
    const sKeys = Object.keys(item.seasons);
    const sObj = item.seasons[String(season)] || item.seasons["1"] || (sKeys.length ? item.seasons[sKeys[0]] : null);
    if (sObj && sObj.episodes) {
      const epVal = sObj.episodes[String(episode)];
      if (typeof epVal === "string") return epVal;
      if (epVal && epVal.link) return epVal.link;
      if (Object.keys(sObj.episodes).length > 0) return null;
    }
  }
  const base = item.link;
  if (!base) return null;
  if (season && episode) {
    return base + (base.indexOf("?") === -1 ? "?" : "&") + "season=" + season + "&episode=" + episode;
  }
  return base;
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
      "User-Agent": "Mozilla/5.0"
    },
    body: body
  })
    .then(function (res) { return res.json(); })
    .catch(function () { return null; });
}

function studioScore(item) {
  const title = ((item.translation && item.translation.title) || "").toLowerCase();
  for (let i = 0; i < PREFERRED_STUDIOS.length; i++) {
    if (title.indexOf(PREFERRED_STUDIOS[i]) !== -1) {
      return PREFERRED_STUDIOS.length - i;
    }
  }
  return 0;
}

function extractStream(item, season, episode) {
  const translationTitle = (item.translation && item.translation.title) || "Озвучка";
  const animeTitle = item.title || "";
  const rawLink = getEpisodeLink(item, season, episode);
  if (!rawLink) return Promise.resolve(null);

  const fullUrl = rawLink.startsWith("//") ? "https:" + rawLink : rawLink;
  const hostMatch = fullUrl.match(/^https?:\/\/([^\/]+)/);
  const playerHost = hostMatch ? hostMatch[1] : "kodikplayer.com";
  const urlParts = fullUrl.match(/\/(seria|video)\/(\d+)\/([a-f0-9]+)/i);

  return fetch(fullUrl, { headers: { "User-Agent": "Mozilla/5.0" } })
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
      const qualities = Object.keys(data.links).sort(function (a, b) { return parseInt(b) - parseInt(a); });
      if (!qualities.length) return null;

      const bestQuality = qualities[0];
      const encodedSrc = data.links[bestQuality][0].src;
      const streamUrl = decodeKodikLink(encodedSrc);
      if (!streamUrl) return null;

      return {
        name: "Kodik " + bestQuality + "p • " + translationTitle,
        title: animeTitle ? ("🎙 " + translationTitle + " • " + animeTitle) : ("🎙 " + translationTitle),
        url: streamUrl,
        quality: bestQuality + "p"
      };
    })
    .catch(function () { return null; });
}

function getStreams(tmdbId, mediaType, season, episode) {
  let effSeason = Number(season) || 1;
  let effEpisode = Number(episode) || 1;
  const strRaw = String(tmdbId || "").trim();

  if (strRaw.indexOf("kitsu:") === 0) {
    const kParts = strRaw.split(":");
    if (kParts.length >= 3 && !episode) {
      effSeason = 1;
      effEpisode = Number(kParts[2]) || 1;
    }
  }

  return getIds(tmdbId)
    .then(function (ids) {
      if ((!ids.malList || !ids.malList.length) && !ids.imdb) return [];

      return getKodikToken().then(function (token) {
        if (!token) return [];

        const malPromise = (ids.malList && ids.malList.length)
          ? searchAllMal(token, ids.malList)
          : Promise.resolve([]);

        return malPromise
          .then(function (results) {
            if (results && results.length) return results;
            if (ids.imdb) {
              return searchKodik(token, "imdb_id=" + encodeURIComponent(ids.imdb))
                .then(function (d) { return (d && d.results) || []; });
            }
            return [];
          })
          .then(function (results) {
            if (!results || !results.length) return [];

            // Сортируем по приоритету русских студий
            results.sort(function (a, b) {
              return studioScore(b) - studioScore(a);
            });

            // Если в ответе только 1 часть франшизы — берём до 6 озвучек; если несколько — по 3 на каждую часть
            const uniqueParts = {};
            for (let i = 0; i < results.length; i++) {
              const pKey = String(results[i].shikimori_id || results[i].title || i);
              uniqueParts[pKey] = true;
            }
            const perPartLimit = Object.keys(uniqueParts).length > 1 ? 3 : 6;

            const perPartCount = {};
            const selected = [];
            for (let i = 0; i < results.length; i++) {
              const item = results[i];
              const pKey = String(item.shikimori_id || item.title || i);
              const count = perPartCount[pKey] || 0;
              if (count < perPartLimit) {
                perPartCount[pKey] = count + 1;
                selected.push(item);
              }
              if (selected.length >= 12) break;
            }

            const tasks = selected.map(function (item) {
              return extractStream(item, effSeason, effEpisode);
            });

            return Promise.all(tasks).then(function (streams) {
              return streams.filter(Boolean);
            });
          });
      });
    })
    .catch(function () { return []; });
}

module.exports = { getStreams };
