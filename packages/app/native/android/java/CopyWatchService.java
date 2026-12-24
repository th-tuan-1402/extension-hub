package app.lenshub.mobile;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * "Look up on copy" for Android 10+, where a background app is no longer told that the clipboard changed.
 * The user turns this accessibility service on in the system settings. It asks for one kind of event only — a tap
 * on a view — and never reads the screen (canRetrieveWindowContent is off): a tap on a button named "Copy" opens
 * the lookup popup, which reads the clipboard itself once it has the focus.
 */
public class CopyWatchService extends AccessibilityService {

    private static final Set<String> COPY = new HashSet<>(
        Arrays.asList("copy", "copy text", "sao chép", "sao chép văn bản", "コピー", "复制", "複製", "拷贝", "복사", "copier", "kopieren", "copiar", "copia", "копировать")
    );

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long last;

    static boolean enabled(Context c) {
        String on = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (on == null) return false;
        ComponentName me = new ComponentName(c, CopyWatchService.class);
        for (String s : on.split(":")) {
            ComponentName n = ComponentName.unflattenFromString(s);
            if (me.equals(n)) return true;
        }
        return false;
    }

    private static boolean isCopy(CharSequence label) {
        return label != null && COPY.contains(label.toString().trim().toLowerCase(Locale.ROOT));
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_VIEW_CLICKED) return;
        CharSequence from = event.getPackageName();
        if (from != null && getPackageName().contentEquals(from)) return;
        boolean copy = isCopy(event.getContentDescription());
        if (!copy && event.getText() != null) {
            for (CharSequence t : event.getText()) {
                if (isCopy(t)) {
                    copy = true;
                    break;
                }
            }
        }
        if (!copy) return;
        long now = SystemClock.uptimeMillis();
        if (now - last < 800) return;
        last = now;
        // the app puts the text on the clipboard as it handles the tap: open a moment later
        handler.postDelayed(() -> FloatActivity.open(this, null, true), 250);
    }

    @Override
    public void onInterrupt() {}
}
