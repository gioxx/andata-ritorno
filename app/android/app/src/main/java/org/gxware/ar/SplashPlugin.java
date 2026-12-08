package org.gxware.ar;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page tells the shell it has painted its own copy of the splash: the system one may go. */
@CapacitorPlugin(name = "ArSplash")
public class SplashPlugin extends Plugin {

    @PluginMethod
    public void ready(PluginCall call) {
        MainActivity.webReady = true;
        call.resolve();
    }
}
