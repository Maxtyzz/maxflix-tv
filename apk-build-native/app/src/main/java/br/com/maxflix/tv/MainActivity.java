package br.com.maxflix.tv;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.content.pm.ActivityInfo;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** MaxFlix TV: site oficial em tela cheia + player nativo (ExoPlayer) via ponte JS.
 *  Celular e Android TV (controle/D-pad). O site chama MaxFlixNative.play(json)
 *  com as fontes ja liberadas pelo servidor; sem a ponte (navegador comum),
 *  o site toca no <video> como sempre. */
public class MainActivity extends Activity {
    private static final String HOME = "https://maxtyzz.github.io/maxflix-tv/";
    private WebView web;
    private FrameLayout root;
    // Player aberto por cima: a WebView NAO pausa (o JS do site precisa
    // responder o pedido de troca de canal atras do player) e a entrega
    // da fonte nova volta direto pro PlayerActivity, sem fechar nada.
    private boolean playerOpen;
    static volatile PlayerActivity currentPlayer;
    private static volatile MainActivity instance;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;
        // Celular navega em pe (9:16); Smart TV fica deitada (16:9).
        // O PlayerActivity continua sempre deitado para o video.
        setRequestedOrientation(isTelevision()
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xFF101014);
        web = new WebView(this);
        web.setBackgroundColor(0xFF101014);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setUserAgentString(s.getUserAgentString() + " MaxFlixTV/1.2.2");
        web.addJavascriptInterface(new NativeBridge(), "MaxFlixNative");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.requestFocus();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith("http://") || url.startsWith("https://")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (Exception ignored) { }
                return true;
            }
            @Override
            public void onPageStarted(WebView v, String url, Bitmap favicon) { }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback cb) {
                if (customView != null) { cb.onCustomViewHidden(); return; }
                customView = view; customCallback = cb;
                web.setVisibility(View.GONE);
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                view.requestFocus();
            }
            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                root.removeView(customView);
                customView = null;
                web.setVisibility(View.VISIBLE);
                web.requestFocus();
                if (customCallback != null) customCallback.onCustomViewHidden();
                customCallback = null;
            }
        });

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(HOME);
    }

    private boolean isTelevision() {
        UiModeManager ui = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
        if (ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        PackageManager pm = getPackageManager();
        if (pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return true;
        // TV Box sem leanback declarado: tela grande e sem toque.
        return !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
                && getResources().getConfiguration().smallestScreenWidthDp >= 600;
    }

    /** Ponte site -> player nativo. So aceita payload do proprio site
     *  (a WebView so carrega o dominio oficial e links http/https). */
    public class NativeBridge {
        @JavascriptInterface
        public boolean isNative() { return true; }

        @JavascriptInterface
        public String version() { return "1.2.2"; }

        @JavascriptInterface
        public void play(String payloadJson) {
            runOnUiThread(() -> {
                playerOpen = true;
                Intent intent = new Intent(MainActivity.this, PlayerActivity.class);
                intent.putExtra(PlayerActivity.EXTRA_PAYLOAD, payloadJson);
                startActivityForResult(intent, 41);
            });
        }

        // Fonte do canal novo (troca direto no player aberto).
        @JavascriptInterface
        public void deliverChannel(String payloadJson) {
            runOnUiThread(() -> {
                PlayerActivity player = currentPlayer;
                if (player != null) player.applyChannelPayload(payloadJson);
            });
        }

        @JavascriptInterface
        public void channelError(String errorJson) {
            runOnUiThread(() -> {
                PlayerActivity player = currentPlayer;
                if (player != null) player.onChannelError(errorJson);
            });
        }
    }

    /** Player pediu outro canal: o site (atras do player) busca a fonte
     *  no servidor e devolve por deliverChannel/channelError. */
    static void requestChannel(String channelId) {
        MainActivity main = instance;
        if (main == null) return;
        main.runOnUiThread(() -> main.web.evaluateJavascript(
                "window.MaxFlixNativeChannelRequest&&window.MaxFlixNativeChannelRequest("
                + org.json.JSONObject.quote(channelId) + ")", null));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != 41) return;
        playerOpen = false;
        if (data == null) return;
        long pos = data.getLongExtra("position_ms", 0);
        long dur = data.getLongExtra("duration_ms", 0);
        // Compatibilidade com APK antigo: canal escolhido fechava o
        // player e o site reabria. No 1.2.2 a troca e direto, sem fechar.
        String channelId = data.getStringExtra("channel_id");
        String js = "window.MaxFlixNativeResult&&window.MaxFlixNativeResult("
                + "{position_ms:" + pos + ",duration_ms:" + dur
                + (channelId == null || channelId.isEmpty() ? ""
                    : ",channel_id:" + org.json.JSONObject.quote(channelId))
                + "})";
        web.evaluateJavascript(js, null);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        // Com o player aberto a WebView segue viva atras dele, senao o
        // JS pausa e a troca de canal direto nunca responde.
        if (!playerOpen) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (customView != null) {
                web.getWebChromeClient().onHideCustomView();
                return true;
            }
            if (web.canGoBack()) { web.goBack(); return true; }
        }
        return super.onKeyDown(keyCode, event);
    }
}
