using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using LibVLCSharp.Shared;
using Microsoft.Web.WebView2.Core;

namespace MaxFlixTV.Windows;

/// <summary>
/// MaxFlix TV Desktop: o site oficial roda no WebView2 (mesmo Supabase,
/// login, catalogo, favoritos, EPG, assinatura e Mercado Pago do APK/site)
/// e quem toca o video e o LibVLC embutido nesta janela — sem CORS, sem
/// mixed content, com H.264/H.265/AAC e aceleracao de hardware. A ponte e
/// a mesma do APK: window.MaxFlixNative.play(json).
/// </summary>
public partial class MainWindow : Window
{
    private const string SiteUrl = "https://maxtyzz.github.io/maxflix-tv/";
    private const string ReleasesApi =
        "https://api.github.com/repos/Maxtyzz/maxflix-tv/releases/latest";
    private static readonly string AppVersion =
        Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0";

    private LibVLC? _libVlc;
    private MediaPlayer? _player;
    private PlayPayload? _payload;
    private int _routeIndex;
    private int _round;                 // rodadas de reconexao (live)
    private bool _playing;              // ja tocou nesta rota
    private bool _playerOpen;
    private bool _fullscreen;
    private WindowState _prevState;
    private WindowStyle _prevStyle;
    private long _lastTime = -1;
    private DateTime _lastAdvance = DateTime.UtcNow;
    private DateTime _routeStarted = DateTime.UtcNow;
    private readonly List<string> _attemptErrors = new();
    private readonly DispatcherTimer _watchdog = new()
        { Interval = TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer _hideControls = new()
        { Interval = TimeSpan.FromSeconds(3) };
    private string? _updateUrl;
    private bool _seeking;

    public MainWindow()
    {
        InitializeComponent();
        _watchdog.Tick += OnWatchdog;
        _hideControls.Tick += (_, _) =>
        {
            if (_playerOpen && _playing)
            {
                ControlsBar.Visibility = Visibility.Collapsed;
                TopTitle.Visibility = Visibility.Collapsed;
                Cursor = Cursors.None;
            }
        };
        Loaded += async (_, _) =>
        {
            await InitWebAsync();
            _ = CheckUpdateAsync();
        };
        Closed += (_, _) => StopPlayer(release: true);
    }

    // ---------- log (sem query string de link assinado) ----------
    private static void Log(string message)
    {
        try
        {
            var dir = Path.Combine(Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData),
                "MaxFlixTV", "logs");
            Directory.CreateDirectory(dir);
            File.AppendAllText(Path.Combine(dir, "player.log"),
                $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}{Environment.NewLine}");
        }
        catch { /* log nunca derruba o player */ }
    }

    // ---------- site / ponte ----------
    private async Task InitWebAsync()
    {
        var userData = Path.Combine(Environment.GetFolderPath(
            Environment.SpecialFolder.LocalApplicationData),
            "MaxFlixTV", "WebView2");
        var env = await CoreWebView2Environment.CreateAsync(null, userData);
        await Web.EnsureCoreWebView2Async(env);
        var core = Web.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;

        // Ponte identica a do APK. So vale na origem oficial do site.
        await core.AddScriptToExecuteOnDocumentCreatedAsync($$"""
            if (location.origin === 'https://maxtyzz.github.io') {
              window.MaxFlixNative = {
                isNative: () => true,
                platform: () => 'windows',
                version: () => '{{AppVersion}}',
                play: (json) => window.chrome.webview.postMessage(
                  { kind: 'play', payload: json }),
                deliverChannel: (json) => window.chrome.webview.postMessage(
                  { kind: 'deliverChannel', payload: json }),
                channelError: (json) => window.chrome.webview.postMessage(
                  { kind: 'channelError', payload: json }),
              };
            }
            """);

        core.WebMessageReceived += OnWebMessage;
        core.NavigationStarting += (_, e) =>
        {
            // Site, Supabase e checkout do Mercado Pago ficam no app;
            // qualquer outro destino abre no navegador padrao.
            if (!IsAllowedInApp(e.Uri))
            {
                e.Cancel = true;
                OpenExternal(e.Uri);
            }
        };
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (IsAllowedInApp(e.Uri)) core.Navigate(e.Uri);
            else OpenExternal(e.Uri);
        };
        core.Navigate(SiteUrl);
    }

    private static bool IsAllowedInApp(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return false;
        if (u.Scheme != "https") return false;
        return u.Host == "maxtyzz.github.io" ||
               u.Host.EndsWith(".supabase.co") ||
               u.Host.EndsWith("mercadopago.com.br") ||
               u.Host.EndsWith("mercadopago.com") ||
               u.Host.EndsWith("mercadolibre.com");
    }

    private static void OpenExternal(string uri)
    {
        try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); }
        catch { /* sem navegador padrao: ignora */ }
    }

    private void OnWebMessage(object? sender,
        CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var kind = doc.RootElement.GetProperty("kind").GetString();
            var payload = doc.RootElement.GetProperty("payload").GetString() ?? "";
            Dispatcher.Invoke(() =>
            {
                switch (kind)
                {
                    case "play":
                        OpenPlayer(PlayPayload.Parse(payload));
                        break;
                    case "deliverChannel":
                        // Troca de canal direto no player aberto.
                        OpenPlayer(PlayPayload.Parse(payload), keepOpen: true);
                        break;
                    case "channelError":
                        Log($"channelError {payload}");
                        LoadingStatus.Text =
                            "Esse canal nao respondeu agora. Escolha outro na lista.";
                        break;
                }
            });
        }
        catch (Exception ex) { Log($"ponte: {ex.Message}"); }
    }

    private void RequestChannel(string channelId)
    {
        // O site (vivo atras do player) pede a fonte ao servidor e
        // devolve por deliverChannel/channelError, igual ao APK.
        LoadingStatus.Text = "Carregando canal...";
        LoadingBox.Visibility = Visibility.Visible;
        var js = "window.MaxFlixNativeChannelRequest&&" +
                 $"window.MaxFlixNativeChannelRequest({JsonSerializer.Serialize(channelId)})";
        _ = Web.CoreWebView2?.ExecuteScriptAsync(js);
    }

    // ---------- LibVLC ----------
    private void EnsureLibVlc()
    {
        if (_libVlc != null) return;
        var nativeDir = Path.Combine(AppContext.BaseDirectory, "libvlc", "win-x64");
        if (Directory.Exists(nativeDir)) Core.Initialize(nativeDir);
        else Core.Initialize();
        _libVlc = new LibVLC(
            "--no-video-title-show",
            "--avcodec-hw=any",          // aceleracao de hardware (DXVA2/D3D11VA)
            "--network-caching=3000",    // buffer de rede enxuto p/ PC modesto
            "--live-caching=3000",
            "--http-reconnect",
            "--adaptive-logic=ratebased",// qualidade adaptativa da fonte
            "--no-spu");                 // legenda so se o cliente escolher
        _player = new MediaPlayer(_libVlc);
        Video.MediaPlayer = _player;
        _player.Playing += (_, _) => Dispatcher.Invoke(OnPlaying);
        _player.Paused += (_, _) => Dispatcher.Invoke(() =>
            PlayPauseBtn.Content = "▶");
        _player.EncounteredError += (_, _) => Dispatcher.Invoke(() =>
            OnRouteFailed("erro do LibVLC"));
        _player.EndReached += (_, _) => Dispatcher.Invoke(() =>
        {
            if (_payload?.Live == true) OnRouteFailed("transmissao encerrou");
            else ClosePlayer();
        });
        _player.Buffering += (_, e) => Dispatcher.Invoke(() =>
        {
            if (!_playing)
                LoadingStatus.Text = $"Carregando... {e.Cache:0}%";
        });
        _player.TimeChanged += (_, e) => Dispatcher.Invoke(() =>
        {
            if (_seeking || _payload?.Live == true) return;
            var len = _player?.Length ?? 0;
            if (len > 0)
            {
                Seek.Value = e.Time * 1000.0 / len;
                TimeNow.Text = Fmt(e.Time);
                TimeTotal.Text = Fmt(len);
            }
        });
    }

    private static string Fmt(long ms)
    {
        var t = TimeSpan.FromMilliseconds(Math.Max(0, ms));
        return t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss") : t.ToString(@"m\:ss");
    }

    private void OpenPlayer(PlayPayload payload, bool keepOpen = false)
    {
        EnsureLibVlc();
        _payload = payload;
        _routeIndex = 0;
        _round = 0;
        _attemptErrors.Clear();
        _playerOpen = true;
        // Airspace (tela preta 30/12 23:47): o WebView2 e uma janela
        // nativa (HWND) e renderiza POR CIMA de qualquer conteudo WPF
        // irmao -- o player abria e tocava escondido atras do site, e
        // o cliente via so o video web preto pausado. Esconder o site
        // enquanto o player esta aberto e a correcao; ele volta no
        // ClosePlayer com login/guia intactos.
        Web.Visibility = Visibility.Collapsed;
        PlayerLayer.Visibility = Visibility.Visible;
        ErrorBox.Visibility = Visibility.Collapsed;
        ChannelPanel.Visibility = Visibility.Collapsed;
        ChannelsBtn.Visibility = payload.Channels.Count > 0
            ? Visibility.Visible : Visibility.Collapsed;
        SeekRow.Visibility = payload.Live
            ? Visibility.Collapsed : Visibility.Visible;
        TopTitle.Text = payload.Title;
        TopTitle.Visibility = Visibility.Visible;
        LoadingTitle.Text = payload.Title;
        LoadingLogo.Source = null;
        if (Uri.TryCreate(payload.LogoUrl, UriKind.Absolute, out var logo) &&
            logo.Scheme == "https")
        {
            try { LoadingLogo.Source = new BitmapImage(logo); } catch { }
        }
        // Logo brilhando/pulsando enquanto carrega, igual ao APK.
        LoadingLogo.BeginAnimation(OpacityProperty, new DoubleAnimation
        {
            From = 0.55, To = 1.0, Duration = TimeSpan.FromMilliseconds(900),
            AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever,
        });
        ChannelList.ItemsSource = payload.Channels;
        ChannelList.SelectedItem =
            payload.Channels.FirstOrDefault(c => c.Current);
        ShowControls();
        StartRoute(0);
        _watchdog.Start();
        if (!keepOpen) Focus();
    }

    private void StartRoute(int index)
    {
        if (_payload == null || _player == null || _libVlc == null) return;
        if (index >= _payload.Routes.Count)
        {
            // Live: reconecta sozinho algumas rodadas antes de desistir.
            if (_payload.Live && _round < 3 && _payload.Routes.Count > 0)
            {
                _round++;
                Log($"reconexao rodada {_round}");
                LoadingStatus.Text = "Reconectando...";
                _ = Task.Delay(1500 * _round).ContinueWith(_ =>
                    Dispatcher.Invoke(() => { if (_playerOpen) StartRoute(0); }));
                return;
            }
            ShowError();
            return;
        }
        _routeIndex = index;
        _playing = false;
        _lastTime = -1;
        _lastAdvance = DateTime.UtcNow;
        _routeStarted = DateTime.UtcNow;
        var route = _payload.Routes[index];
        LoadingBox.Visibility = Visibility.Visible;
        LoadingStatus.Text = "Carregando...";
        ErrorBox.Visibility = Visibility.Collapsed;
        Log($"rota {index + 1}/{_payload.Routes.Count} " +
            $"{(route.Proxy ? "proxy" : "direto")} {VersionCheck.SafeUrl(route.Url)}");

        using var media = new Media(_libVlc, new Uri(route.Url));
        media.AddOption(":network-caching=3000");
        media.AddOption(":adaptive-maxwidth=1920");
        media.AddOption(":adaptive-maxheight=1080");
        if (route.Referer.Length > 0)
            media.AddOption($":http-referrer={route.Referer}");
        media.AddOption(":http-user-agent=" + (route.UserAgent.Length > 0
            ? route.UserAgent
            : $"MaxFlixTV/{AppVersion} (Windows) LibVLC"));
        _player.Stop();
        _player.Play(media);
        _player.Volume = (int)Volume.Value;
    }

    private void OnPlaying()
    {
        _playing = true;
        _round = 0;
        _lastAdvance = DateTime.UtcNow;
        LoadingBox.Visibility = Visibility.Collapsed;
        LoadingLogo.BeginAnimation(OpacityProperty, null);
        PlayPauseBtn.Content = "❚❚";
        Log($"tocando rota {_routeIndex + 1}");
        ShowControls();
    }

    private void OnRouteFailed(string reason)
    {
        if (!_playerOpen || _payload == null) return;
        var route = _routeIndex < _payload.Routes.Count
            ? _payload.Routes[_routeIndex] : null;
        var detail = route == null ? reason
            : $"{reason} em {VersionCheck.SafeUrl(route.Url)}";
        _attemptErrors.Add(detail);
        Log($"falha rota {_routeIndex + 1}: {detail}");
        StartRoute(_routeIndex + 1);
    }

    private void OnWatchdog(object? sender, EventArgs e)
    {
        if (!_playerOpen || _player == null || _payload == null) return;
        var now = DateTime.UtcNow;
        if (!_playing)
        {
            // Fonte morta nao segura a tela: troca de rota no prazo.
            var limit = _payload.Live ? 15 : 20;
            if ((now - _routeStarted).TotalSeconds > limit)
                OnRouteFailed($"sem resposta em {limit}s");
            return;
        }
        // Travou de verdade (tempo parado com play): reconecta/troca rota.
        if (_player.IsPlaying)
        {
            if (_player.Time != _lastTime)
            {
                _lastTime = _player.Time;
                _lastAdvance = now;
            }
            else if ((now - _lastAdvance).TotalSeconds > 12)
                OnRouteFailed("imagem travada por 12s");
        }
    }

    private void ShowError()
    {
        LoadingBox.Visibility = Visibility.Collapsed;
        ErrorText.Text = _attemptErrors.Count > 0
            ? "Tentamos todas as fontes autorizadas e nenhuma tocou. " +
              "Detalhe: " + string.Join(" · ", _attemptErrors.Take(4))
            : "Nenhuma fonte disponivel para este titulo agora.";
        ErrorBox.Visibility = Visibility.Visible;
        ShowControls();
    }

    private void StopPlayer(bool release = false)
    {
        _watchdog.Stop();
        try { _player?.Stop(); } catch { }
        if (release)
        {
            _player?.Dispose();
            _libVlc?.Dispose();
            _player = null;
            _libVlc = null;
        }
    }

    private void ClosePlayer()
    {
        var pos = _player?.Time ?? 0;
        var dur = _player?.Length ?? 0;
        StopPlayer();
        _playerOpen = false;
        if (_fullscreen) ToggleFullscreen();
        PlayerLayer.Visibility = Visibility.Collapsed;
        Web.Visibility = Visibility.Visible;
        Cursor = Cursors.Arrow;
        var js = "window.MaxFlixNativeResult&&window.MaxFlixNativeResult(" +
                 $"{{position_ms:{pos},duration_ms:{dur}}})";
        _ = Web.CoreWebView2?.ExecuteScriptAsync(js);
        Web.Focus();
    }

    // ---------- controles ----------
    private void ShowControls()
    {
        ControlsBar.Visibility = Visibility.Visible;
        if (_playing) TopTitle.Visibility = Visibility.Visible;
        Cursor = Cursors.Arrow;
        _hideControls.Stop();
        _hideControls.Start();
    }

    private void OnMouseMove(object sender, MouseEventArgs e)
    {
        if (_playerOpen) ShowControls();
    }

    private void OnClosePlayer(object sender, RoutedEventArgs e) => ClosePlayer();

    private void OnRetry(object sender, RoutedEventArgs e)
    {
        if (_payload == null) return;
        _round = 0;
        _attemptErrors.Clear();
        StartRoute(0);
    }

    private void OnPlayPause(object sender, RoutedEventArgs e)
    {
        if (_player == null) return;
        if (_player.IsPlaying) _player.Pause();
        else _player.Play();
    }

    private void OnMute(object sender, RoutedEventArgs e)
    {
        if (_player != null) _player.Mute = !_player.Mute;
    }

    private void OnVolumeChanged(object sender,
        RoutedPropertyChangedEventArgs<double> e)
    {
        if (_player != null) _player.Volume = (int)e.NewValue;
    }

    private void OnSeekCommit(object sender, MouseButtonEventArgs e)
    {
        if (_player == null || _payload?.Live == true) return;
        var len = _player.Length;
        if (len > 0) _player.Time = (long)(Seek.Value / 1000.0 * len);
        _seeking = false;
    }

    private void OnToggleChannels(object sender, RoutedEventArgs e)
    {
        ChannelPanel.Visibility = ChannelPanel.Visibility == Visibility.Visible
            ? Visibility.Collapsed : Visibility.Visible;
        ShowControls();
    }

    private void OnChannelSelected(object sender, SelectionChangedEventArgs e)
    {
        if (ChannelList.SelectedItem is not ChannelEntry ch) return;
        if (_payload != null && ch.Id == _payload.CurrentId) return;
        ChannelPanel.Visibility = Visibility.Collapsed;
        RequestChannel(ch.Id);
    }

    private void TrackMenu(Button anchor, IEnumerable<(int Id, string Name)> tracks,
        int current, Action<int> pick, string empty)
    {
        var menu = new ContextMenu();
        var list = tracks.ToList();
        if (list.Count == 0)
            menu.Items.Add(new MenuItem { Header = empty, IsEnabled = false });
        foreach (var (id, name) in list)
        {
            var item = new MenuItem
            {
                Header = name,
                IsCheckable = true,
                IsChecked = id == current,
            };
            var captured = id;
            item.Click += (_, _) => pick(captured);
            menu.Items.Add(item);
        }
        menu.PlacementTarget = anchor;
        menu.IsOpen = true;
    }

    private void OnAudioMenu(object sender, RoutedEventArgs e)
    {
        if (_player == null) return;
        TrackMenu(AudioBtn,
            _player.AudioTrackDescription.Select(t => (t.Id, t.Name)),
            _player.AudioTrack, id => _player.SetAudioTrack(id),
            "Sem faixa de audio");
    }

    private void OnSubsMenu(object sender, RoutedEventArgs e)
    {
        if (_player == null) return;
        TrackMenu(SubsBtn,
            _player.SpuDescription.Select(t => (t.Id, t.Name)),
            _player.Spu, id => _player.SetSpu(id),
            "Sem legendas nesta fonte");
    }

    private void OnFullscreen(object sender, RoutedEventArgs e) =>
        ToggleFullscreen();

    private void ToggleFullscreen()
    {
        if (!_fullscreen)
        {
            _prevState = WindowState;
            _prevStyle = WindowStyle;
            WindowStyle = WindowStyle.None;
            WindowState = WindowState.Maximized;
            _fullscreen = true;
        }
        else
        {
            WindowStyle = _prevStyle;
            WindowState = _prevState;
            _fullscreen = false;
        }
    }

    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (!_playerOpen) return;
        ShowControls();
        switch (e.Key)
        {
            case Key.Escape:
                if (_fullscreen) ToggleFullscreen();
                else ClosePlayer();
                e.Handled = true;
                break;
            case Key.Space:
            case Key.MediaPlayPause:
                OnPlayPause(sender, e);
                e.Handled = true;
                break;
            case Key.F:
                ToggleFullscreen();
                e.Handled = true;
                break;
            case Key.M:
                OnMute(sender, e);
                break;
            case Key.L:
                OnToggleChannels(sender, e);
                break;
            case Key.Left:
                if (_player != null && _payload?.Live != true)
                    _player.Time = Math.Max(0, _player.Time - 10000);
                break;
            case Key.Right:
                if (_player != null && _payload?.Live != true)
                    _player.Time += 10000;
                break;
            case Key.Up:
                Volume.Value = Math.Min(100, Volume.Value + 5);
                break;
            case Key.Down:
                Volume.Value = Math.Max(0, Volume.Value - 5);
                break;
            case Key.PageDown:
            case Key.PageUp:
                StepChannel(e.Key == Key.PageDown ? 1 : -1);
                break;
        }
    }

    private void StepChannel(int delta)
    {
        if (_payload == null || _payload.Channels.Count == 0) return;
        var idx = _payload.Channels.FindIndex(c => c.Id == _payload.CurrentId);
        var next = idx + delta;
        if (next < 0 || next >= _payload.Channels.Count) return;
        RequestChannel(_payload.Channels[next].Id);
    }

    // ---------- atualizacao (GitHub Releases) ----------
    private async Task CheckUpdateAsync()
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
            http.DefaultRequestHeaders.UserAgent.ParseAdd(
                $"MaxFlixTV/{AppVersion} (Windows)");
            var json = await http.GetStringAsync(ReleasesApi);
            using var doc = JsonDocument.Parse(json);
            var tag = doc.RootElement.GetProperty("tag_name").GetString();
            if (!VersionCheck.IsNewer(AppVersion, tag)) return;
            string? setup = null;
            if (doc.RootElement.TryGetProperty("assets", out var assets))
                foreach (var a in assets.EnumerateArray())
                {
                    var name = a.GetProperty("name").GetString() ?? "";
                    if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                        setup = a.GetProperty("browser_download_url").GetString();
                }
            _updateUrl = setup ??
                doc.RootElement.GetProperty("html_url").GetString();
            Dispatcher.Invoke(() =>
            {
                UpdateText.Text =
                    $"Nova versao do MaxFlix TV disponivel ({tag}). " +
                    "Sua assinatura continua a mesma.";
                UpdateBar.Visibility = Visibility.Visible;
            });
        }
        catch { /* sem internet/sem release: silencioso */ }
    }

    private void OnUpdateDownload(object sender, RoutedEventArgs e)
    {
        if (_updateUrl != null) OpenExternal(_updateUrl);
        UpdateBar.Visibility = Visibility.Collapsed;
    }

    private void OnUpdateLater(object sender, RoutedEventArgs e) =>
        UpdateBar.Visibility = Visibility.Collapsed;
}
