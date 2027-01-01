package io.pighub.console;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import java.net.URI;

public final class Console extends Activity {
    private WebView page;
    private LinearLayout root;
    private SharedPreferences preferences;
    private String origin;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        preferences = getPreferences(MODE_PRIVATE);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, window) -> {
                Insets edge = window.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        configure();
    }

    private Button button(String label, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(action);
        return button;
    }

    private void configure() {
        root.removeAllViews();
        dispose();
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int gap = Math.round(20 * getResources().getDisplayMetrics().density);
        form.setPadding(gap, gap, gap, gap);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        root.addView(scroll);
        TextView title = new TextView(this);
        title.setText("PigHub  /  连接电脑");
        title.setTextSize(24);
        form.addView(title);
        TextView hint = new TextView(this);
        hint.setText("输入受信任的 Roam HTTPS 地址，首次连接请粘贴电脑生成的一次性登录链接。仅记住站点地址。");
        form.addView(hint);
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI |
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setSaveEnabled(false);
        input.setHint("https://pi.home.arpa");
        input.setText(preferences.getString("origin", ""));
        input.setSelectAllOnFocus(true);
        form.addView(input);
        form.addView(button("连接", v -> {
            String address = input.getText().toString().trim();
            origin = site(address);
            if (origin == null) {
                input.setError("请输入完整的 HTTPS 地址，不能含用户名或密码");
                return;
            }
            input.setText("");
            preferences.edit().putString("origin", origin).apply();
            getSystemService(android.view.inputmethod.InputMethodManager.class)
                .hideSoftInputFromWindow(input.getWindowToken(), 0);
            connect(address);
        }));
        form.addView(button("清除所有站点登录和本地数据", v ->
            new AlertDialog.Builder(this).setMessage("所有实例将退出登录，本地草稿可能丢失。")
                .setNegativeButton("取消", null).setPositiveButton("清除", (dialog, which) -> {
                    preferences.edit().clear().apply();
                    android.webkit.WebStorage.getInstance().deleteAllData();
                    CookieManager.getInstance().removeAllCookies(done -> {
                        CookieManager.getInstance().flush();
                        input.setText("");
                    });
                }).show()));
    }

    static String site(String address) {
        try {
            URI uri = URI.create(address);
            int port = uri.getPort();
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null ||
                uri.getRawUserInfo() != null || port == 0 || port > 65535) return null;
            return "https://" + uri.getHost().toLowerCase(java.util.Locale.ROOT) +
                (port == -1 || port == 443 ? "" : ":" + port);
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private void connect(String address) {
        root.removeAllViews();
        WebView web = new WebView(this);
        page = web;
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        Button instance = button(origin + "   ·   切换实例", v ->
            new AlertDialog.Builder(this).setMessage("离开当前实例？未保存的修改可能丢失。")
                .setNegativeButton("取消", null).setPositiveButton("离开", (d, i) -> configure()).show());
        instance.setSingleLine();
        instance.setAllCaps(false);
        root.addView(instance);
        ProgressBar loading = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        loading.setIndeterminate(true);
        root.addView(loading);
        Button retry = button("无法加载，请检查网络、地址和证书后重连", v -> web.reload());
        retry.setVisibility(View.GONE);
        root.addView(retry);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return request.isForMainFrame() && !origin.equals(site(request.getUrl().toString()));
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (!origin.equals(site(url))) {
                    view.stopLoading();
                    retry.setVisibility(View.VISIBLE);
                    return;
                }
                retry.setVisibility(View.GONE);
                loading.setVisibility(View.VISIBLE);
            }

            @Override public void onPageFinished(WebView view, String url) {
                loading.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) retry.setVisibility(View.VISIBLE);
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 500) retry.setVisibility(View.VISIBLE);
            }
        });
        web.loadUrl(address);
    }

    @Override public void onBackPressed() {
        if (page == null) super.onBackPressed();
        else if (page.canGoBack()) page.goBack();
        else configure();
    }

    private void dispose() {
        if (page == null) return;
        page.stopLoading();
        page.destroy();
        page = null;
    }

    @Override protected void onDestroy() {
        root.removeAllViews();
        dispose();
        super.onDestroy();
    }
}
