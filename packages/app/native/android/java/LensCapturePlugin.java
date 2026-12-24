package app.lenshub.mobile;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.util.Base64;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;

/**
 * chrome.tabs.captureVisibleTab for the app: the WebView as a PNG ({ data: base64, width, height }, device pixels).
 * The web side cuts it down to the tab's frame (packages/app/src/shell.js › capture).
 */
@CapacitorPlugin(name = "LensCapture")
public class LensCapturePlugin extends Plugin {

    @PluginMethod
    public void capture(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                WebView view = getBridge().getWebView();
                int width = view.getWidth();
                int height = view.getHeight();
                if (width <= 0 || height <= 0) {
                    call.reject("The page is not on screen");
                    return;
                }
                Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                view.draw(new Canvas(bitmap));
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
                bitmap.recycle();
                JSObject result = new JSObject();
                result.put("data", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                result.put("width", width);
                result.put("height", height);
                call.resolve(result);
            } catch (Throwable e) {
                call.reject("Capture failed: " + e.getMessage());
            }
        });
    }
}
