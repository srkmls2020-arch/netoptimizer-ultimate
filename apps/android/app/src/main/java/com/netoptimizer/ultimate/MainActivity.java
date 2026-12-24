package com.netoptimizer.ultimate;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NetOptimizerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
