package app.lenshub.mobile;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Text handed to the app by Android: "Lens Hub" in the menu of a text selection (ACTION_PROCESS_TEXT) and in the
 * share sheet (ACTION_SEND, text/plain — a browser shares the page's address this way).
 * The web side listens for "shared" ({ text }); an intent that arrives before it listens is kept for it.
 * The intent that started the app comes here too: BridgeActivity passes it to onNewIntent when it loads.
 */
@CapacitorPlugin(name = "LensShare")
public class LensSharePlugin extends Plugin {

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handle(intent);
    }

    private void handle(Intent intent) {
        if (intent == null) return;
        // reopened from the recent apps list: the old intent again, not a new share
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String action = intent.getAction();
        CharSequence text = null;
        if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            text = intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
        } else if (Intent.ACTION_SEND.equals(action) && "text/plain".equals(intent.getType())) {
            text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        }
        if (text == null || text.length() == 0) return;
        JSObject data = new JSObject();
        data.put("text", text.toString());
        notifyListeners("shared", data, true);
    }
}
