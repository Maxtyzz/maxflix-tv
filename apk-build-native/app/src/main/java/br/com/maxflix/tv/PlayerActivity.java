package br.com.maxflix.tv;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Rational;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.text.Editable;
import android.text.TextWatcher;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Player nativo da MaxFlix (ExoPlayer/Media3).
 *
 * Diferenca pra WebView: conecta direto no fornecedor, do IP do aparelho,
 * sem CORS, sem mixed content (canal HTTP toca) e sem o proxy no meio.
 * Ordem por fonte vinculada: URL direta -> proxy assinado -> proxima fonte.
 * So recebe a fonte do canal/filme clicado (entrega validada no servidor);
 * a lista inteira nunca vem pro aparelho.
 */
public class PlayerActivity extends Activity {
    public static final String EXTRA_PAYLOAD = "payload";

    private static class Route {
        String url; String type; String referer; String userAgent; boolean proxy;
    }

    // Canal da aba esquerda do player (so id/nome/numero/categoria:
    // nenhuma url vem pro aparelho; a fonte do canal escolhido e
    // entregue pelo servidor na troca direto, sem fechar o player).
    private static class Chan {
        String id; String name; String category; int number; boolean current;
    }

    private final List<Route> routes = new ArrayList<>();
    private final List<Chan> channels = new ArrayList<>();
    private LinearLayout channelPanel;
    private LinearLayout channelList;
    private ScrollView channelScroll;
    private EditText channelSearch;
    private Button channelToggle;
    private View currentRow;
    private final Runnable hidePanelRunnable = () -> setPanelVisible(false);
    // Info do canal no canto esquerdo inferior (numero/nome/programa),
    // igual a referencia: aparece com os controles e some sozinha.
    private LinearLayout infoBox;
    private TextView badgeView;
    private TextView infoLetterView;
    private ImageView infoLogoView;
    private TextView infoNumberView;
    private TextView infoNameView;
    private TextView infoProgramView;
    private TextView infoCategoryView;
    private TextView loadingLetterView;
    private ImageView loadingLogoView;
    private TextView loadingNameView;
    private int logoSeq;
    // Troca de canal direto (20:04): player NAO fecha; o canal atual
    // segue tocando enquanto o site busca a fonte do novo atras dele.
    private String pendingChannelId;
    private String prevTitle;
    private String prevCurrentId;
    private final Runnable channelTimeoutRunnable = () -> {
        if (pendingChannelId != null) onChannelError(null);
    };
    private int infoNumber;
    private String infoCategory = "";
    private String infoLogoUrl = "";
    private final List<String> infoLogoUrls = new ArrayList<>();
    private String infoProgram = "";
    private String infoProgramTime = "";
    private String infoProgramNext = "";
    private int videoHeight;
    // Logo do canal no meio, brilhando/pulsando, enquanto carrega.
    private LinearLayout loadingBox;
    private android.animation.AnimatorSet loadingAnim;
    private final Runnable showLoadingRunnable = () -> setLoadingVisible(true);
    private final Runnable hideInfoRunnable = () -> {
        if (infoBox != null) infoBox.setVisibility(View.GONE);
        if (badgeView != null) badgeView.setVisibility(View.GONE);
    };
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private PlayerView playerView;
    private TextView titleView;
    private TextView statusView;
    private LinearLayout errorBox;
    private String title = "MaxFlix TV";
    private boolean live;
    private long maxSeconds;
    private int routeIndex;
    private long attemptStartedAt;
    private long lastPosition = -1;
    private long lastAdvanceAt;
    private boolean playedThisRoute;
    private boolean retriedThisRoute;
    private long resumePositionMs;
    private long startedAtMs;

    private final Runnable watchdog = new Runnable() {
        @Override public void run() {
            tick();
            handler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Player sempre na horizontal (16:9), nunca 9:16 vertical.
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        startedAtMs = System.currentTimeMillis();
        MainActivity.currentPlayer = this;
        parsePayload(getIntent().getStringExtra(EXTRA_PAYLOAD));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setControllerShowTimeoutMs(4000);
        playerView.setUseController(true);
        // Sem setas de anterior/proximo no controle (pedido 20:05).
        playerView.setShowNextButton(false);
        playerView.setShowPreviousButton(false);
        root.addView(playerView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        titleView = new TextView(this);
        titleView.setText(title);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(18);
        titleView.setSingleLine(true);
        titleView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        titleView.setVisibility(View.GONE);
        titleView.setPadding(channels.isEmpty() ? 48 : dp(150), 36, 48, 12);
        titleView.setShadowLayer(6, 0, 2, Color.BLACK);
        FrameLayout.LayoutParams tp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT);
        tp.gravity = Gravity.TOP | Gravity.START;
        root.addView(titleView, tp);

        statusView = new TextView(this);
        statusView.setTextColor(0xFFFFC9C9);
        statusView.setTextSize(15);
        statusView.setPadding(48, 12, 48, 36);
        statusView.setShadowLayer(6, 0, 2, Color.BLACK);
        FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT);
        sp.gravity = Gravity.BOTTOM | Gravity.START;
        if (live) sp.setMargins(0, 0, 0, dp(104));
        root.addView(statusView, sp);

        if (live) buildInfoBox(root);
        buildLoadingBox(root);

        errorBox = new LinearLayout(this);
        errorBox.setOrientation(LinearLayout.VERTICAL);
        errorBox.setGravity(Gravity.CENTER);
        errorBox.setBackgroundColor(0xE6101014);
        errorBox.setPadding(64, 48, 64, 48);
        errorBox.setVisibility(View.GONE);
        TextView errTitle = new TextView(this);
        errTitle.setText("Transmissão indisponível agora");
        errTitle.setTextColor(Color.WHITE);
        errTitle.setTextSize(24);
        errTitle.setGravity(Gravity.CENTER);
        errorBox.addView(errTitle);
        TextView errBody = new TextView(this);
        errBody.setText("Nenhuma fonte deste canal respondeu. Tente de novo ou volte e escolha outro.");
        errBody.setTextColor(0xFFCCCCCC);
        errBody.setTextSize(16);
        errBody.setGravity(Gravity.CENTER);
        errBody.setPadding(0, 24, 0, 36);
        errorBox.addView(errBody);
        Button retry = new Button(this);
        retry.setText("Tentar de novo");
        retry.setOnClickListener(v -> { errorBox.setVisibility(View.GONE); startRoute(0); });
        errorBox.addView(retry);
        Button back = new Button(this);
        back.setText("Voltar");
        back.setOnClickListener(v -> finishWithResult());
        errorBox.addView(back);
        root.addView(errorBox, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        if (!channels.isEmpty()) buildChannelPanel(root);
        updateChannelUi();

        setContentView(root);
        hideSystemUi();
        // Player abriu: aba de canais ja aparece a esquerda (pedido
        // 30/12 19:51); some sozinha e volta no botao/◀ do controle.
        if (channelPanel != null) setPanelVisible(true);
        showInfoTemporarily();
        playerView.setControllerVisibilityListener(
                (PlayerView.ControllerVisibilityListener) visibility -> {
            if (visibility == View.VISIBLE) showInfoTemporarily();
        });
        playerView.requestFocus();

        if (routes.isEmpty()) { showError(); return; }
        startRoute(0);
        handler.postDelayed(watchdog, 1000);
    }

    private void parsePayload(String payload) {
        routes.clear();
        channels.clear();
        infoNumber = 0; infoCategory = ""; infoLogoUrl = ""; infoLogoUrls.clear();
        infoProgram = ""; infoProgramTime = ""; infoProgramNext = "";
        try {
            JSONObject o = new JSONObject(payload == null ? "{}" : payload);
            title = cleanTitle(o.optString("title", o.optString("name", "MaxFlix TV")));
            live = o.optBoolean("live", false);
            maxSeconds = o.optLong("max_seconds", 0);
            resumePositionMs = o.optLong("start_position_ms", 0);
            JSONArray chans = o.optJSONArray("channels");
            String currentId = o.optString("current_id", "");
            if (chans != null) {
                for (int i = 0; i < chans.length(); i++) {
                    JSONObject c = chans.optJSONObject(i);
                    if (c == null || c.optString("id", "").isEmpty()) continue;
                    Chan ch = new Chan();
                    ch.id = c.optString("id");
                    ch.name = c.optString("name", "Canal");
                    ch.category = c.optString("category", "");
                    ch.number = c.optInt("number", 0);
                    ch.current = c.optBoolean("current", false)
                            || ch.id.equals(currentId);
                    channels.add(ch);
                }
            }
            JSONObject info = o.optJSONObject("info");
            if (info != null) {
                infoNumber = info.optInt("number", 0);
                infoCategory = info.optString("category", "");
                infoLogoUrl = info.optString("logo_url", "");
                JSONArray logoUrls = info.optJSONArray("logo_urls");
                if (logoUrls != null) for (int i = 0; i < logoUrls.length(); i++) {
                    String u = logoUrls.optString(i, "");
                    if (!u.isEmpty() && !infoLogoUrls.contains(u)) infoLogoUrls.add(u);
                }
                if (!infoLogoUrl.isEmpty() && !infoLogoUrls.contains(infoLogoUrl))
                    infoLogoUrls.add(0, infoLogoUrl);
                infoProgram = info.optString("program", "");
                infoProgramTime = info.optString("program_time", "");
                infoProgramNext = info.optString("program_next", "");
            }
            if (infoNumber == 0) {
                for (Chan ch : channels) if (ch.current) {
                    infoNumber = ch.number;
                    if (infoCategory.isEmpty()) infoCategory = ch.category;
                }
            }
            JSONArray sources = o.optJSONArray("sources");
            if (sources == null) sources = new JSONArray().put(o);
            for (int i = 0; i < sources.length(); i++) {
                JSONObject s = sources.optJSONObject(i);
                if (s == null) continue;
                String direct = s.optString("original_url", "");
                if (direct.isEmpty() && !s.optBoolean("proxied", false))
                    direct = s.optString("url", "");
                String proxy = s.optString("proxy_url", "");
                if (proxy.isEmpty() && s.optBoolean("proxied", false))
                    proxy = s.optString("url", "");
                addRoute(direct, s, false);
                if (!proxy.equals(direct)) addRoute(proxy, s, true);
            }
        } catch (Exception ignored) { }
    }

    private void addRoute(String url, JSONObject s, boolean proxy) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        for (Route r : routes) if (r.url.equals(url)) return;
        Route r = new Route();
        r.url = url;
        r.type = s.optString("type", "");
        r.referer = s.optString("referer", "");
        r.userAgent = s.optString("user_agent", "");
        r.proxy = proxy;
        routes.add(r);
    }

    private void startRoute(int index) {
        routeIndex = index;
        playedThisRoute = false;
        retriedThisRoute = false;
        lastPosition = -1;
        attemptStartedAt = System.currentTimeMillis();
        lastAdvanceAt = attemptStartedAt;
        Route route = routes.get(index);
        // "Carregando fonte x de y" invisivel (pedido 30/12 20:13):
        // quem mostra o carregamento e a logo brilhando no meio.
        statusView.setVisibility(View.GONE);
        // Nome uma vez so: no loading ele fica embaixo da logo; o
        // titulo do canto so aparece quando o video toca.
        titleView.setVisibility(View.GONE);
        updateBadge();
        setLoadingVisible(true);

        releasePlayer();

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent(route.userAgent.isEmpty()
                        ? "MaxFlixTV/1.2.3 (Android) ExoPlayer" : route.userAgent)
                .setConnectTimeoutMs(12000)
                .setReadTimeoutMs(20000)
                .setAllowCrossProtocolRedirects(true);
        if (!route.referer.isEmpty()) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Referer", route.referer);
            http.setDefaultRequestProperties(headers);
        }

        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(15000, 50000, 2500, 5000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(trackSelector.buildUponParameters()
                .setMaxVideoSize(1920, 1080)
                .setMaxVideoBitrate(9000000)
                .build());

        player = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setTrackSelector(trackSelector)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(this)
                        .setDataSourceFactory(http))
                .build();
        playerView.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override public void onPlayerError(PlaybackException error) {
                onRouteFailed();
            }
            @Override public void onVideoSizeChanged(VideoSize size) {
                if (size.height > 0) { videoHeight = size.height; updateBadge(); }
            }
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) finishWithResult();
                else if (state == Player.STATE_BUFFERING && playedThisRoute) {
                    handler.removeCallbacks(showLoadingRunnable);
                    handler.postDelayed(showLoadingRunnable, 1500);
                } else if (state == Player.STATE_READY) {
                    handler.removeCallbacks(showLoadingRunnable);
                }
            }
            @Override public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) {
                    playedThisRoute = true;
                    handler.removeCallbacks(showLoadingRunnable);
                    setLoadingVisible(false);
                    lastAdvanceAt = System.currentTimeMillis();
                    statusView.setVisibility(View.GONE);
                    updateBadge();
                    showInfoTemporarily();
                    titleView.setVisibility(View.VISIBLE);
                    handler.postDelayed(() -> titleView.setVisibility(View.GONE), 4000);
                }
            }
        });

        MediaItem.Builder item = new MediaItem.Builder().setUri(Uri.parse(route.url));
        String path = route.url.toLowerCase();
        // .ts direto = stream progressivo (extrator TS); o proxy converte pra .m3u8.
        if (path.contains(".m3u8") || (route.proxy && "hls".equals(route.type)))
            item.setMimeType(MimeTypes.APPLICATION_M3U8);
        if (live) {
            item.setLiveConfiguration(new MediaItem.LiveConfiguration.Builder()
                    .setTargetOffsetMs(10000)
                    .setMinOffsetMs(5000)
                    .setMaxOffsetMs(30000)
                    .setMaxPlaybackSpeed(1.02f)
                    .build());
        }
        player.setMediaItem(item.build());
        player.setPlayWhenReady(true);
        player.prepare();
        if (!live && resumePositionMs > 0) player.seekTo(resumePositionMs);
    }



    /** Info do canal no canto esquerdo inferior: logo, numero, nome,
     *  programa atual (EPG) e, no canto direito, qualidade/fonte/AO VIVO. */
    private void buildInfoBox(FrameLayout root) {
        infoBox = new LinearLayout(this);
        infoBox.setOrientation(LinearLayout.HORIZONTAL);
        infoBox.setGravity(Gravity.CENTER_VERTICAL);
        android.graphics.drawable.GradientDrawable bg =
                new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xB3101014);
        bg.setCornerRadius(dp(12));
        infoBox.setBackground(bg);
        infoBox.setPadding(dp(14), dp(10), dp(18), dp(10));

        FrameLayout logoBox = new FrameLayout(this);
        logoBox.setBackgroundColor(0xCC23232E);
        infoLetterView = new TextView(this);
        infoLetterView.setTextColor(Color.WHITE);
        infoLetterView.setTextSize(22);
        infoLetterView.setTypeface(null, android.graphics.Typeface.BOLD);
        infoLetterView.setGravity(Gravity.CENTER);
        logoBox.addView(infoLetterView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        infoLogoView = new ImageView(this);
        infoLogoView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        logoBox.addView(infoLogoView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(76), dp(54));
        logoLp.setMargins(0, 0, dp(14), 0);
        infoBox.addView(logoBox, logoLp);

        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        LinearLayout nameRow = new LinearLayout(this);
        nameRow.setOrientation(LinearLayout.HORIZONTAL);
        nameRow.setGravity(Gravity.CENTER_VERTICAL);
        infoNumberView = new TextView(this);
        infoNumberView.setTextColor(0xFFFF4D5E);
        infoNumberView.setTextSize(21);
        infoNumberView.setTypeface(null, android.graphics.Typeface.BOLD);
        infoNumberView.setPadding(0, 0, dp(12), 0);
        nameRow.addView(infoNumberView);
        infoNameView = new TextView(this);
        infoNameView.setTextColor(Color.WHITE);
        infoNameView.setTextSize(22);
        infoNameView.setTypeface(null, android.graphics.Typeface.BOLD);
        infoNameView.setSingleLine(true);
        infoNameView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        infoNameView.setShadowLayer(6, 0, 2, Color.BLACK);
        nameRow.addView(infoNameView);
        texts.addView(nameRow);

        infoProgramView = new TextView(this);
        infoProgramView.setTextColor(0xFFD8D8E0);
        infoProgramView.setTextSize(14);
        infoProgramView.setSingleLine(true);
        infoProgramView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        texts.addView(infoProgramView);
        infoCategoryView = new TextView(this);
        infoCategoryView.setTextColor(0xFF9A9AA5);
        infoCategoryView.setTextSize(12);
        texts.addView(infoCategoryView);
        infoBox.addView(texts);

        int screenW = getResources().getDisplayMetrics().widthPixels;
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                Math.min((int) (screenW * 0.62f), dp(640)),
                FrameLayout.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.BOTTOM | Gravity.START;
        lp.setMargins(dp(20), 0, 0, dp(20));
        root.addView(infoBox, lp);

        badgeView = new TextView(this);
        badgeView.setTextColor(Color.WHITE);
        badgeView.setTextSize(13);
        badgeView.setTypeface(null, android.graphics.Typeface.BOLD);
        badgeView.setShadowLayer(6, 0, 2, Color.BLACK);
        badgeView.setPadding(dp(12), dp(6), dp(12), dp(6));
        android.graphics.drawable.GradientDrawable badgeBg =
                new android.graphics.drawable.GradientDrawable();
        badgeBg.setColor(0xB3101014);
        badgeBg.setCornerRadius(dp(16));
        badgeView.setBackground(badgeBg);
        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        bp.gravity = Gravity.BOTTOM | Gravity.END;
        bp.setMargins(0, 0, dp(20), dp(20));
        root.addView(badgeView, bp);
        updateBadge();
    }

    private void loadLogo(ImageView logo, TextView letter, int seq) {
        if (logo == null) return;
        final List<String> urls = new ArrayList<>(infoLogoUrls);
        if (urls.isEmpty() && !infoLogoUrl.isEmpty()) urls.add(infoLogoUrl);
        if (urls.isEmpty()) return;
        new Thread(() -> {
            for (String url : urls) {
                if (!(url.startsWith("http://") || url.startsWith("https://")))
                    continue;
                try {
                    java.net.HttpURLConnection conn = (java.net.HttpURLConnection)
                            new java.net.URL(url).openConnection();
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(6000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent", "MaxFlixTV/1.2.3 (Android)");
                    java.io.InputStream in = conn.getInputStream();
                    android.graphics.Bitmap bmp =
                            android.graphics.BitmapFactory.decodeStream(in);
                    in.close();
                    if (bmp != null) {
                        // Logo de canal anterior nao sobrescreve a do novo.
                        runOnUiThread(() -> {
                            if (seq != logoSeq) return;
                            logo.setImageBitmap(bmp);
                            if (letter != null) letter.setVisibility(View.GONE);
                        });
                        return;
                    }
                } catch (Exception ignored) { /* tenta a proxima (capa/fundo) */ }
            }
        }).start();
    }

    /** Titulo de uma linha, sem emoji/simbolo na frente: a fonte do
     *  filme manda varias linhas e isso duplicava o nome na tela. */
    private static String cleanTitle(String raw) {
        if (raw == null) return "MaxFlix TV";
        for (String line : raw.split("\n")) {
            String t = line.trim();
            int i = 0;
            while (i < t.length() && !Character.isLetterOrDigit(t.codePointAt(i)))
                i += Character.charCount(t.codePointAt(i));
            t = t.substring(i).trim();
            if (!t.isEmpty()) return t;
        }
        return "MaxFlix TV";
    }

    private static String firstLetter(String t) {
        if (t != null) for (int i = 0; i < t.length();) {
            int cp = t.codePointAt(i);
            if (Character.isLetterOrDigit(cp))
                return new String(Character.toChars(cp)).toUpperCase();
            i += Character.charCount(cp);
        }
        return "M";
    }

    /** Atualiza titulo/info/logo p/ o canal atual (troca direto). */
    private void updateChannelUi() {
        String letter = firstLetter(title);
        if (titleView != null) titleView.setText(title);
        if (infoLetterView != null) infoLetterView.setText(letter);
        if (loadingLetterView != null) loadingLetterView.setText(letter);
        if (loadingNameView != null) loadingNameView.setText(title);
        if (infoNumberView != null) {
            infoNumberView.setText(infoNumber > 0 ? String.valueOf(infoNumber) : "");
            infoNumberView.setVisibility(infoNumber > 0 ? View.VISIBLE : View.GONE);
        }
        if (infoNameView != null) infoNameView.setText(title);
        if (infoProgramView != null) {
            String prog = infoProgram.isEmpty()
                    ? "Sem programa\u00e7\u00e3o publicada"
                    : "Agora: " + infoProgram
                        + (infoProgramTime.isEmpty() ? "" : "  \u00b7  " + infoProgramTime);
            if (!infoProgramNext.isEmpty()) prog += "   A seguir: " + infoProgramNext;
            infoProgramView.setText(prog);
        }
        if (infoCategoryView != null) {
            infoCategoryView.setText(infoCategory);
            infoCategoryView.setVisibility(
                    infoCategory.isEmpty() ? View.GONE : View.VISIBLE);
        }
        int seq = ++logoSeq;
        if (infoLetterView != null) infoLetterView.setVisibility(View.VISIBLE);
        if (loadingLetterView != null) loadingLetterView.setVisibility(View.VISIBLE);
        if (infoLogoView != null) {
            infoLogoView.setImageBitmap(null);
            loadLogo(infoLogoView, infoLetterView, seq);
        }
        if (loadingLogoView != null) {
            loadingLogoView.setImageBitmap(null);
            loadLogo(loadingLogoView, loadingLetterView, seq);
        }
        updateBadge();
    }

    private void updateBadge() {
        if (badgeView == null) return;
        String quality = videoHeight > 0 ? videoHeight + "p \u00b7 " : "";
        badgeView.setText(quality + "\u25cf AO VIVO");
    }

    private void showInfoTemporarily() {
        if (infoBox == null) return;
        if (channelPanel != null
                && channelPanel.getVisibility() == View.VISIBLE) return;
        infoBox.setVisibility(View.VISIBLE);
        if (badgeView != null) badgeView.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideInfoRunnable);
        handler.postDelayed(hideInfoRunnable, 5000);
    }


    /** Logo no meio com brilho pulsante enquanto a transmissao carrega
     *  (pedido 30/12 19:56), no lugar de spinner generico. */
    private void buildLoadingBox(FrameLayout root) {
        loadingBox = new LinearLayout(this);
        loadingBox.setOrientation(LinearLayout.VERTICAL);
        loadingBox.setGravity(Gravity.CENTER);
        loadingBox.setVisibility(View.GONE);

        FrameLayout stage = new FrameLayout(this);
        View glow = new View(this);
        android.graphics.drawable.GradientDrawable glowBg =
                new android.graphics.drawable.GradientDrawable(
                        android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,
                        new int[] { 0x73E50914, 0x00E50914 });
        glowBg.setGradientType(
                android.graphics.drawable.GradientDrawable.RADIAL_GRADIENT);
        glowBg.setGradientRadius(dp(115));
        glowBg.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        glow.setBackground(glowBg);
        FrameLayout.LayoutParams glowLp = new FrameLayout.LayoutParams(dp(230), dp(230));
        glowLp.gravity = Gravity.CENTER;
        stage.addView(glow, glowLp);

        FrameLayout logoBox = new FrameLayout(this);
        // Sem caixa escura: a logo do filme (transparente) brilha
        // direto sobre o halo, igual a referencia dele.
        logoBox.setPadding(dp(16), dp(12), dp(16), dp(12));
        loadingLetterView = new TextView(this);
        loadingLetterView.setTextColor(Color.WHITE);
        loadingLetterView.setTextSize(40);
        loadingLetterView.setTypeface(null, android.graphics.Typeface.BOLD);
        loadingLetterView.setGravity(Gravity.CENTER);
        logoBox.addView(loadingLetterView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        loadingLogoView = new ImageView(this);
        loadingLogoView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        logoBox.addView(loadingLogoView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        FrameLayout.LayoutParams logoLp = new FrameLayout.LayoutParams(dp(300), dp(140));
        logoLp.gravity = Gravity.CENTER;
        stage.addView(logoBox, logoLp);
        loadingBox.addView(stage, new LinearLayout.LayoutParams(dp(230), dp(230)));

        loadingNameView = new TextView(this);
        loadingNameView.setTextColor(Color.WHITE);
        loadingNameView.setTextSize(20);
        loadingNameView.setTypeface(null, android.graphics.Typeface.BOLD);
        loadingNameView.setGravity(Gravity.CENTER);
        loadingNameView.setSingleLine(true);
        loadingNameView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        loadingNameView.setShadowLayer(6, 0, 2, Color.BLACK);
        loadingBox.addView(loadingNameView);
        TextView loading = new TextView(this);
        loading.setText("Carregando\u2026");
        loading.setTextColor(0xFFD8D8E0);
        loading.setTextSize(14);
        loading.setGravity(Gravity.CENTER);
        loading.setPadding(0, dp(4), 0, 0);
        loadingBox.addView(loading);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.CENTER;
        root.addView(loadingBox, lp);

        // Brilho pulsando: logo e halo respiram juntos.
        android.animation.ObjectAnimator a1 = android.animation.ObjectAnimator
                .ofFloat(logoBox, "alpha", 0.6f, 1f);
        android.animation.ObjectAnimator a2 = android.animation.ObjectAnimator
                .ofFloat(logoBox, "scaleX", 0.96f, 1.04f);
        android.animation.ObjectAnimator a3 = android.animation.ObjectAnimator
                .ofFloat(logoBox, "scaleY", 0.96f, 1.04f);
        android.animation.ObjectAnimator a4 = android.animation.ObjectAnimator
                .ofFloat(glow, "alpha", 0.35f, 1f);
        android.animation.ObjectAnimator a5 = android.animation.ObjectAnimator
                .ofFloat(glow, "scaleX", 0.9f, 1.12f);
        android.animation.ObjectAnimator a6 = android.animation.ObjectAnimator
                .ofFloat(glow, "scaleY", 0.9f, 1.12f);
        for (android.animation.ObjectAnimator a
                : new android.animation.ObjectAnimator[] { a1, a2, a3, a4, a5, a6 }) {
            a.setDuration(700);
            a.setRepeatCount(android.animation.ValueAnimator.INFINITE);
            a.setRepeatMode(android.animation.ValueAnimator.REVERSE);
            a.setInterpolator(new android.view.animation.AccelerateDecelerateInterpolator());
        }
        loadingAnim = new android.animation.AnimatorSet();
        loadingAnim.playTogether(a1, a2, a3, a4, a5, a6);
    }

    private void setLoadingVisible(boolean visible) {
        if (loadingBox == null) return;
        loadingBox.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (loadingAnim != null) {
            if (visible) { if (!loadingAnim.isStarted()) loadingAnim.start(); }
            else loadingAnim.cancel();
        }
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    /** Aba esquerda de canais dentro do player aberto: tocar num canal
     *  troca direto no mesmo player, sem voltar pra guia inicial. */
    private void buildChannelPanel(FrameLayout root) {
        channelToggle = new Button(this);
        channelToggle.setText("\u2630 Canais");
        channelToggle.setTextColor(Color.WHITE);
        channelToggle.setTextSize(14);
        channelToggle.setBackgroundColor(0xB31A1A22);
        channelToggle.setPadding(dp(14), dp(8), dp(14), dp(8));
        channelToggle.setOnClickListener(v ->
                setPanelVisible(channelPanel.getVisibility() != View.VISIBLE));
        FrameLayout.LayoutParams tog = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT);
        tog.gravity = Gravity.TOP | Gravity.START;
        tog.setMargins(dp(16), dp(14), 0, 0);
        root.addView(channelToggle, tog);

        channelPanel = new LinearLayout(this);
        channelPanel.setOrientation(LinearLayout.VERTICAL);
        channelPanel.setBackgroundColor(0xF0121218);
        channelPanel.setPadding(dp(16), dp(14), dp(12), dp(12));
        channelPanel.setVisibility(View.GONE);

        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView headTitle = new TextView(this);
        headTitle.setText("Canais");
        headTitle.setTextColor(Color.WHITE);
        headTitle.setTextSize(20);
        headTitle.setTypeface(null, android.graphics.Typeface.BOLD);
        head.addView(headTitle, new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        Button close = new Button(this);
        close.setText("\u2039");
        close.setTextSize(30);
        close.setTextColor(Color.WHITE);
        close.setBackgroundColor(Color.TRANSPARENT);
        close.setOnClickListener(v -> setPanelVisible(false));
        head.addView(close);
        channelPanel.addView(head);

        channelSearch = new EditText(this);
        channelSearch.setHint("Buscar canal...");
        channelSearch.setSingleLine(true);
        channelSearch.setTextColor(Color.WHITE);
        channelSearch.setHintTextColor(0xFF9A9AA5);
        channelSearch.setTextSize(15);
        channelSearch.setBackgroundColor(0xFF1E1E28);
        channelSearch.setPadding(dp(12), dp(10), dp(12), dp(10));
        channelSearch.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence a, int b, int c, int d) { }
            @Override public void onTextChanged(CharSequence a, int b, int c, int d) {
                buildChannelRows(a == null ? "" : a.toString());
                schedulePanelHide();
            }
            @Override public void afterTextChanged(Editable a) { }
        });
        LinearLayout.LayoutParams searchLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        searchLp.setMargins(0, dp(10), 0, dp(10));
        channelPanel.addView(channelSearch, searchLp);

        channelScroll = new ScrollView(this);
        channelList = new LinearLayout(this);
        channelList.setOrientation(LinearLayout.VERTICAL);
        channelScroll.addView(channelList);
        channelPanel.addView(channelScroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));

        TextView hint = new TextView(this);
        hint.setText("Toque num canal para trocar \u00b7 CH+/CH- troca");
        hint.setTextColor(0xFF9A9AA5);
        hint.setTextSize(12);
        hint.setPadding(0, dp(8), 0, 0);
        channelPanel.addView(hint);

        int screenW = getResources().getDisplayMetrics().widthPixels;
        int width = Math.max(dp(260), Math.min(dp(360), (int) (screenW * 0.42f)));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                width, FrameLayout.LayoutParams.MATCH_PARENT);
        lp.gravity = Gravity.START;
        root.addView(channelPanel, lp);
        buildChannelRows("");
    }

    private void buildChannelRows(String query) {
        if (channelList == null) return;
        channelList.removeAllViews();
        currentRow = null;
        String q = query == null ? "" : query.trim().toLowerCase();
        for (Chan ch : channels) {
            if (!q.isEmpty()
                    && !ch.name.toLowerCase().contains(q)
                    && !String.valueOf(ch.number).equals(q)) continue;
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(10), dp(9), dp(10), dp(9));
            row.setFocusable(true);
            row.setClickable(true);
            row.setBackgroundColor(ch.current ? 0xFF3A0D12 : Color.TRANSPARENT);
            TextView num = new TextView(this);
            num.setText(ch.number > 0 ? String.valueOf(ch.number) : "");
            num.setTextColor(0xFFFF4D5E);
            num.setTextSize(14);
            num.setTypeface(null, android.graphics.Typeface.BOLD);
            row.addView(num, new LinearLayout.LayoutParams(
                    dp(46), LinearLayout.LayoutParams.WRAP_CONTENT));
            LinearLayout texts = new LinearLayout(this);
            texts.setOrientation(LinearLayout.VERTICAL);
            TextView name = new TextView(this);
            name.setText(ch.name);
            name.setTextColor(Color.WHITE);
            name.setTextSize(16);
            name.setSingleLine(true);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            texts.addView(name);
            if (!ch.category.isEmpty()) {
                TextView cat = new TextView(this);
                cat.setText(ch.category);
                cat.setTextColor(0xFF9A9AA5);
                cat.setTextSize(12);
                cat.setSingleLine(true);
                texts.addView(cat);
            }
            row.addView(texts, new LinearLayout.LayoutParams(
                    0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            final Chan picked = ch;
            row.setOnClickListener(v -> pickChannel(picked));
            row.setOnFocusChangeListener((v, focused) -> {
                if (!picked.current)
                    v.setBackgroundColor(focused ? 0xFF262633 : Color.TRANSPARENT);
                if (focused) schedulePanelHide();
            });
            if (ch.current) currentRow = row;
            channelList.addView(row);
        }
        if (channelList.getChildCount() == 0) {
            TextView empty = new TextView(this);
            empty.setText("Nenhum canal encontrado");
            empty.setTextColor(0xFF9A9AA5);
            empty.setPadding(dp(10), dp(14), dp(10), dp(14));
            channelList.addView(empty);
        }
    }

    private void setPanelVisible(boolean visible) {
        if (channelPanel == null) return;
        channelPanel.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (visible) {
            handler.removeCallbacks(hideInfoRunnable);
            if (infoBox != null) infoBox.setVisibility(View.GONE);
            if (badgeView != null) badgeView.setVisibility(View.GONE);
        } else {
            showInfoTemporarily();
        }
        if (channelToggle != null)
            channelToggle.setVisibility(visible ? View.GONE : View.VISIBLE);
        handler.removeCallbacks(hidePanelRunnable);
        if (visible) {
            schedulePanelHide();
            // Ja abre rolada no canal que esta tocando.
            if (currentRow != null && channelScroll != null) {
                final View row = currentRow;
                channelScroll.post(() -> channelScroll.scrollTo(
                        0, Math.max(0, row.getTop() - dp(80))));
            }
        } else if (playerView != null) {
            playerView.requestFocus();
        }
    }

    private void schedulePanelHide() {
        handler.removeCallbacks(hidePanelRunnable);
        handler.postDelayed(hidePanelRunnable, 9000);
    }

    /** Troca DIRETO (20:04): nao fecha o player nem volta pra guia.
     *  O canal atual segue tocando; o site busca a fonte do novo atras
     *  do player e devolve por applyChannelPayload. */
    private void pickChannel(Chan ch) {
        if (ch == null) return;
        if (ch.current && pendingChannelId == null) {
            setPanelVisible(false); return;
        }
        if (pendingChannelId == null) {
            prevTitle = title;
            prevCurrentId = null;
            for (Chan c : channels) if (c.current) prevCurrentId = c.id;
        }
        pendingChannelId = ch.id;
        for (Chan c : channels) c.current = c.id.equals(ch.id);
        title = ch.name;
        infoNumber = ch.number;
        infoCategory = ch.category;
        infoProgram = ""; infoProgramTime = ""; infoProgramNext = "";
        buildChannelRows(channelSearch == null ? ""
                : channelSearch.getText().toString());
        setPanelVisible(false);
        updateChannelUi();
        showInfoTemporarily();
        statusView.setText("Trocando para " + ch.name + "\u2026");
        statusView.setVisibility(View.VISIBLE);
        handler.removeCallbacks(channelTimeoutRunnable);
        handler.postDelayed(channelTimeoutRunnable, 20000);
        MainActivity.requestChannel(ch.id);
    }

    /** Fonte do canal novo chegou: troca por dentro do mesmo player. */
    void applyChannelPayload(String payloadJson) {
        String id = "";
        try { id = new JSONObject(payloadJson == null ? "{}" : payloadJson)
                .optString("current_id", ""); } catch (Exception ignored) { }
        if (pendingChannelId == null || !pendingChannelId.equals(id)) return;
        handler.removeCallbacks(channelTimeoutRunnable);
        pendingChannelId = null;
        prevTitle = null; prevCurrentId = null;
        parsePayload(payloadJson);
        live = true;
        videoHeight = 0;
        resumePositionMs = 0;
        startedAtMs = System.currentTimeMillis();
        errorBox.setVisibility(View.GONE);
        buildChannelRows(channelSearch == null ? ""
                : channelSearch.getText().toString());
        updateChannelUi();
        showInfoTemporarily();
        if (routes.isEmpty()) { showError(); return; }
        startRoute(0);
    }

    /** Nao liberou o canal novo: fica no atual, que nunca parou. */
    void onChannelError(String errorJson) {
        if (pendingChannelId == null) return;
        handler.removeCallbacks(channelTimeoutRunnable);
        pendingChannelId = null;
        for (Chan c : channels) c.current = c.id.equals(prevCurrentId);
        if (prevTitle != null) title = prevTitle;
        prevTitle = null; prevCurrentId = null;
        buildChannelRows(channelSearch == null ? ""
                : channelSearch.getText().toString());
        updateChannelUi();
        statusView.setText("N\u00e3o consegui trocar de canal agora. "
                + "Tente outro na lista.");
        statusView.setVisibility(View.VISIBLE);
        handler.postDelayed(() -> statusView.setVisibility(View.GONE), 4000);
    }

    private void stepChannel(int dir) {
        if (channels.isEmpty()) return;
        int idx = 0;
        for (int i = 0; i < channels.size(); i++)
            if (channels.get(i).current) { idx = i; break; }
        int next = (idx + dir + channels.size()) % channels.size();
        pickChannel(channels.get(next));
    }

    private void tick() {
        if (player == null) return;
        long now = System.currentTimeMillis();
        if (maxSeconds > 0 && now - startedAtMs > maxSeconds * 1000) {
            finishWithResult();
            return;
        }
        long pos = player.getCurrentPosition();
        if (player.isPlaying() && pos != lastPosition) {
            lastPosition = pos;
            lastAdvanceAt = now;
        }
        long attemptTimeout = routes.size() > 1 ? 25000 : 35000;
        if (!playedThisRoute && now - attemptStartedAt > attemptTimeout) {
            onRouteFailed();
        } else if (playedThisRoute
                && player.getPlaybackState() == Player.STATE_BUFFERING
                && now - lastAdvanceAt > 18000) {
            onRouteFailed();
        }
    }

    private void onRouteFailed() {
        // Caiu no meio depois de tocar: uma segunda chance na mesma rota
        // (rede oscilou) antes de trocar de fonte.
        if (playedThisRoute && !retriedThisRoute && player != null) {
            retriedThisRoute = true;
            if (!live) resumePositionMs = player.getCurrentPosition();
            int same = routeIndex;
            startRoute(same);
            retriedThisRoute = true;
            return;
        }
        if (routeIndex + 1 < routes.size()) startRoute(routeIndex + 1);
        else showError();
    }

    private void showError() {
        setLoadingVisible(false);
        releasePlayer();
        statusView.setVisibility(View.GONE);
        errorBox.setVisibility(View.VISIBLE);
        errorBox.requestFocus();
    }

    private void releasePlayer() {
        if (player != null) {
            playerView.setPlayer(null);
            player.release();
            player = null;
        }
    }

    private void finishWithResult() {
        Intent data = new Intent();
        if (player != null) {
            data.putExtra("position_ms", player.getCurrentPosition());
            long dur = player.getDuration();
            data.putExtra("duration_ms", dur == C.TIME_UNSET ? 0 : dur);
        }
        data.putExtra("title", title);
        setResult(RESULT_OK, data);
        finish();
    }

    private void hideSystemUi() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN && !channels.isEmpty()) {
            int kc = event.getKeyCode();
            if (kc == KeyEvent.KEYCODE_CHANNEL_UP
                    || kc == KeyEvent.KEYCODE_MEDIA_NEXT) {
                stepChannel(1); return true;
            }
            if (kc == KeyEvent.KEYCODE_CHANNEL_DOWN
                    || kc == KeyEvent.KEYCODE_MEDIA_PREVIOUS) {
                stepChannel(-1); return true;
            }
            if (live && kc == KeyEvent.KEYCODE_DPAD_LEFT
                    && (channelPanel == null
                        || channelPanel.getVisibility() != View.VISIBLE)) {
                setPanelVisible(true);
                if (currentRow != null) currentRow.requestFocus();
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            // Voltar com a aba aberta so fecha a aba; de novo sai.
            if (channelPanel != null
                    && channelPanel.getVisibility() == View.VISIBLE) {
                setPanelVisible(false); return true;
            }
            finishWithResult(); return true;
        }
        if (player != null && !live) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT
                    || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
                player.seekTo(Math.max(0, player.getCurrentPosition() - 10000));
                playerView.showController();
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT
                    || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                long dur = player.getDuration();
                long target = player.getCurrentPosition() + 10000;
                player.seekTo(dur == C.TIME_UNSET ? target : Math.min(dur, target));
                playerView.showController();
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= 26 && player != null && player.isPlaying()
                && !isInPictureInPictureMode()) {
            try {
                setPictureInPictureParams(new PictureInPictureParams.Builder()
                        .setAspectRatio(new Rational(16, 9)).build());
                enterPictureInPictureMode();
            } catch (Exception ignored) { }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (player != null && !isInPictureInPictureMode()) player.pause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        if (player != null && playedThisRoute) player.play();
    }

    @Override
    protected void onDestroy() {
        if (MainActivity.currentPlayer == this) MainActivity.currentPlayer = null;
        handler.removeCallbacksAndMessages(null);
        releasePlayer();
        super.onDestroy();
    }
}
