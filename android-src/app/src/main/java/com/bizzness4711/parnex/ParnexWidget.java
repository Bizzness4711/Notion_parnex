package com.bizzness4711.parnex;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import java.util.concurrent.Executors;

/**
 * Ana ekran widget'ı: tuş takımıyla tutar girilir, Masraf/Gelir ile kaydedilir.
 *
 * Uygulama hiç açılmaz; yazım bildirim eylemiyle aynı yolu kullanır
 * (QuickAddWriter: token yenileme + Firestore REST commit). RemoteViews metin
 * girişi desteklemediği için giriş tuş takımıyla yapılır. Durum
 * SharedPreferences'ta tutulur, süreç kapansa da korunur.
 */
public class ParnexWidget extends AppWidgetProvider {

    static final String ACTION_KEY = "com.bizzness4711.parnex.widget.KEY";
    static final String ACTION_ADD = "com.bizzness4711.parnex.widget.ADD";
    static final String EXTRA_KEY = "key";
    static final String EXTRA_INCOME = "income";

    // Paralel diziler: sıra aynı kalmalı. PendingIntent aynı istek kodunda
    // extra'ları görmez (Intent.filterEquals), bu yüzden her tuşa benzersiz kod.
    private static final String[] KEYS = {
        "7", "8", "9", "B",
        "4", "5", "6", "C",
        "1", "2", "3", "00",
        "0", ",", "."
    };
    private static final int[] KEY_VIEWS = {
        R.id.key_7, R.id.key_8, R.id.key_9, R.id.key_back,
        R.id.key_4, R.id.key_5, R.id.key_6, R.id.key_clear,
        R.id.key_1, R.id.key_2, R.id.key_3, R.id.key_double_zero,
        R.id.key_0, R.id.key_comma, R.id.key_dot
    };
    private static final int KEY_REQUEST_BASE = 8100;
    private static final int EXPENSE_REQUEST = 8201;
    private static final int INCOME_REQUEST = 8202;
    private static final int MAX_INTEGER_DIGITS = 12;
    private static final int MAX_DECIMAL_DIGITS = 2;

    private static final int META_NORMAL = 0xFF9A99A8;
    private static final int META_OK = 0xFF4CAF50;
    private static final int META_ERROR = 0xFFEF5350;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        // APPWIDGET_UPDATE → onUpdate → renderAll; diğer eylemler süperde yok sayılır.
        super.onReceive(context, intent);
        String action = intent.getAction();
        Context appContext = context.getApplicationContext();
        if (ACTION_KEY.equals(action)) {
            String key = intent.getStringExtra(EXTRA_KEY);
            if (key != null) handleKey(appContext, key);
        } else if (ACTION_ADD.equals(action)) {
            handleAdd(appContext, intent.getBooleanExtra(EXTRA_INCOME, false));
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        renderAll(context);
    }

    /** Tüm widget örneklerini depodaki durumla yeniden çizer. */
    static void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ParnexWidget.class));
        if (ids == null || ids.length == 0) return;
        RemoteViews views = buildViews(context);
        for (int id : ids) {
            manager.updateAppWidget(id, views);
        }
    }

    private static void handleKey(Context context, String key) {
        QuickAddStore.WidgetState state = QuickAddStore.loadWidget(context);
        QuickAddStore.saveWidgetEntry(context, applyKey(state.entry, key));
        // Yazım sürerken "Yazılıyor…" satırı korunur; sonuç geldiğinde zaten değişir.
        if (!QuickAddStore.isWidgetBusy(context)) {
            QuickAddStore.saveWidgetStatus(context, "", "");
        }
        renderAll(context);
    }

    private void handleAdd(final Context context, boolean income) {
        if (QuickAddStore.isWidgetBusy(context)) return; // çift basma: aynı tutar iki kez yazılmasın
        final String entry = QuickAddStore.loadWidget(context).entry;
        QuickAddStore.markWidgetBusy(context);
        QuickAddStore.saveWidgetStatus(context, "busy", "Yazılıyor…");
        renderAll(context);

        // Ağ isteği BroadcastReceiver yaşam döngüsünü aşar; goAsync() süreci ayakta tutar.
        final PendingResult pending = goAsync();
        Executors.newSingleThreadExecutor().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    QuickAddWriter.Result result = QuickAddWriter.write(context, income, entry);
                    if (result.ok) {
                        QuickAddStore.saveWidgetEntry(context, "");
                        QuickAddStore.saveWidgetStatus(context, "ok", "✓ " + result.title);
                    } else {
                        // Tutar korunur: kullanıcı düzeltip tekrar deneyebilsin.
                        QuickAddStore.saveWidgetStatus(context, "error", "✗ " + result.body);
                    }
                    QuickAddNotifier.showResult(context, result.ok, result.title, result.body);
                } catch (Exception e) {
                    QuickAddStore.saveWidgetStatus(context, "error", "✗ " + describe(e));
                    QuickAddNotifier.showResult(context, false, "Başarısız", describe(e));
                } finally {
                    QuickAddStore.clearWidgetBusy(context);
                    renderAll(context);
                    pending.finish();
                }
            }
        });
    }

    private static RemoteViews buildViews(Context context) {
        QuickAddStore.WidgetState state = QuickAddStore.loadWidget(context);
        QuickAddStore.Session session = QuickAddStore.load(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.parnex_widget);
        views.setTextViewText(R.id.widget_meta, metaText(session, state));
        views.setTextColor(R.id.widget_meta, metaColor(state));
        views.setTextViewText(R.id.widget_amount, amountText(state.entry, session));

        for (int i = 0; i < KEYS.length; i++) {
            views.setOnClickPendingIntent(KEY_VIEWS[i],
                    keyIntent(context, KEYS[i], KEY_REQUEST_BASE + i));
        }
        views.setOnClickPendingIntent(R.id.action_expense,
                addIntent(context, false, EXPENSE_REQUEST));
        views.setOnClickPendingIntent(R.id.action_income,
                addIntent(context, true, INCOME_REQUEST));
        return views;
    }

    private static PendingIntent keyIntent(Context context, String key, int requestCode) {
        Intent intent = new Intent(context, ParnexWidget.class)
                .setAction(ACTION_KEY)
                .putExtra(EXTRA_KEY, key);
        return PendingIntent.getBroadcast(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent addIntent(Context context, boolean income, int requestCode) {
        Intent intent = new Intent(context, ParnexWidget.class)
                .setAction(ACTION_ADD)
                .putExtra(EXTRA_INCOME, income);
        return PendingIntent.getBroadcast(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // --- durum metni ---

    private static String metaText(QuickAddStore.Session session, QuickAddStore.WidgetState state) {
        if (!state.statusKind.isEmpty()) return state.statusText;
        if (session == null || session.defaultAccountName.isEmpty()) {
            return "Hesap yok – Parnex'i açın";
        }
        return session.defaultAccountName;
    }

    private static int metaColor(QuickAddStore.WidgetState state) {
        if ("ok".equals(state.statusKind)) return META_OK;
        if ("error".equals(state.statusKind)) return META_ERROR;
        return META_NORMAL;
    }

    private static String amountText(String entry, QuickAddStore.Session session) {
        String value = entry == null || entry.trim().isEmpty() ? "0" : entry;
        if ("0".equals(value)) return value;
        String symbol = currencySymbol(session == null ? "" : session.currency);
        return symbol.isEmpty() ? value : value + " " + symbol;
    }

    private static String currencySymbol(String currency) {
        if ("TRY".equals(currency)) return "₺";
        if ("USD".equals(currency)) return "$";
        if ("EUR".equals(currency)) return "€";
        return "";
    }

    // --- tuş takımı girişi (js/utils.js parseAmount ile aynı Türkçe biçim) ---

    private static String applyKey(String current, String key) {
        String entry = current == null || current.trim().isEmpty() ? "0" : current;
        if ("C".equals(key)) return "0";
        if ("B".equals(key)) return backspace(entry);
        if (",".equals(key) || ".".equals(key)) return addSeparator(entry);
        if ("00".equals(key)) return pressDigit(pressDigit(entry, "0"), "0");
        if (key.length() == 1 && key.charAt(0) >= '0' && key.charAt(0) <= '9') {
            return pressDigit(entry, key);
        }
        return entry;
    }

    private static String pressDigit(String entry, String digit) {
        int comma = entry.indexOf(',');
        String integerPart = comma >= 0 ? entry.substring(0, comma) : entry;
        String decimalPart = comma >= 0 ? entry.substring(comma + 1) : "";
        if (comma < 0) {
            String digits = integerPart.replace(".", "");
            if (digits.length() >= MAX_INTEGER_DIGITS) return entry;
            return groupDigits(normalizeDigits(digits + digit));
        }
        if (decimalPart.length() >= MAX_DECIMAL_DIGITS) return entry;
        return integerPart + "," + decimalPart + digit;
    }

    private static String addSeparator(String entry) {
        if (entry.indexOf(',') >= 0) return entry;
        return entry.replace(".", "").isEmpty() ? "0," : entry + ",";
    }

    private static String backspace(String entry) {
        int comma = entry.indexOf(',');
        if (comma >= 0) {
            if (entry.length() > comma + 1) return entry.substring(0, entry.length() - 1);
            return entry.substring(0, comma); // yalnız virgül: tamsayıya dön
        }
        String digits = entry.replace(".", "");
        if (digits.length() <= 1) return "0";
        return groupDigits(digits.substring(0, digits.length() - 1));
    }

    /** Başındaki sıfırları atar ("05" → "5"), en az tek hane bırakır. */
    private static String normalizeDigits(String digits) {
        String stripped = digits.replaceFirst("^0+(?=\\d)", "");
        return stripped.isEmpty() ? "0" : stripped;
    }

    /** "1234567" → "1.234.567" (web tarafındaki binlik ayracı). */
    private static String groupDigits(String digits) {
        StringBuilder out = new StringBuilder();
        int length = digits.length();
        for (int i = 0; i < length; i++) {
            if (i > 0 && (length - i) % 3 == 0) out.append('.');
            out.append(digits.charAt(i));
        }
        return out.toString();
    }

    private static String describe(Throwable error) {
        String message = error.getMessage();
        return (message == null || message.trim().isEmpty()) ? error.getClass().getSimpleName() : message;
    }
}
