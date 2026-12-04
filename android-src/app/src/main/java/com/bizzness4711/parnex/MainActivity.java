package com.bizzness4711.parnex;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/**
 * Capacitor köprüsü + parnex:// derin bağlantıları.
 *
 * Widget'taki Masraf/Gelir düğmeleri parnex://add-expense veya
 * parnex://add-income açar. Hedef tür burada saklanır; js/quickadd.js
 * QuickAdd.consumePendingQuickAdd ile alıp hızlı ekleme modalını açar.
 */
public class MainActivity extends BridgeActivity {

    private static String pendingQuickAdd = "";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Bridge onCreate içinde yüklenir; eklenti ondan önce kaydedilmeli.
        registerPlugin(QuickAddPlugin.class);
        super.onCreate(savedInstanceState); // BridgeActivity, onNewIntent(getIntent()) çağırır.
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLink(intent);
    }

    /** Bekleyen hızlı ekleme türünü döndürür ve temizler ("expense"/"income"/""). */
    static String consumePendingQuickAdd() {
        String value = pendingQuickAdd;
        pendingQuickAdd = "";
        return value;
    }

    private static void handleDeepLink(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        String url = intent.getData().toString();
        if (!url.startsWith("parnex://")) return;
        String target = url.substring("parnex://".length());
        int cut = target.indexOf('/');
        if (cut >= 0) target = target.substring(0, cut);
        cut = target.indexOf('?');
        if (cut >= 0) target = target.substring(0, cut);
        if ("add-expense".equals(target) || "expense".equals(target)) {
            pendingQuickAdd = "expense";
        } else if ("add-income".equals(target) || "income".equals(target)) {
            pendingQuickAdd = "income";
        } else if ("quick-add".equals(target) || "quickadd".equals(target)) {
            pendingQuickAdd = "expense";
        }
    }
}
