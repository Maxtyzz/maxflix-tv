using System.Text.Json;

namespace MaxFlixTV.Windows;

/// <summary>Uma rota de reproducao (direto do PC ou proxy assinado).</summary>
public sealed record PlayRoute(string Url, string Type, string Referer,
    string UserAgent, bool Proxy);

public sealed record ChannelEntry(string Id, string Name, int Number,
    string Category, bool Current);

/// <summary>Payload que o site manda pela ponte MaxFlixNative.play(json),
/// o mesmo formato do APK Android (buildNativePayload no app.js).</summary>
public sealed class PlayPayload
{
    public string Title { get; init; } = "MaxFlix TV";
    public bool Live { get; init; }
    public string CurrentId { get; init; } = "";
    public string LogoUrl { get; init; } = "";
    public List<PlayRoute> Routes { get; init; } = new();
    public List<ChannelEntry> Channels { get; init; } = new();

    public static PlayPayload Parse(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        string Str(JsonElement e, string name) =>
            e.ValueKind == JsonValueKind.Object &&
            e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
                ? v.GetString() ?? "" : "";
        bool Bool(JsonElement e, string name) =>
            e.ValueKind == JsonValueKind.Object &&
            e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

        var routes = new List<PlayRoute>();
        var seen = new HashSet<string>();
        void AddRoute(string url, JsonElement s, bool proxy)
        {
            if (string.IsNullOrWhiteSpace(url)) return;
            if (!url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
            if (!seen.Add(url)) return;
            routes.Add(new PlayRoute(url, Str(s, "type"), Str(s, "referer"),
                Str(s, "user_agent"), proxy));
        }

        if (root.TryGetProperty("sources", out var sources) &&
            sources.ValueKind == JsonValueKind.Array)
        {
            foreach (var s in sources.EnumerateArray())
            {
                // Mesma ordem do APK: direto do aparelho primeiro (sem CORS,
                // sem mixed content), proxy assinado como reserva.
                var direct = Str(s, "original_url");
                if (direct.Length == 0 && !Bool(s, "proxied")) direct = Str(s, "url");
                var proxy = Str(s, "proxy_url");
                if (proxy.Length == 0 && Bool(s, "proxied")) proxy = Str(s, "url");
                AddRoute(direct, s, proxy: false);
                if (proxy != direct) AddRoute(proxy, s, proxy: true);
            }
        }

        var channels = new List<ChannelEntry>();
        if (root.TryGetProperty("channels", out var chans) &&
            chans.ValueKind == JsonValueKind.Array)
        {
            foreach (var c in chans.EnumerateArray())
            {
                var id = Str(c, "id");
                if (id.Length == 0) continue;
                var number = c.TryGetProperty("number", out var n) &&
                    n.ValueKind == JsonValueKind.Number ? n.GetInt32() : 0;
                channels.Add(new ChannelEntry(id, Str(c, "name"), number,
                    Str(c, "category"), Bool(c, "current")));
            }
        }

        var logo = "";
        if (root.TryGetProperty("info", out var info))
            logo = Str(info, "logo_url");

        return new PlayPayload
        {
            Title = Str(root, "title") is { Length: > 0 } t ? t : "MaxFlix TV",
            Live = Bool(root, "live"),
            CurrentId = Str(root, "current_id"),
            LogoUrl = logo,
            Routes = routes,
            Channels = channels,
        };
    }
}

public static class VersionCheck
{
    /// <summary>Compara a versao instalada com a tag do GitHub Release
    /// (ex.: "v1.1.0" ou "windows-v1.1.0"). True = tem versao nova.</summary>
    public static bool IsNewer(string current, string? releaseTag)
    {
        if (string.IsNullOrWhiteSpace(releaseTag)) return false;
        var tag = releaseTag.Trim();
        var i = tag.IndexOf('v');
        if (i >= 0) tag = tag[(i + 1)..];
        tag = tag.Split('-', '+')[0];
        return Version.TryParse(current, out var cur) &&
               Version.TryParse(tag, out var next) && next > cur;
    }

    /// <summary>URL sem query string para log: link assinado nunca vai
    /// inteiro para o arquivo de log.</summary>
    public static string SafeUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var u)
            ? $"{u.Scheme}://{u.Host}{u.AbsolutePath}"
            : "(url invalida)";
}
