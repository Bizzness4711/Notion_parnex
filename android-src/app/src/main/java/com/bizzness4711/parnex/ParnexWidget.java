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
 * Ana ekran widget'ı: 2x2 varian - "Hızlı İşleme" etiketi + bakiye,
 * yüzde ilerleme + kalan bütçe, Masraf/Gelir ile kaydedilir. Uygulama hiç açılmaz;
 * yazım bildirim eylemiyle aynı yolu kullanır (QuickAddWriter: token yenileme
 * + Firestore REST commit). RemoteViews tuş takımı desteklemediği için giriş
 * tuş takımı yoktur.
 */
public class ParnexWidget extends AppWidgetProvider {

    static final String ACTION_ADD = "com.bizzness4711.parnex.widget.ADD";
    static final String EXTRA_INCOME = "income";

    // Masraf/Gelir eylem request kodları
    static final int EXPENSE_REQUEST = 8201;
    static final int INCOME_REQUEST = 8202;
    private static final int MAX_INTEGER_DIGITS = 12;
    private static final int MAX_DECIMAL_DIGITS = 2;

    private static final int META_NORMAL = 0xFF9A99A8;
    private static final int META_OK = 0xFF4CAF50;
    private static final int META_ERROR = 0xFFEF5350;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        super.onReceive(context, intent);
        String action = intent.getAction();
        Context appContext = context.getApplicationContext();
        if (ACTION_ADD.equals(action)) {
            boolean income = intent.getBooleanExtra(EXTRA_INCOME, false);
            handleAdd(appContext, income);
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

    /** 2x2 widget'ta tuş takımı yok; sadece Masraf/Gelir eylemleri. */
    private void handleAdd(final Context context, boolean income) {
        if (QuickAddStore.isWidgetBusy(context)) return;
        final String entry = QuickAddStore.loadWidget(context).entry;
        QuickAddStore.markWidgetBusy(context);
        QuickAddStore.saveWidgetStatus(context, "busy", "Yazılıyor…");
        renderAll(context);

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
        // 2x2 layout: "Hızlı İşleme" etiketi + bakiye/tutar + yüzde ilerleme + kalan bütçe, tuş takımı yok
        views.setTextViewText(R.id.widget_label, metaText(session, state));
        views.setTextColor(R.id.widget_label, metaColor(state));
        views.setTextViewText(R.id.widget_amount, amountText(state.entry, session));
        views.setTextViewText(R.id.widget_percentage, percentageText(state.entry, session));
        views.setTextViewText(R.id.widget_remaining, remainingText(state.entry, session));

        // Sadece Masraf ve Gelir eylem butonları (tuş takımı yok)
// Butonlar uygulamayı açar; income extra ile ilgili işlem yapılır
        views.setOnClickPendingIntent(R.id.action_expense,
                addIntent(context, false, EXPENSE_REQUEST));
        views.setOnClickPendingIntent(R.id.action_income,
                addIntent(context, true, INCOME_REQUEST));
        return views;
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

    private static String percentageText(String entry, QuickAddStore.Session session) {
        if (entry == null || entry.trim().isEmpty()) return "";
        // Tutarı parsala ve yüzde hesapla (max 12 hane varsayımı)
        String clean = entry.replace(".", "").replace(",", ".");
        try {
            double value = Double.parseDouble(clean);
            double max = Math.pow(10, MAX_INTEGER_DIGITS + MAX_DECIMAL_DIGITS) - 1;
            int pct = (int) (value / max * 100);
            return pct + "%";
        } catch (Exception e) {
            return "";
        }
    }

    private static String remainingText(String entry, QuickAddStore.Session session) {
        if (entry == null || entry.trim().isEmpty()) return "";
        String symbol = currencySymbol(session == null ? "" : session.currency);
        // Kalan bütçe: varsayılan 4000 ₺ - girilen tutar
        try {
            double spent = Double.parseDouble(entry.replace(".", "").replace(",", "."));
            double remaining = 4000 - spent;
            if (remaining < 0) remaining = 0;
            return "Kalan: " + symbol + String.format("%,d", (int)remaining) + ",00";
        } catch (Exception e) {
            return "Kalan: --,00";
        }
    }

    private static String currencySymbol(String currency) {
        if ("TRY".equals(currency)) return "₺";
        if ("USD".equals(currency)) return "$";
        if ("EUR".equals(currency)) return "€";
        return "";
    }

    private static String describe(Throwable error) {
        String message = error.getMessage();
        return (message == null || message.trim().isEmpty()) ? error.getClass().getSimpleName() : message;
    }
}