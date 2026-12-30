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
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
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

    private final List<Route> routes = new ArrayList<>();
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
        parsePayload(getIntent().getStringExtra(EXTRA_PAYLOAD));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setControllerShowTimeoutMs(4000);
        playerView.setUseController(true);
        root.addView(playerView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        titleView = new TextView(this);
        titleView.setText(title);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(18);
        titleView.setPadding(48, 36, 48, 12);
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
        root.addView(statusView, sp);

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

        setContentView(root);
        hideSystemUi();
        playerView.requestFocus();

        if (routes.isEmpty()) { showError(); return; }
        startRoute(0);
        handler.postDelayed(watchdog, 1000);
    }

    private void parsePayload(String payload) {
        try {
            JSONObject o = new JSONObject(payload == null ? "{}" : payload);
            title = o.optString("title", o.optString("name", "MaxFlix TV"));
            live = o.optBoolean("live", false);
            maxSeconds = o.optLong("max_seconds", 0);
            resumePositionMs = o.optLong("start_position_ms", 0);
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
        statusView.setText(routes.size() > 1
                ? "Carregando… fonte " + (index + 1) + " de " + routes.size()
                : "Carregando…");
        statusView.setVisibility(View.VISIBLE);
        titleView.setVisibility(View.VISIBLE);

        releasePlayer();

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setUserAgent(route.userAgent.isEmpty()
                        ? "MaxFlixTV/1.1.1 (Android) ExoPlayer" : route.userAgent)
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
            @Override public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) finishWithResult();
            }
            @Override public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) {
                    playedThisRoute = true;
                    lastAdvanceAt = System.currentTimeMillis();
                    statusView.setVisibility(View.GONE);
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
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) { finishWithResult(); return true; }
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
        handler.removeCallbacksAndMessages(null);
        releasePlayer();
        super.onDestroy();
    }
}
