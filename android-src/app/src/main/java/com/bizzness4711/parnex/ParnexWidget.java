package com.bizzness4711.parnex;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.concurrent.Executors;

/**
 * Ana ekran widget'ı: 2x2 (varsayılan), 4x2 ve 4x4 varyantları.
 *
 * 2x2 "Hızlı İşleme": bakiye + yüzde ilerleme + Masraf/Gelir.
 * 4x2 "Günlük Özet": bakiye + kalan bütçe + Masraf/Gelir.
 * 4x4 "Son İşlemler": son üç işlem + kasa durumu + Masraf/Gelir.
 *
 * Widget boyutu AppWidgetManager seçeneklerinden okunur; kullanıcı widget'ı
 * yeniden boyutlandırdığında onAppWidgetOptionsChanged uygun düzeni çizer.
 * Masraf/Gelir düğmeleri parnex://add-expense ve parnex://add-income derin
 * bağlantılarıyla uygulamayı açar; tutar girişi uygulamadaki hızlı ekleme
 * modalında yapılır (RemoteViews metin girişi desteklemez).
 *
 * Bildirimdeki "+ Gider"/"+ Gelir" eylemi ise uygulamayı hiç açmadan
 * QuickAddReceiver üzerinden doğrudan Firestore'a yazar.
 */
public class ParnexWidget extends AppWidgetProvider {

    static final String ACTION_ADD = "com.bizzness4711.parnex.widget.ADD";
    static final String EXTRA_INCOME = "income";

    // Bildirim eylemiyle aynı doğrudan yazma yolu için request kodları.
    static final int EXPENSE_REQUEST = 8201;
    static final int INCOME_REQUEST = 8202;
    // Derin bağlantı düğmeleri.
    static final int DEEP_LINK_EXPENSE_REQUEST = 8301;
    static final int DEEP_LINK_INCOME_REQUEST = 8302;

    private static final int MAX_INTEGER_DIGITS = 12;
    private static final int MAX_DECIMAL_DIGITS = 2;
    private static final int WIDE_MIN_DP = 220;
    private static final int TALL_MIN_DP = 220;

    private static final int META_NORMAL = 0xFF9A99A8;
    private static final int META_OK = 0xFF4CAF50;
    private static final int META_ERROR = 0xFFEF5350;
    private static final int AMOUNT_INCOME = 0xFF2ECC71;
    private static final int AMOUNT_EXPENSE = 0xFFE74C3C;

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
        if (appWidgetIds == null) return;
        for (int id : appWidgetIds) {
            appWidgetManager.updateAppWidget(id, buildViews(context, id));
        }
    }

    /** Kullanıcı widget'ı yeniden boyutlandırdığında doğru varyantı çizer. */
    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager appWidgetManager,
                                          int appWidgetId, Bundle newOptions) {
        appWidgetManager.updateAppWidget(appWidgetId, buildViews(context, appWidgetId));
    }

    /** Tüm widget örneklerini depodaki durumla yeniden çizer. */
    static void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, ParnexWidget.class));
        if (ids == null || ids.length == 0) return;
        for (int id : ids) {
            manager.updateAppWidget(id, buildViews(context, id));
        }
    }

    /** Eski bildirim yolu: tutarı doğrudan yazar (widget düğmeleri artık deep link açar). */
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

    private static RemoteViews buildViews(Context context, int appWidgetId) {
        QuickAddStore.WidgetState state = QuickAddStore.loadWidget(context);
        QuickAddStore.Session session = QuickAddStore.load(context);
        QuickAddStore.WidgetSummary summary = QuickAddStore.loadWidgetSummary(context);

        int layout = chooseLayout(context, appWidgetId);
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);

        String amount = summary.hasData() ? summary.balance : amountText(state.entry, session);
        String percentage = summary.hasData() ? summary.percentage : percentageText(state.entry, session);

        // 4x4 düzeninde başlık/amount/percentage view'ları yok; onlara yazmak
        // RemoteViews'ta "view not found" çökmesine yol açar.
        if (layout == R.layout.parnex_widget_4x4) {
            views.setTextViewText(R.id.widget_cash_status_4x4,
                    summary.hasData() ? "KASA DURUMU: " + summary.balance : cashStatusText(state.entry, session));
            bindTransaction(views, R.id.tx1_title_4x4, R.id.tx1_amount_4x4, summary, 0);
            bindTransaction(views, R.id.tx2_title_4x4, R.id.tx2_amount_4x4, summary, 1);
            bindTransaction(views, R.id.tx3_title_4x4, R.id.tx3_amount_4x4, summary, 2);
            views.setOnClickPendingIntent(R.id.action_expense_4x4, openQuickAdd(context, false));
            views.setOnClickPendingIntent(R.id.action_income_4x4, openQuickAdd(context, true));
            views.setOnClickPendingIntent(R.id.widget_add_icon_4x4, openQuickAdd(context, false));
        } else {
            views.setTextViewText(R.id.widget_label, metaText(session, state));
            views.setTextColor(R.id.widget_label, metaColor(state));
            views.setTextViewText(R.id.widget_amount, amount);
            views.setTextViewText(R.id.widget_percentage, percentage);
            if (layout == R.layout.parnex_widget_4x2) {
                views.setTextViewText(R.id.widget_remaining,
                        summary.hasData() ? "Kalan: " + summary.remainingBudget : remainingText(state.entry, session));
                views.setOnClickPendingIntent(R.id.action_expense_4x2, openQuickAdd(context, false));
                views.setOnClickPendingIntent(R.id.action_income_4x2, openQuickAdd(context, true));
            } else {
                views.setOnClickPendingIntent(R.id.action_expense, openQuickAdd(context, false));
                views.setOnClickPendingIntent(R.id.action_income, openQuickAdd(context, true));
            }
        }
        return views;
    }

    /** Widget boyutuna göre 2x2 / 4x2 / 4x4 düzenini seçer. */
    private static int chooseLayout(Context context, int appWidgetId) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            Bundle options = manager.getAppWidgetOptions(appWidgetId);
            int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
            int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
            if (width >= WIDE_MIN_DP && height >= TALL_MIN_DP) return R.layout.parnex_widget_4x4;
            if (width >= WIDE_MIN_DP) return R.layout.parnex_widget_4x2;
        } catch (Exception ignored) {
            // Seçenekler okunamazsa güvenli varsayılan 2x2.
        }
        return R.layout.parnex_widget;
    }

    private static void bindTransaction(RemoteViews views, int titleId, int amountId,
                                        QuickAddStore.WidgetSummary summary, int index) {
        String title = summary.txTitles[index];
        String amount = summary.txAmounts[index];
        String kind = summary.txKinds[index];
        views.setTextViewText(titleId, title == null || title.isEmpty() ? "—" : title);
        views.setTextViewText(amountId, amount == null ? "" : amount);
        if ("income".equals(kind)) {
            views.setTextColor(amountId, AMOUNT_INCOME);
        } else if ("expense".equals(kind)) {
            views.setTextColor(amountId, AMOUNT_EXPENSE);
        }
    }

    /** Widget düğmesi: uygulamayı parnex:// derin bağlantısıyla açar. */
    private static PendingIntent openQuickAdd(Context context, boolean income) {
        Uri uri = Uri.parse(income ? "parnex://add-income" : "parnex://add-expense");
        Intent intent = new Intent(Intent.ACTION_VIEW, uri)
                .setClass(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context,
                income ? DEEP_LINK_INCOME_REQUEST : DEEP_LINK_EXPENSE_REQUEST,
                intent,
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
            return "Kalan: " + symbol + String.format("%,d", (int) remaining) + ",00";
        } catch (Exception e) {
            return "Kalan: --,00";
        }
    }

    private static String cashStatusText(String entry, QuickAddStore.Session session) {
        String remaining = remainingText(entry, session);
        if (remaining.startsWith("Kalan: ")) {
            return "KASA DURUMU: " + remaining.substring("Kalan: ".length());
        }
        return "KASA DURUMU: " + remaining;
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
