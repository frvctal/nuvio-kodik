const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const code = fs.readFileSync(require.resolve("../providers/kodik.js"), "utf8");

function runtime(lookup = () => null) {
  const ctx = { module: {}, fetch: async url => ({ ok: true, json: () => lookup(url) }) };
  vm.runInNewContext(code, ctx);
  return ctx;
}

test("Base64 without padding decodes exactly, including real zero bytes", () => {
  const api = runtime();
  for (const raw of ["", "f", "fo", "foo", "a\0", "\0\0", "abcde\0"]) {
    const encoded = Buffer.from(raw).toString("base64");
    assert.equal(api.decodeBase64(encoded), raw);
    assert.equal(api.decodeBase64(encoded.replace(/=+$/, "")), raw);
  }
  assert.equal(api.decodeBase64("a"), "");
});

test("tvOS: a rotated unpadded HLS URL must not end in a synthetic NUL (%00)", () => {
  const api = runtime();
  for (const path of ["a", "aa", "aaa"]) {
    const raw = "//example.org/" + path + "/playlist.m3u8";
    const encoded = Buffer.from(raw).toString("base64").replace(/=+$/, "")
      .replace(/[A-Za-z]/g, c => {
        const base = c <= "Z" ? 65 : 97;
        return String.fromCharCode(base + (c.charCodeAt(0) - base + 13) % 26);
      });
    // Compare the original string. URL() in Node strips trailing control characters.
    assert.equal(api.decodeKodikLink(encoded), "https:" + raw);
  }
  const signed = "https://example.org/1.m3u8?x=abc%2Fdef%3D&y=a+b";
  assert.equal(api.decodeKodikLink(signed), signed);
  assert.equal(api.decodeKodikLink(Buffer.from(signed).toString("base64")), signed);
});

test("Kitsu and MAL absolute episodes take priority over display coordinates", async () => {
  const api = runtime(url => {
    if (url.endsWith("/ids?source=kitsu&id=11")) return { myanimelist: 20 };
    if (url.endsWith("/ids?source=kitsu&id=1555")) return { myanimelist: 1735 };
  });
  for (const [id, mal, ep] of [["kitsu:11:220",20,220], ["kitsu:1555",1735,500], ["mal:1735:500",1735,500]]) {
    const req = api.parseRequest(id, "anime", id.includes(":500") ? 2 : null, id === "kitsu:1555" ? ep : 1);
    const out = await api.resolveRelease(req);
    assert.equal(out.mal, mal);
    assert.equal(out.episode, ep);
  }
});

test("no default episode, malformed ID, season zero or empty release", () => {
  const api = runtime();
  for (const id of ["kitsu:11", "mal:0:1", "kitsu::4", "kitsu:11:2:1", "tt123:0:2", "tmdb:123:1:0", "mal:20:3.2", "foo"]) {
    assert.equal(api.parseRequest(id, "series"), null);
  }
});

test("season 2 does not fall back to season 1 or a movie", async () => {
  const api = runtime(() => [{media:"TV",myanimelist:20},{"themoviedb-season":0,media:"MOVIE",myanimelist:442}]);
  assert.equal(await api.resolveRelease(api.parseRequest(46260,"tv",2,1)), null);
  assert.equal(await api.resolveRelease(api.parseRequest(46260,"movie")), null);
});

test("split season: S3E13 maps to the first episode of part two", async () => {
  const api = runtime(url => {
    if (url.includes("/themoviedb?id=1429")) return [35760,38524].map(myanimelist =>
      ({myanimelist,media:"TV","themoviedb-season":3,"thetvdb-season":3}));
    return {episodes:{1:{seasonNumber:3,episodeNumber:url.endsWith("38524") ? 13 : 1},S1:{seasonNumber:3,episodeNumber:13}}};
  });
  const result = await api.resolveRelease(api.parseRequest("tmdb:1429:3:13","series"));
  assert.equal(result.mal,38524);
  assert.equal(result.episode,1);
  assert.equal(await api.resolveRelease(api.parseRequest("1429","tv",3,99)),null);
});

test("incomplete or conflicting mappings cannot pick a random release", async () => {
  for (const missing of [true,false]) {
    const api = runtime(url => {
      if (url.includes("/imdb?id=tt2560140")) return [35760,38524].map(myanimelist =>
        ({myanimelist,media:"TV","thetvdb-season":3}));
      if (missing && url.endsWith("38524")) return null;
      return {episodes:{1:{seasonNumber:3,episodeNumber:1}}};
    });
    assert.equal(await api.resolveRelease(api.parseRequest("tt2560140:3:1","series")),null);
  }
});

test("retry failed lookups, coalesce concurrent requests", async () => {
  let calls = 0;
  const api = runtime(() => ++calls > 1 ? {myanimelist:16498} : null);
  const req = api.parseRequest("anilist:16498:5","anime");
  assert.equal(await api.resolveRelease(req),null);
  const pair = await Promise.all([api.resolveRelease(req),api.resolveRelease(req)]);
  assert.equal(calls,2);
  assert.equal(pair[1].mal,16498);
});

test("movie, missing episode, season keys and duplicate absolute episode", () => {
  const api = runtime();
  const part = {seasons:{2:{episodes:{1:{link:"correct"}}}}};
  assert.equal(api.getEpisodeLink(part,1,1),"correct");
  assert.equal(api.getEpisodeLink(part,1,2),null);
  part.seasons[1] = {episodes:{1:"other"}};
  assert.equal(api.getEpisodeLink(part,1,1),null);
  assert.equal(api.getEpisodeLink({type:"anime-serial",link:"root"},1,1),null);
  assert.equal(api.getEpisodeLink({type:"anime",link:"film"},1,1),"film");
});

test("end-to-end with stub player: exact release, voice, resolution, deduplication", async () => {
  const api = runtime(() => ({kitsu:1555,myanimelist:1735}));
  api.getKodikToken = async () => "fixture";
  const make = (name,type,quality,id=1735) => ({translation:{type,title:name},quality,
    shikimori_id:id,seasons:{1:{episodes:{500:"episode"}}}});
  let query;
  api.searchKodik = async (_,q) => {
    query=q;
    return {results:[make("AniDub","voice",720), make("Субтитры","subtitles",2160),
      make("Студия","voice",1080), make("Студия","voice",1080), make("Другая часть","voice",2160,20)]};
  };
  api.extractStream = async item => ({url:item.translation.title,quality:item.quality+"p"});
  const out = await api.module.exports.getStreams("kitsu:1555:500","series",2,1);
  assert.match(query,/^shikimori_id=1735&/);
  assert.deepEqual(Array.from(out,entry=>entry.url),["Студия","AniDub","Субтитры"]);
});
