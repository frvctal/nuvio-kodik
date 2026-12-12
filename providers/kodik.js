const KODIK_TOKEN = "447d179e875efe44217f20d1ee2146be";

function debugStream(msg) {
  return [{
    name: "Kodik DEBUG",
    title: msg,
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
    if (
      decoded.indexOf(".m3u8") !== -1 ||
      decoded.indexOf("//") === 0 ||
      decoded.indexOf("http") === 0
    ) {
      return decoded.startsWith("//") ? "https:" + decoded : decoded;
    }
  }
  return null;
}

function getImdbId(tmdbId) {
  const url = `https://arm.haglund.dev/api/v2/ids?source=themoviedb&id=${tmdbId}`;
  return fetch(url)
    .then((res) => res.json())
    .then((data) => {
      const item = Array.isArray(data) ? data[0] : data;
      return (item && item.imdb) || null;
    });
}

function extractStream(playerUrl, translationTitle, season, episode) {
  const fullUrl = playerUrl.startsWith("//") ? "https:" + playerUrl : playerUrl;
  const urlWithEp =
    season && episode ? `${fullUrl}?season=${season}&episode=${episode}` : fullUrl;

  return fetch(urlWithEp, { headers: { "User-Agent": "Mozilla/5.0" } })
    .then((res) => res.text())
    .then((html) => {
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
        `d=${encodeURIComponent(domain)}&d_sign=${encodeURIComponent(dSign)}` +
        `&pd=${encodeURIComponent(pd)}&pd_sign=${encodeURIComponent(pdSign)}` +
        `&ref=${encodeURIComponent(ref)}&ref_sign=${encodeURIComponent(refSign)}` +
        `&type=${encodeURIComponent(type)}&hash=${encodeURIComponent(hash)}&id=${encodeURIComponent(id)}` +
        `&bad_user=false&cdn_is_working=true`;

      return fetch(`https://${pd}/ftor`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Mozilla/5.0"
        },
        body: body
      });
    })
    .then((res) => (res ? res.json() : null))
    .then((data) => {
      if (!data || !data.links) return null;
      const qualities = Object.keys(data.links).sort((a, b) => parseInt(b) - parseInt(a));
      if (!qualities.length) return null;

      const bestQuality = qualities[0];
      const encodedSrc = data.links[bestQuality][0].src;
      const streamUrl = decodeKodikLink(encodedSrc);
      if (!streamUrl) return null;

      return {
        name: `Kodik ${bestQuality}p`,
        title: `🎙 ${translationTitle}`,
        url: streamUrl,
        quality: `${bestQuality}p`
      };
    })
    .catch(() => null);
}

function getStreams(tmdbId, mediaType, season, episode) {
  return getImdbId(tmdbId)
    .then((imdbId) => {
      if (!imdbId) return debugStream(`Нет IMDb ID для TMDB=${tmdbId}`);

      const apiUrl = `https://kodik-api.com/search?token=${KODIK_TOKEN}&imdb_id=${imdbId}&with_episodes=true`;
      return fetch(apiUrl, { method: "POST" })
        .then((res) => res.json())
        .then((data) => {
          if (data && data.error) {
            return debugStream(`Ошибка Kodik API: ${data.error}`);
          }
          if (!data || !data.results || !data.results.length) {
            return debugStream(`Kodik вернул 0 результатов для ${imdbId}`);
          }

          // Сначала ищем точный сезон; если пусто — берём все найденные варианты
          let items = data.results.filter(
            (item) => !item.last_season || Number(item.last_season) === Number(season)
          );
          if (!items.length) items = data.results;
          items = items.slice(0, 6);

          const tasks = items.map((item) => {
            const title = (item.translation && item.translation.title) || "Озвучка";
            return extractStream(item.link, title, season, episode);
          });

          return Promise.all(tasks).then((streams) => {
            const valid = streams.filter(Boolean);
            if (!valid.length) {
              return debugStream(`Найдено ${items.length} озв., но не удалось извлечь m3u8`);
            }
            return valid;
          });
        })
        .catch((err) => debugStream(`Сбой запроса Kodik: ${err && err.message ? err.message : err}`));
    })
    .catch((err) => debugStream(`Сбой ARM: ${err && err.message ? err.message : err}`));
}

module.exports = { getStreams };