using MaxFlixTV.Windows;

var failures = 0;
void Check(string name, bool ok)
{
    Console.WriteLine($"{(ok ? "ok" : "FALHOU")} - {name}");
    if (!ok) failures++;
}

// Payload igual ao buildNativePayload do site (canal com 2 fontes).
var payload = PlayPayload.Parse("""
{
  "title": "History Channel", "live": true, "current_id": "1296",
  "sources": [
    { "original_url": "http://fonte1.example/live.m3u8?token=segredo",
      "url": "https://proxy.example/s/abc", "proxy_url": "https://proxy.example/s/abc",
      "type": "hls", "proxied": true,
      "referer": "https://fonte1.example/", "user_agent": "UA-da-fonte" },
    { "original_url": "", "url": "https://fonte2.example/canal.ts",
      "proxy_url": "", "type": "mpegts", "proxied": false }
  ],
  "channels": [
    { "id": "1291", "name": "Discovery History", "number": 1291,
      "category": "Documentarios", "current": false },
    { "id": "1296", "name": "History Channel", "number": 1296,
      "category": "Documentarios", "current": true }
  ],
  "info": { "logo_url": "https://img.example/history.png" }
}
""");

Check("titulo/live/logo", payload.Title == "History Channel" && payload.Live &&
    payload.LogoUrl.EndsWith("history.png"));
Check("3 rotas (direto+proxy da 1a, direto da 2a)", payload.Routes.Count == 3);
Check("direto HTTP primeiro (igual APK, sem mixed content)",
    payload.Routes[0].Url.StartsWith("http://fonte1") && !payload.Routes[0].Proxy);
Check("proxy assinado e a reserva", payload.Routes[1].Proxy);
Check("referer/UA da fonte preservados",
    payload.Routes[0].Referer == "https://fonte1.example/" &&
    payload.Routes[0].UserAgent == "UA-da-fonte");
Check("canais com atual marcado", payload.Channels.Count == 2 &&
    payload.Channels[1].Current);

// Filme: fonte unica proxied nao duplica rota.
var movie = PlayPayload.Parse("""
{ "title": "Filme", "live": false, "sources": [
  { "original_url": "https://cdn.example/filme.mkv",
    "url": "https://proxy.example/f", "proxy_url": "https://proxy.example/f",
    "type": "mp4", "proxied": true } ] }
""");
Check("filme MKV direto + proxy", movie.Routes.Count == 2 && !movie.Live);

// Embed/pagina comum e lixo nao viram rota.
var junk = PlayPayload.Parse("""
{ "title": "X", "sources": [
  { "original_url": "javascript:alert(1)", "url": "", "proxy_url": "" },
  { "original_url": "", "url": "", "proxy_url": "" } ] }
""");
Check("rota invalida descartada", junk.Routes.Count == 0);

// Atualizacao: tag do GitHub Releases.
Check("v1.1.0 > 1.0.0", VersionCheck.IsNewer("1.0.0", "v1.1.0"));
Check("windows-v2.0.0 > 1.0.0", VersionCheck.IsNewer("1.0.0", "windows-v2.0.0"));
Check("v1.0.0 nao e nova", !VersionCheck.IsNewer("1.0.0", "v1.0.0"));
Check("tag vazia nao e nova", !VersionCheck.IsNewer("1.0.0", null));

// Log nunca leva query de link assinado.
Check("SafeUrl sem query",
    VersionCheck.SafeUrl("https://proxy.example/s/abc?token=segredo") ==
    "https://proxy.example/s/abc");

Console.WriteLine(failures == 0 ? "TODOS OS TESTES PASSARAM" :
    $"{failures} FALHA(S)");
return failures;
