package com.quarc.appointment;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Our own plugin (background notification check); must be registered before super.onCreate.
        registerPlugin(QuarcNotifyPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
