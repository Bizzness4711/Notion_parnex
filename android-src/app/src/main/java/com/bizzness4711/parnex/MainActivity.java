package com.bizzness4711.parnex;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Bridge onCreate içinde yüklenir; eklenti ondan önce kaydedilmeli.
        registerPlugin(QuickAddPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
