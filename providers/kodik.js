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

function searchKodik(token, queryParams) {
  const url =
    "https://kodik-api.com/search?token=" + encodeURIComponent(token) +
    "&" + queryParams +
    "&with_episodes=true";

  return fetch(url, { method: "POST" })
    .then(function (res) { return res.json(); })
    .catch(function () { return null; });
}

function getNextSequelMal(malId) {
  return fetch("https://api.jikan.moe/v4/anime/" + encodeURIComponent(String(malId)) + "/relations")
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (json) {
      const rels = (json && json.data) || [];
      for (let i = 0; i < rels.length; i++) {
        if (rels[i] && rels[i].relation === "Sequel" && Array.isArray(rels[i].entry)) {
          for (let j = 0; j < rels[i].entry.length; j++) {
            const e = rels[i].entry[j];
            if (e && e.type === "anime" && e.mal_id) {
              return Number(e.mal_id);
            }
          }
        }
      }
      return null;
    })
    .catch(function () { return null; });
}

// Идём по цепочке сиквелов (Season 1 -> Season 2 -> Season 3), пропуская полнометражки между сезонами
function resolveSeasonViaSequels(token, startMalId, targetSeason) {
  let currentMal = Number(startMalId);
  let tvSeasonsFound = 1;
  let guard = 0;

  function step() {
    if (tvSeasonsFound >= targetSeason) {
      return searchKodik(token, "shikimori_id=" + currentMal + "&types=anime,anime-serial")
        .then(function (d) { return (d && d.results) || []; });
    }
    if (guard++ >= 8 || !currentMal) return Promise.resolve([]);

    return getNextSequelMal(currentMal).then(function (nextMal) {
      if (!nextMal) return [];
      currentMal = nextMal;
      return searchKodik(token, "shikimori_id=" + currentMal + "&types=anime,anime-serial")
        .then(function (d) {
          const res = (d && d.results) || [];
          const isSeries = res.some(function (r) {
            return r.type === "anime-serial" || (r.episodes_count && Number(r.episodes_count) > 1);
          });
          if (isSeries || !res.length) {
            tvSeasonsFound++;
          }
          return step();
        });
    });
  }

  return step();
}

// Запасной поиск по базовому названию из 1-го сезона, если Jikan не ответил
function resolveSeasonViaTitle(token, season1Results, targetSeason) {
  if (!season1Results || !season1Results.length) return Promise.resolve([]);
  const sample = season1Results[0];
  const rawTitle = sample.title_orig || sample.title || "";
  const baseTitle = rawTitle.split(":")[0].replace(/\s+(1|I|Season\s*1)$/i, "").trim();
  if (!baseTitle) return Promise.resolve([]);

  return searchKodik(token, "title=" + encodeURIComponent(baseTitle) + "&types=anime-serial")
    .then(function (d) {
      const results = (d && d.results) || [];
      if (!results.length) return [];

      const byMal = {};
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        const key = String(r.shikimori_id || r.title || "");
        if (!key) continue;
        if (!byMal[key]) byMal[key] = [];
        byMal[key].push(r);
      }

      const sortedKeys = Object.keys(byMal).sort(function (a, b) {
        return (Number(a) || 0) - (Number(b) || 0);
      });

      const targetKey = sortedKeys[targetSeason - 1];
      return targetKey ? byMal[targetKey] : [];
    })
    .catch(function () { return []; });
}

function getEpisodeLink(item, season, episode) {
  if (item.seasons) {
    const sObj = item.seasons[String(season)];
    if (sObj && sObj.episodes) {
      const epVal = sObj.episodes[String(episode)];
      if (typeof epVal === "string") return epVal;
      if (epVal && epVal.link) return epVal.link;
    }
    return null;
  }
  if (Number(season) === 1 && Number(episode) === 1 && item.link) {
    return item.link;
  }
  return null;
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

        const baseMal = ids.malList && ids.malList.length ? ids.malList[0] : null;
        const baseSearch = baseMal
          ? searchKodik(token, "shikimori_id=" + encodeURIComponent(String(baseMal)) + "&types=anime,anime-serial")
          : searchKodik(token, "imdb_id=" + encodeURIComponent(ids.imdb) + "&types=anime,anime-serial");

        return baseSearch.then(function (data) {
          if (data && data.error) {
            cachedToken = null;
            return [];
          }

          const baseResults = (data && data.results) || [];

          // Если запрошен 1-й сезон — сразу отдаём найденное
          if (effSeason === 1) {
            return resolveItemsToStreams(baseResults, 1, effEpisode);
          }

          // Если запрошен 2-й и далее сезон:
          // 1) Сначала проверяем, нет ли нужного сезона прямо внутри карточки Kodik (seasons["2"], seasons["3"]...)
          const directSeasonItems = baseResults.filter(function (item) {
            return Boolean(getEpisodeLink(item, effSeason, effEpisode));
          });
          if (directSeasonItems.length) {
            return resolveItemsToStreams(directSeasonItems, effSeason, effEpisode);
          }

          // 2) Если в Kodik каждый сезон — отдельный тайтл, идём по цепочке сиквелов MAL
          const sequelPromise = baseMal
            ? resolveSeasonViaSequels(token, baseMal, effSeason)
            : Promise.resolve([]);

          return sequelPromise.then(function (sequelResults) {
            if (sequelResults && sequelResults.length) {
              return resolveItemsToStreams(sequelResults, 1, effEpisode);
            }
            // 3) Запасной вариант по базовому названию тайтла в Kodik
            return resolveSeasonViaTitle(token, baseResults, effSeason).then(function (titleResults) {
              return resolveItemsToStreams(titleResults, 1, effEpisode);
            });
          });
        });
      });
    })
    .catch(function () { return []; });
}

function resolveItemsToStreams(items, targetSeason, targetEpisode) {
  if (!items || !items.length) return Promise.resolve([]);

  const valid = items.filter(function (item) {
    return Boolean(getEpisodeLink(item, targetSeason, targetEpisode));
  });
  if (!valid.length) return Promise.resolve([]);

  valid.sort(function (a, b) {
    return studioScore(b) - studioScore(a);
  });

  const selected = valid.slice(0, 6);
  const tasks = selected.map(function (item) {
    return extractStream(item, targetSeason, targetEpisode);
  });

  return Promise.all(tasks).then(function (streams) {
    return streams.filter(Boolean);
  });
}

module.exports = { getStreams };
