package app.lenshub.mobile;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

/**
 * The lookup popup over another app: a see-through activity in its own task that loads the same web folder as
 * MainActivity. The web side (packages/app/src/shell.js, popup mode) draws a sheet at the bottom of the screen and
 * leaves the rest clear, so the app underneath stays visible.
 * It is given a text, or told to read the clipboard — which Android (10+) allows only to the app that has the
 * focus, so the clipboard is read once this window has it.
 * Closing = the task goes to the back and stays loaded: the next lookup is immediate.
 */
public class FloatActivity extends BridgeActivity {

    static final String EXTRA_TEXT = "lens.text";
    static final String EXTRA_CLIP = "lens.clip";

    private String pendingText;
    private boolean pendingClip;

    static void open(Context c, String text, boolean clip) {
        Intent i = new Intent(c, FloatActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_ANIMATION)
            .putExtra(EXTRA_CLIP, clip);
        if (text != null) i.putExtra(EXTRA_TEXT, text);
        try {
            c.startActivity(i);
        } catch (Throwable ignored) {
            // the system refused a start from the background: nothing to show
        }
    }

    /** BridgeActivity sets the app's opaque theme; this window must stay see-through. */
    @Override
    public void setTheme(int resId) {
        super.setTheme(R.style.LensFloat);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LensFloatPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
        take(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        take(intent);
        if (hasWindowFocus()) flush();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) flush();
    }

    private void take(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        pendingText = intent.getStringExtra(EXTRA_TEXT);
        pendingClip = pendingText == null && intent.getBooleanExtra(EXTRA_CLIP, false);
    }

    private void flush() {
        if (pendingText != null) {
            String text = pendingText;
            pendingText = null;
            emit(text);
        } else if (pendingClip) {
            pendingClip = false;
            // a moment after the focus arrives: the clipboard service has to see it too
            getWindow().getDecorView().postDelayed(() -> emit(clipboardText()), 120);
        }
    }

    private String clipboardText() {
        try {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = clipboard.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence text = clip.getItemAt(0).coerceToText(this);
            return text == null ? "" : text.toString();
        } catch (Throwable e) {
            return "";
        }
    }

    private void emit(String text) {
        if (getBridge() == null) return;
        PluginHandle handle = getBridge().getPlugin("LensFloat");
        if (handle != null && handle.getInstance() instanceof LensFloatPlugin) ((LensFloatPlugin) handle.getInstance()).lookup(text);
    }
}
