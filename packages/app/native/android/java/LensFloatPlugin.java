package app.lenshub.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Looking a word up outside the app: the floating bubble (FloatService), the popup (FloatActivity) and the
 * "look up on copy" accessibility service (CopyWatchService). Lives in both activities:
 *   status()     { popup: this web view is the popup, overlay: may draw over apps, enabled, bubble: showing,
 *                  copyWatch: the accessibility service is on, needsCopyWatch: Android 10+ }
 *   start()      the bubble (opens the "display over other apps" setting when the permission is missing)
 *   stop()
 *   copyWatch()  opens the accessibility settings
 *   hide()       the popup goes away          openApp({ text })  the text in the full app
 *   event "lookup" { text }  in the popup: look this up ("" = the clipboard was empty)
 */
@CapacitorPlugin(name = "LensFloat")
public class LensFloatPlugin extends Plugin {

    private boolean popup() {
        return getActivity() instanceof FloatActivity;
    }

    private void resume() {
        Context c = getContext();
        if (popup() || FloatService.running || !FloatService.enabled(c) || !Settings.canDrawOverlays(c)) return;
        try {
            FloatService.start(c);
        } catch (Throwable ignored) {
            // not allowed right now: the next resume tries again
        }
    }

    @Override
    public void load() {
        resume();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        resume();
    }

    void lookup(String text) {
        JSObject data = new JSObject();
        data.put("text", text == null ? "" : text);
        notifyListeners("lookup", data, true);
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject out = new JSObject();
        out.put("popup", popup());
        out.put("overlay", Settings.canDrawOverlays(c));
        out.put("enabled", FloatService.enabled(c));
        out.put("bubble", FloatService.running);
        out.put("copyWatch", CopyWatchService.enabled(c));
        out.put("needsCopyWatch", Build.VERSION.SDK_INT >= 29);
        call.resolve(out);
    }

    @PluginMethod
    public void start(PluginCall call) {
        Context c = getContext();
        FloatService.setEnabled(c, true);
        try {
            if (!Settings.canDrawOverlays(c)) {
                // back in the app with the permission given, handleOnResume starts the bubble
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + c.getPackageName())));
            } else {
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    ActivityCompat.requestPermissions(getActivity(), new String[] { "android.permission.POST_NOTIFICATIONS" }, 4102);
                }
                FloatService.start(c);
            }
        } catch (Throwable e) {
            call.reject("Không bật được bong bóng: " + e.getMessage());
            return;
        }
        status(call);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context c = getContext();
        FloatService.setEnabled(c, false);
        FloatService.stop(c);
        FloatService.running = false;
        status(call);
    }

    @PluginMethod
    public void copyWatch(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            call.resolve();
        } catch (Throwable e) {
            call.reject("Không mở được cài đặt trợ năng: " + e.getMessage());
        }
    }

    @PluginMethod
    public void hide(PluginCall call) {
        if (popup()) getActivity().moveTaskToBack(true);
        call.resolve();
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String text = call.getString("text", "");
        Intent i = new Intent(getContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (text != null && !text.isEmpty()) i.setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        try {
            getContext().startActivity(i);
            if (popup()) getActivity().moveTaskToBack(true);
            call.resolve();
        } catch (Throwable e) {
            call.reject("Không mở được app: " + e.getMessage());
        }
    }
}
