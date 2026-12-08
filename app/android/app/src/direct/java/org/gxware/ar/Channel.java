package org.gxware.ar;

import com.getcapacitor.Plugin;
import java.util.Collections;
import java.util.List;

/** Plugins of the direct (GitHub Releases) build: the one that updates the app. */
final class Channel {
    private Channel() {}

    static List<Class<? extends Plugin>> plugins() {
        return Collections.singletonList(UpdatePlugin.class);
    }
}
