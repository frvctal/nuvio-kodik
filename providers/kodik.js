let cachedToken = null;
let cachedEndpoint = null;

function debugStream(msg) {
  return [{
    name: "DBG: " + msg,
    title: msg,
    description: msg,
    url: "https://example.com/debug.m3u8"
  }];
}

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
    });
}

function getPlayerEndpoint(host, html) {
  if (cachedEndpoint) return Promise.resolve(cachedEndpoint);
  const scriptMatch = html.match(/src=["']((?:https?:)?\/\/[^"']*\/assets\/js\/app\.[^"']+\.js[^"']*|\/assets\/js\/app\.[^"']+\.js[^"']*)["']/i);
  if (!scriptMatch) return Promise.resolve({ ep: "/ftor", src: "no_js", snip: "" });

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
        const idx = m.index || 0;
        const snip = js.slice(idx, idx + 220).replace(/\s+/g, " ");
        if (ep.indexOf("/") === 0) {
          cachedEndpoint = { ep: ep, src: "js", snip: snip };
          return cachedEndpoint;
        }
      }
      return { ep: "/ftor", src: "no_atob", snip: "" };
    })
    .catch(function () { return { ep: "/ftor", src: "js_err", snip: "" }; });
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

function getIds(rawId) {
  const strId = String(rawId || "");
  const isImdb = strId.indexOf("tt") === 0;
  const url = isImdb
    ? "https://arm.haglund.dev/api/v2/imdb?id=" + encodeURIComponent(strId)
    : "https://arm.haglund.dev/api/v2/themoviedb?id=" + encodeURIComponent(strId);

  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (data) {
      const list = Array.isArray(data) ? data : [data];
      let imdb = isImdb ? strId : null;
      let mal = null;
      for (let i = 0; i < list.length; i++) {
        if (list[i] && list[i].imdb && !imdb) imdb = list[i].imdb;
        if (list[i] && list[i].myanimelist && !mal) mal = list[i].myanimelist;
      }
      return { imdb: imdb, mal: mal, raw: JSON.stringify(data).slice(0, 80) };
    })
    .catch(function () {
      return { imdb: isImdb ? strId : null, mal: null, raw: "fetch_err" };
    });
}

function searchKodik(token, idParam) {
  const url = "https://kodik-api.com/search?token=" + encodeURIComponent(token) + "&" + idParam + "&with_episodes=true";
  return fetch(url, { method: "POST" })
    .then(function (res) {
      const status = res.status;
      return res.text().then(function (text) {
        try {
          return { data: JSON.parse(text), status: status, raw: text.slice(0, 100) };
        } catch (e) {
          return { data: null, status: status, raw: text.slice(0, 100) };
        }
      });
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
    }
  }
  const base = item.link;
  if (season && episode) {
    return base + (base.indexOf("?") === -1 ? "?" : "&") + "season=" + season + "&episode=" + episode;
  }
  return base;
}

function postVideoInfo(url, body, referer, host) {
  const opts = {
    method: "POST",
    headers: {
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Origin": "https://" + host,
      "Referer": referer,
      "User-Agent": "Mozilla/5.0"
    }
  };
  if (body) opts.body = body;
  return fetch(url, opts).then(function (res) {
    return res.text().then(function (txt) {
      try {
        return { ok: true, status: res.status, data: JSON.parse(txt), raw: txt.slice(0, 80) };
      } catch (e) {
        return { ok: false, status: res.status, data: null, raw: txt.slice(0, 80) };
      }
    });
  });
}

function extractStream(item, season, episode) {
  const translationTitle = (item.translation && item.translation.title) || "Озвучка";
  const rawLink = getEpisodeLink(item, season, episode);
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

      const domain = params.d || (html.match(/domain\s*=\s*["']([^"']+)["']/) || [])[1] || "";
      const dSign = params.d_sign || (html.match(/d_sign\s*=\s*["']([^"']+)["']/) || [])[1] || "";
      const pd = params.pd || (html.match(/pd\s*=\s*["']([^"']+)["']/) || [])[1] || playerHost;
      const pdSign = params.pd_sign || (html.match(/pd_sign\s*=\s*["']([^"']+)["']/) || [])[1] || "";
      const ref = params.ref || (html.match(/ref\s*=\s*["']([^"']*)["']/) || [])[1] || "";
      const refSign = params.ref_sign || (html.match(/ref_sign\s*=\s*["']([^"']+)["']/) || [])[1] || "";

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

      if (!type || !hash || !id) {
        return { err: "no_vinfo (url=" + fullUrl.slice(0, 60) + ")" };
      }

      const body =
        "d=" + encodeURIComponent(domain) +
        "&d_sign=" + encodeURIComponent(dSign) +
        "&pd=" + encodeURIComponent(pd) +
        "&pd_sign=" + encodeURIComponent(pdSign) +
        "&ref=" + encodeURIComponent(ref) +
        "&ref_sign=" + encodeURIComponent(refSign) +
        "&type=" + encodeURIComponent(type) +
        "&hash=" + encodeURIComponent(hash) +
        "&id=" + encodeURIComponent(id) +
        "&bad_user=true&cdn_is_working=true&info=%7B%7D";

      return getPlayerEndpoint(playerHost, html).then(function (epInfo) {
        const basePostUrl = "https://" + pd + epInfo.ep;
        return postVideoInfo(basePostUrl + "?" + body, null, fullUrl, pd).then(function (r1) {
          if (r1.data && r1.data.links) return r1;
          return postVideoInfo(basePostUrl, body, fullUrl, pd).then(function (r2) {
            if (r2.data && r2.data.links) return r2;
            return { err: "q=" + r1.status + " b=" + r2.status + " | " + epInfo.snip };
          });
        });
      });
    })
    .then(function (res) {
      if (!res || res.err) return res || { err: "empty_res" };
      const data = res.data;
      const qualities = Object.keys(data.links).sort(function (a, b) { return parseInt(b) - parseInt(a); });
      if (!qualities.length) return { err: "no_qualities" };

      const bestQuality = qualities[0];
      const encodedSrc = data.links[bestQuality][0].src;
      const streamUrl = decodeKodikLink(encodedSrc);
      if (!streamUrl) return { err: "decode_fail" };

      return {
        stream: {
          name: "Kodik " + bestQuality + "p • " + translationTitle,
          title: "🎙 " + translationTitle,
          url: streamUrl,
          quality: bestQuality + "p"
        }
      };
    })
    .catch(function (e) {
      return { err: "catch: " + (e && e.message ? e.message : e) };
    });
}

function getStreams(tmdbId, mediaType, season, episode) {
  return Promise.all([getIds(tmdbId), getKodikToken()])
    .then(function (results) {
      const ids = results[0];
      const token = results[1];

      if (!token) return debugStream("Не удалось получить токен из tokens.json");
      if (!ids.imdb && !ids.mal) {
        return debugStream("Нет ID для " + tmdbId + " / ARM: " + ids.raw);
      }

      const firstParam = ids.mal ? "shikimori_id=" + ids.mal : "imdb_id=" + ids.imdb;
      return searchKodik(token, firstParam)
        .then(function (res) {
          if (res.data && res.data.results && res.data.results.length) {
            return { res: res, used: firstParam };
          }
          if (ids.mal && ids.imdb) {
            const fallbackParam = "imdb_id=" + ids.imdb;
            return searchKodik(token, fallbackParam).then(function (fbRes) {
              return { res: fbRes, used: firstParam + " + " + fallbackParam };
            });
          }
          return { res: res, used: firstParam };
        })
        .then(function (wrap) {
          const data = wrap.res.data;
          if (data && data.error) {
            cachedToken = null;
            return debugStream("Kodik: " + data.error + " [tok=" + token.slice(0, 6) + "]");
          }
          if (!data || !data.results || !data.results.length) {
            return debugStream("0 (" + wrap.used + ") HTTP " + wrap.res.status + ": " + wrap.res.raw);
          }

          let items = data.results.filter(function (item) {
            return !item.last_season || Number(item.last_season) === Number(season);
          });
          if (!items.length) items = data.results;
          items = items.slice(0, 6);

          const tasks = items.map(function (item) {
            return extractStream(item, season, episode);
          });

          return Promise.all(tasks).then(function (resultsList) {
            const valid = resultsList.filter(function (r) { return r && r.stream; }).map(function (r) { return r.stream; });
            if (!valid.length) {
              const firstErr = (resultsList[0] && resultsList[0].err) || "unknown";
              return debugStream("Найдено " + items.length + " озв., но нет m3u8 | " + firstErr);
            }
            return valid;
          });
        })
        .catch(function (err) {
          return debugStream("Сбой Kodik: " + (err && err.message ? err.message : err));
        });
    })
    .catch(function (err) {
      return debugStream("Сбой ARM/Token: " + (err && err.message ? err.message : err));
    });
}

module.exports = { getStreams };