let cachedToken = null;
let cachedEndpoint = null;

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

// Опционально: впиши часть названия любимой студии в нижнем регистре (например, "anilibria"),
// чтобы она всегда стояла первой в списке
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

function parseArmList(data, fallbackImdb) {
  const list = Array.isArray(data) ? data : (data ? [data] : []);
  let imdb = fallbackImdb || null;
  const malList = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].imdb && !imdb) imdb = list[i].imdb;
    if (list[i] && list[i].myanimelist && malList.indexOf(Number(list[i].myanimelist)) === -1) {
      malList.push(Number(list[i].myanimelist));
    }
  }
  return { imdb: imdb, malList: malList };
}

function getIds(rawId) {
  const strId = String(rawId || "").trim();

  if (strId.indexOf("mal:") === 0) {
    const malId = Number(strId.split(":")[1]);
    return Promise.resolve({ imdb: null, malList: malId ? [malId] : [] });
  }

  if (strId.indexOf("anilist:") === 0) {
    const alId = strId.split(":")[1];
    if (!alId) return Promise.resolve({ imdb: null, malList: [] });
    return fetch("https://arm.haglund.dev/api/v2/anilist?id=" + encodeURIComponent(alId))
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) { return parseArmList(data, null); })
      .catch(function () { return { imdb: null, malList: [] }; });
  }

  if (strId.indexOf("kitsu:") === 0) {
    const kitsuId = strId.split(":")[1];
    if (!kitsuId) return Promise.resolve({ imdb: null, malList: [] });

    return fetch("https://arm.haglund.dev/api/v2/kitsu?id=" + encodeURIComponent(kitsuId))
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        const parsed = parseArmList(data, null);
        if (parsed.malList.length) return parsed;
        return getKitsuFallbackMal(kitsuId).then(function (fallbackMal) {
          return { imdb: parsed.imdb, malList: fallbackMal ? [fallbackMal] : [] };
        });
      })
      .catch(function () {
        return getKitsuFallbackMal(kitsuId).then(function (fallbackMal) {
          return { imdb: null, malList: fallbackMal ? [fallbackMal] : [] };
        });
      });
  }

  const isImdb = strId.indexOf("tt") === 0;
  const url = isImdb
    ? "https://arm.haglund.dev/api/v2/imdb?id=" + encodeURIComponent(strId)
    : "https://arm.haglund.dev/api/v2/themoviedb?id=" + encodeURIComponent(strId);

  return fetch(url)
    .then(function (res) {
      if (!res.ok) return { imdb: null, malList: [] };
      return res.json();
    })
    .then(function (data) {
      return parseArmList(data, isImdb ? strId : null);
    })
    .catch(function () {
      return { imdb: null, malList: [] };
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

function searchAllMals(token, malList) {
  const unique = malList
    .map(Number)
    .filter(function (n, idx, arr) { return n > 0 && arr.indexOf(n) === idx; })
    .sort(function (a, b) { return a - b; })
    .slice(0, 8);

  return Promise.all(
    unique.map(function (malId) {
      return searchKodik(token, "shikimori_id=" + malId + "&types=anime,anime-serial");
    })
  ).then(function (responses) {
    const merged = [];
    const seen = {};
    let hasError = false;

    for (let i = 0; i < responses.length; i++) {
      const d = responses[i];
      if (!d) continue;
      if (d.error) {
        hasError = true;
        continue;
      }
      const list = d.results || [];
      for (let j = 0; j < list.length; j++) {
        const item = list[j];
        const key = String(item.id || (String(item.shikimori_id) + "_" + String(item.translation && item.translation.id)));
        if (!seen[key]) {
          seen[key] = true;
          merged.push(item);
        }
      }
    }

    if (!merged.length && hasError) {
      cachedToken = null;
    }
    return merged;
  });
}

function isMultiEpisodeSeries(results) {
  if (!results || !results.length) return false;
  return results.some(function (r) {
    if (r.episodes_count && Number(r.episodes_count) > 1) return true;
    if (r.last_episode && Number(r.last_episode) > 1) return true;
    if (r.seasons) {
      const sKeys = Object.keys(r.seasons);
      for (let i = 0; i < sKeys.length; i++) {
        const sObj = r.seasons[sKeys[i]];
        if (sObj && sObj.episodes && Object.keys(sObj.episodes).length > 1) return true;
      }
    }
    return false;
  });
}

function groupAndSortSeries(results) {
  const map = {};
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const key = String(r.shikimori_id || r.id || "");
    if (!key) continue;
    if (!map[key]) {
      map[key] = {
        key: key,
        malId: Number(r.shikimori_id) || 0,
        year: Number(r.year) || 9999,
        items: []
      };
    }
    if (r.year && Number(r.year) < map[key].year) {
      map[key].year = Number(r.year);
    }
    map[key].items.push(r);
  }

  const groups = Object.keys(map)
    .map(function (k) { return map[k]; })
    .filter(function (g) { return isMultiEpisodeSeries(g.items); });

  groups.sort(function (a, b) {
    if (a.year !== b.year) return a.year - b.year;
    return a.malId - b.malId;
  });

  return groups;
}

function cleanFranchiseTitle(raw) {
  if (!raw) return "";
  return raw
    .split(":")[0]
    .replace(/\b(Shou|Ten|Ketsu|Season\s*\d+|S\d+|Part\s*\d+|Cour\s*\d+|2nd|3rd|4th|5th|Final|II|III|IV|V|x2)\b/gi, "")
    .replace(/[!?.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePrefix(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "");
}

function resolveSeasonViaTitle(token, sampleItems, targetSeason) {
  if (!sampleItems || !sampleItems.length) return Promise.resolve([]);
  const sample = sampleItems[0];
  const rawOrig = sample.title_orig || "";
  const rawRu = sample.title || "";
  const baseTitle = cleanFranchiseTitle(rawOrig || rawRu);
  if (!baseTitle) return Promise.resolve([]);

  const normPrefix = normalizePrefix(baseTitle);

  return searchKodik(token, "title=" + encodeURIComponent(baseTitle) + "&types=anime-serial")
    .then(function (d) {
      const results = (d && d.results) || [];
      if (!results.length) return [];

      const filtered = results.filter(function (r) {
        if (!normPrefix || normPrefix.length < 3) return true;
        const candOrig = normalizePrefix(r.title_orig);
        const candRu = normalizePrefix(r.title);
        return (candOrig && candOrig.indexOf(normPrefix) === 0) ||
               (candRu && candRu.indexOf(normPrefix) === 0);
      });

      const merged = sampleItems.concat(filtered.length ? filtered : results);
      const groups = groupAndSortSeries(merged);
      const targetGroup = groups[targetSeason - 1];
      return targetGroup ? targetGroup.items : [];
    })
    .catch(function () { return []; });
}

function getEpisodeLink(item, season, episode) {
  if (item.seasons) {
    const sKeys = Object.keys(item.seasons);
    let sObj = item.seasons[String(season)];
    if (!sObj && sKeys.length === 1) {
      sObj = item.seasons[sKeys[0]];
    }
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

  const fullUrl = rawLink.startsWith("//") ? "https:" + rawLink : rawLink;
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
      const qualities = Object.keys(data.links).sort(function (a, b) { return parseInt(b) - parseInt(a); });
      if (!qualities.length) return null;

      const bestQuality = qualities[0];
      const encodedSrc = data.links[bestQuality][0].src;
      const streamUrl = decodeKodikLink(encodedSrc);
      if (!streamUrl) return null;

      const reqHeaders = {
        "Referer": "https://" + playerHost + "/",
        "Origin": "https://" + playerHost,
        "User-Agent": USER_AGENT
      };

      return {
        id: "kodik-" + String(item.id || item.shikimori_id || "") + "-" + String(transId),
        provider: "Kodik RU",
        name: "Kodik RU",
        title: "🎙 " + translationTitle + " • " + bestQuality + "p" + (animeTitle ? (" • " + animeTitle) : ""),
        url: streamUrl,
        quality: bestQuality + "p",
        headers: reqHeaders,
        behaviorHints: {
          notWebReady: true,
          proxyHeaders: {
            request: reqHeaders
          }
        }
      };
    })
    .catch(function () { return null; });
}

function resolveItemsToStreams(items, targetSeason, targetEpisode) {
  if (!items || !items.length) return Promise.resolve([]);

  let valid = items.filter(function (item) {
    return Boolean(getEpisodeLink(item, targetSeason, targetEpisode));
  });
  if (!valid.length) return Promise.resolve([]);

  if (MY_STUDIO && ONLY_MY_STUDIO) {
    const onlyMy = valid.filter(function (item) {
      const t = ((item.translation && item.translation.title) || "").toLowerCase();
      return t.indexOf(MY_STUDIO.toLowerCase()) !== -1;
    });
    if (onlyMy.length) valid = onlyMy;
  }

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

function getStreams(tmdbId, mediaType, season, episode) {
  let effSeason = Number(season) || 1;
  let effEpisode = Number(episode) || 1;
  const strRaw = String(tmdbId || "").trim();

  if (strRaw.indexOf("kitsu:") === 0 || strRaw.indexOf("mal:") === 0 || strRaw.indexOf("anilist:") === 0) {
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

        const initialPromise = (ids.malList && ids.malList.length)
          ? searchAllMals(token, ids.malList)
          : searchKodik(token, "imdb_id=" + encodeURIComponent(ids.imdb) + "&types=anime,anime-serial")
              .then(function (d) { return (d && d.results) || []; });

        return initialPromise.then(function (allResults) {
          if (!allResults || !allResults.length) return [];

          const directSeasonItems = allResults.filter(function (item) {
            return Boolean(getEpisodeLink(item, effSeason, effEpisode));
          });
          if (effSeason > 1 && directSeasonItems.length) {
            return resolveItemsToStreams(directSeasonItems, effSeason, effEpisode);
          }

          const seasonGroups = groupAndSortSeries(allResults);

          if (effSeason === 1) {
            const firstItems = seasonGroups.length ? seasonGroups[0].items : allResults;
            return resolveItemsToStreams(firstItems, 1, effEpisode);
          }

          if (seasonGroups.length >= effSeason) {
            return resolveItemsToStreams(seasonGroups[effSeason - 1].items, 1, effEpisode);
          }

          const baseItems = seasonGroups.length ? seasonGroups[0].items : allResults;
          return resolveSeasonViaTitle(token, baseItems, effSeason).then(function (titleResults) {
            return resolveItemsToStreams(titleResults, 1, effEpisode);
          });
        });
      });
    })
    .catch(function () { return []; });
}

module.exports = { getStreams };
