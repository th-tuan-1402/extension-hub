package app.lenshub.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.annotation.SuppressLint;
import android.app.Service;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.ImageView;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * The floating bubble: the Lens Hub pig drawn over the other apps (needs "display over other apps"), animated as on
 * the floating button of a web page — a small see-through web view on float-pig.html of the web folder
 * (scripts/build-app.mjs); the launcher icon when a web view cannot be made.
 * A tap opens the lookup popup (FloatActivity) with the text of the clipboard — copy a word, tap the bubble.
 * Drag it anywhere; it stays while this foreground service runs (its notification has "Tắt").
 * Android 9 and older tell a background app about a copy: there the popup opens by itself. Newer versions do not —
 * that is what CopyWatchService is for.
 */
public class FloatService extends Service {

    static final String ACTION_STOP = "app.lenshub.mobile.FLOAT_STOP";
    private static final String PREFS = "lens_float";
    private static final String CHANNEL = "lens_float";
    private static final int NOTE_ID = 4101;
    static volatile boolean running;

    private WindowManager windows;
    private View bubble;
    private WebView pig; // the bubble when it is the animated pig
    private WindowManager.LayoutParams at;
    private ClipboardManager clipboard;
    private ClipboardManager.OnPrimaryClipChangedListener onCopy;

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** The user's choice: the bubble comes back when the app starts. */
    static boolean enabled(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    static void setEnabled(Context c, boolean on) {
        prefs(c).edit().putBoolean("on", on).apply();
    }

    static void start(Context c) {
        ContextCompat.startForegroundService(c, new Intent(c, FloatService.class));
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, FloatService.class));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTE_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTE_ID, notification());
            }
        } catch (Throwable e) {
            stopSelf();
            return;
        }
        if (!Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }
        try {
            addBubble();
        } catch (Throwable e) {
            stopSelf();
            return;
        }
        running = true;
        if (Build.VERSION.SDK_INT < 29) {
            clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            onCopy = () -> FloatActivity.open(this, null, true);
            clipboard.addPrimaryClipChangedListener(onCopy);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            setEnabled(this, false);
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (clipboard != null && onCopy != null) clipboard.removePrimaryClipChangedListener(onCopy);
        if (bubble != null) {
            try {
                windows.removeView(bubble);
            } catch (Throwable ignored) {
                // already gone
            }
            bubble = null;
        }
        if (pig != null) {
            pig.destroy();
            pig = null;
        }
        super.onDestroy();
    }

    private Notification notification() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Bong bóng tra từ", NotificationManager.IMPORTANCE_MIN);
            channel.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        int immutable = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), immutable);
        PendingIntent off = PendingIntent.getService(this, 1, new Intent(this, FloatService.class).setAction(ACTION_STOP), immutable);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_search)
            .setContentTitle("Lens Hub — bong bóng tra từ")
            .setContentText("Copy một từ rồi chạm bong bóng để tra")
            .setContentIntent(open)
            .addAction(0, "Tắt", off)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build();
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private static final String PIG = "public/float-pig.html"; // in the APK's assets: Capacitor's copy of the web folder

    /** The animated pig: a see-through web view; null when the page or a web view is missing. */
    @SuppressLint("SetJavaScriptEnabled")
    private WebView pigView() {
        try {
            getAssets().open(PIG).close();
            WebView web = new WebView(this);
            web.setBackgroundColor(Color.TRANSPARENT);
            web.setVerticalScrollBarEnabled(false);
            web.setHorizontalScrollBarEnabled(false);
            web.setOverScrollMode(View.OVER_SCROLL_NEVER);
            web.getSettings().setJavaScriptEnabled(true); // the page has no script: only excite() below runs one line
            web.loadUrl("file:///android_asset/" + PIG);
            return web;
        } catch (Throwable e) {
            return null;
        }
    }

    /** A finger on the bubble: the pig gets excited (faster copter, tail, sniffing), like under the mouse on a page. */
    private void excite(boolean on) {
        if (pig == null) return;
        try {
            pig.evaluateJavascript("document.querySelector('.hg').classList.toggle('excited'," + on + ")", null);
        } catch (Throwable ignored) {
            // the web view is gone
        }
    }

    private void addBubble() {
        windows = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        pig = pigView();
        final int size = dp(pig != null ? 64 : 52);
        View view;
        if (pig != null) {
            view = pig;
        } else {
            ImageView icon = new ImageView(this);
            icon.setImageResource(R.mipmap.ic_launcher_round);
            icon.setAlpha(0.92f);
            view = icon;
        }
        view.setContentDescription("Lens Hub: tra từ vừa copy");

        DisplayMetrics screen = getResources().getDisplayMetrics();
        SharedPreferences p = prefs(this);
        at = new WindowManager.LayoutParams(
            size,
            size,
            Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        );
        at.gravity = Gravity.TOP | Gravity.START;
        at.x = clamp(p.getInt("x", screen.widthPixels - size - dp(8)), screen.widthPixels - size);
        at.y = clamp(p.getInt("y", screen.heightPixels / 2), screen.heightPixels - size);

        final int slop = ViewConfiguration.get(this).getScaledTouchSlop();
        view.setOnTouchListener(
            new View.OnTouchListener() {
                private float downX;
                private float downY;
                private int startX;
                private int startY;
                private boolean moved;

                @Override
                public boolean onTouch(View v, MotionEvent e) {
                    switch (e.getActionMasked()) {
                        case MotionEvent.ACTION_DOWN:
                            downX = e.getRawX();
                            downY = e.getRawY();
                            startX = at.x;
                            startY = at.y;
                            moved = false;
                            excite(true);
                            return true;
                        case MotionEvent.ACTION_MOVE:
                            float dx = e.getRawX() - downX;
                            float dy = e.getRawY() - downY;
                            if (!moved && Math.abs(dx) < slop && Math.abs(dy) < slop) return true;
                            moved = true;
                            DisplayMetrics m = getResources().getDisplayMetrics();
                            at.x = clamp(startX + Math.round(dx), m.widthPixels - v.getWidth());
                            at.y = clamp(startY + Math.round(dy), m.heightPixels - v.getHeight());
                            try {
                                windows.updateViewLayout(v, at);
                            } catch (Throwable ignored) {
                                // the view left the screen meanwhile
                            }
                            return true;
                        case MotionEvent.ACTION_CANCEL:
                            excite(false);
                            return true;
                        case MotionEvent.ACTION_UP:
                            excite(false);
                            if (moved) prefs(FloatService.this).edit().putInt("x", at.x).putInt("y", at.y).apply();
                            else FloatActivity.open(FloatService.this, null, true);
                            return true;
                        default:
                            return false;
                    }
                }
            }
        );
        windows.addView(view, at);
        bubble = view;
    }

    private static int clamp(int v, int max) {
        return Math.max(0, Math.min(v, Math.max(0, max)));
    }
}
