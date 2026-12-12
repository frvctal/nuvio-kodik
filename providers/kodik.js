let cachedToken = null;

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

function extractStream(playerUrl, translationTitle, season, episode) {
  const fullUrl = playerUrl.startsWith("//") ? "https:" + playerUrl : playerUrl;
  const urlWithEp = season && episode ? fullUrl + "?season=" + season + "&episode=" + episode : fullUrl;

  return fetch(urlWithEp, { headers: { "User-Agent": "Mozilla/5.0" } })
    .then(function (res) { return res.text(); })
    .then(function (html) {
      const domain = (html.match(/domain\s*=\s*"([^"]+)"/) || [])[1];
      const dSign = (html.match(/d_sign\s*=\s*"([^"]+)"/) || [])[1];
      const pd = (html.match(/pd\s*=\s*"([^"]+)"/) || [])[1];
      const pdSign = (html.match(/pd_sign\s*=\s*"([^"]+)"/) || [])[1];
      const ref = (html.match(/ref\s*=\s*"([^"]*)"/) || [])[1] || "";
      const refSign = (html.match(/ref_sign\s*=\s*"([^"]+)"/) || [])[1];
      const type = (html.match(/videoInfo\.type\s*=\s*'([^']+)'/) || [])[1];
      const hash = (html.match(/videoInfo\.hash\s*=\s*'([^']+)'/) || [])[1];
      const id = (html.match(/videoInfo\.id\s*=\s*'([^']+)'/) || [])[1];

      if (!type || !hash || !id || !pd) return null;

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
        "&bad_user=false&cdn_is_working=true";

      return fetch("https://" + pd + "/ftor", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Mozilla/5.0"
        },
        body: body
      });
    })
    .then(function (res) { return res ? res.json() : null; })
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
        title: "🎙 " + translationTitle,
        url: streamUrl,
        quality: bestQuality + "p"
      };
    })
    .catch(function () { return null; });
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
            const title = (item.translation && item.translation.title) || "Озвучка";
            return extractStream(item.link, title, season, episode);
          });

          return Promise.all(tasks).then(function (streams) {
            const valid = streams.filter(Boolean);
            if (!valid.length) {
              return debugStream("Найдено " + items.length + " озв. (" + wrap.used + "), но нет m3u8");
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