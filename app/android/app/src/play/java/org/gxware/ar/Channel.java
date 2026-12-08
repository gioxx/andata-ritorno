package org.gxware.ar;

import com.getcapacitor.Plugin;
import java.util.Collections;
import java.util.List;

/** Plugins of the Google Play build: none, Play updates the app. */
final class Channel {
    private Channel() {}

    static List<Class<? extends Plugin>> plugins() {
        return Collections.emptyList();
    }
}
