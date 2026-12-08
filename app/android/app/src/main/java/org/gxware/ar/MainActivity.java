package org.gxware.ar;

import android.os.Bundle;
import android.os.SystemClock;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** Set by SplashPlugin once the page shows its own copy of the splash. */
    static volatile boolean webReady = false;

    /** However the page fares, the system splash never stays longer than this. */
    private static final long MAX_SPLASH_MS = 3000;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        long start = SystemClock.uptimeMillis();
        webReady = false;
        splash.setKeepOnScreenCondition(() -> !webReady && SystemClock.uptimeMillis() - start < MAX_SPLASH_MS);
        registerPlugin(SplashPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
