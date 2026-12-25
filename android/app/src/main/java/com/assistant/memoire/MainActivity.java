package com.assistant.memoire;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AlarmClockPlugin.class);
        registerPlugin(FmBackupDocumentsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
