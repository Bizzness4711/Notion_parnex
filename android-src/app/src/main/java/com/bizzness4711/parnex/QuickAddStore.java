package com.bizzness4711.parnex;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Hızlı ekleme bildiriminin ve ana ekran widget'ının arka planda kullanacağı oturum.
 * WebView tarafındaki js/quickadd.js yazar; uygulama kapalıyken okunur.
 *
 * Refresh token SharedPreferences'ta düz metin durur — Firebase Android SDK'sının
 * da yaptığı şey budur (kendi korumalı deposu). APK cihaz sahibine aittir.
 *
 * Widget'ın tuş takımı durumu (girilen tutar, ✓/✗ satırı, yazım kilidi) aynı
 * depoda tutulur: BroadcastReceiver süreçleri kısa ömürlüdür, kalıcı olması
 * gerekir.
 */
final class QuickAddStore {

    private static final String PREFS = "parnex_quickadd";
    private static final String KEY_UID = "uid";
    private static final String KEY_REFRESH_TOKEN = "refreshToken";
    private static final String KEY_API_KEY = "apiKey";
    private static final String KEY_PROJECT_ID = "projectId";
    private static final String KEY_ACCOUNT_ID = "defaultAccountId";
    private static final String KEY_ACCOUNT_NAME = "defaultAccountName";
    private static final String KEY_CURRENCY = "defaultAccountCurrency";
    private static final String KEY_WIDGET_ENTRY = "widgetEntry";
    private static final String KEY_WIDGET_STATUS_KIND = "widgetStatusKind";
    private static final String KEY_WIDGET_STATUS_TEXT = "widgetStatusText";
    private static final String KEY_WIDGET_BUSY_AT = "widgetBusyAt";
    private static final String KEY_WIDGET_BALANCE = "widgetBalance";
    private static final String KEY_WIDGET_REMAINING = "widgetRemaining";
    private static final String KEY_WIDGET_PERCENTAGE = "widgetPercentage";
    private static final String KEY_WIDGET_CASH = "widgetCash";
    private static final String KEY_WIDGET_TX_TITLE = "widgetTxTitle";
    private static final String KEY_WIDGET_TX_AMOUNT = "widgetTxAmount";
    private static final String KEY_WIDGET_TX_KIND = "widgetTxKind";
    private static final String KEY_WIDGET_UPDATED_AT = "widgetUpdatedAt";
    private static final int WIDGET_TX_COUNT = 3;

    /**
     * Yazım bayrağının geçerlilik süresi. Ağ +3 deneme uzun sürebilir; süreç
     * öldürülürse bayrak kalıcı olarak kalır ve widget tuşları susturur — bu
     * süre sonunda bayrak düşer, widget kilitlenmez.
     */
    private static final long BUSY_TIMEOUT_MS = 60000;

    private QuickAddStore() {
    }

    static final class Session {
        final String uid;
        final String refreshToken;
        final String apiKey;
        final String projectId;
        final String defaultAccountId;
        final String defaultAccountName;
        final String currency;

        Session(String uid, String refreshToken, String apiKey, String projectId,
                String defaultAccountId, String defaultAccountName, String currency) {
            this.uid = uid;
            this.refreshToken = refreshToken;
            this.apiKey = apiKey;
            this.projectId = projectId;
            this.defaultAccountId = defaultAccountId == null ? "" : defaultAccountId;
            this.defaultAccountName = defaultAccountName == null ? "" : defaultAccountName;
            this.currency = currency == null ? "" : currency;
        }
    }

    /** Widget'ın görünen durumu. entry Türkçe biçimdedir: "12.345,67". */
    static final class WidgetState {
        final String entry;
        final String statusKind; // "", "busy", "ok", "error"
        final String statusText;

        WidgetState(String entry, String statusKind, String statusText) {
            this.entry = entry == null || entry.trim().isEmpty() ? "0" : entry;
            this.statusKind = statusKind == null ? "" : statusKind;
            this.statusText = statusText == null ? "" : statusText;
        }
    }

    /** js/widget-sync.js'in Firestore'dan hesaplayıp native tarafa aktardığı özet. */
    static final class WidgetSummary {
        final String balance;
        final String remainingBudget;
        final String percentage;
        final String cashStatus;
        final String[] txTitles;
        final String[] txAmounts;
        final String[] txKinds;
        final long updatedAt;

        WidgetSummary(String balance, String remainingBudget, String percentage, String cashStatus,
                      String[] txTitles, String[] txAmounts, String[] txKinds, long updatedAt) {
            this.balance = safe(balance);
            this.remainingBudget = safe(remainingBudget);
            this.percentage = safe(percentage);
            this.cashStatus = safe(cashStatus);
            this.txTitles = normalize(txTitles);
            this.txAmounts = normalize(txAmounts);
            this.txKinds = normalize(txKinds);
            this.updatedAt = updatedAt;
        }

        boolean hasData() {
            return updatedAt > 0 && !balance.isEmpty();
        }
    }

    static void save(Context context, String uid, String refreshToken, String apiKey,
                     String projectId, String accountId, String accountName, String currency) {
        prefs(context).edit()
                .putString(KEY_UID, uid)
                .putString(KEY_REFRESH_TOKEN, refreshToken)
                .putString(KEY_API_KEY, apiKey)
                .putString(KEY_PROJECT_ID, projectId)
                .putString(KEY_ACCOUNT_ID, accountId)
                .putString(KEY_ACCOUNT_NAME, accountName)
                .putString(KEY_CURRENCY, currency)
                .apply();
    }

    static Session load(Context context) {
        SharedPreferences stored = prefs(context);
        String uid = stored.getString(KEY_UID, null);
        String refreshToken = stored.getString(KEY_REFRESH_TOKEN, null);
        String apiKey = stored.getString(KEY_API_KEY, null);
        String projectId = stored.getString(KEY_PROJECT_ID, null);
        if (isBlank(uid) || isBlank(refreshToken) || isBlank(apiKey) || isBlank(projectId)) {
            return null;
        }
        return new Session(uid, refreshToken, apiKey, projectId,
                stored.getString(KEY_ACCOUNT_ID, ""),
                stored.getString(KEY_ACCOUNT_NAME, ""),
                stored.getString(KEY_CURRENCY, ""));
    }

    static void clear(Context context) {
        prefs(context).edit().clear().apply();
    }

    static WidgetState loadWidget(Context context) {
        SharedPreferences stored = prefs(context);
        return new WidgetState(
                stored.getString(KEY_WIDGET_ENTRY, "0"),
                stored.getString(KEY_WIDGET_STATUS_KIND, ""),
                stored.getString(KEY_WIDGET_STATUS_TEXT, ""));
    }

    static void saveWidgetSummary(Context context, String balance, String remainingBudget, String percentage,
                                  String cashStatus, String[] txTitles, String[] txAmounts, String[] txKinds) {
        SharedPreferences.Editor editor = prefs(context).edit()
                .putString(KEY_WIDGET_BALANCE, safe(balance))
                .putString(KEY_WIDGET_REMAINING, safe(remainingBudget))
                .putString(KEY_WIDGET_PERCENTAGE, safe(percentage))
                .putString(KEY_WIDGET_CASH, safe(cashStatus))
                .putLong(KEY_WIDGET_UPDATED_AT, System.currentTimeMillis());
        for (int i = 0; i < WIDGET_TX_COUNT; i++) {
            editor.putString(KEY_WIDGET_TX_TITLE + i, valueAt(txTitles, i));
            editor.putString(KEY_WIDGET_TX_AMOUNT + i, valueAt(txAmounts, i));
            editor.putString(KEY_WIDGET_TX_KIND + i, valueAt(txKinds, i));
        }
        editor.apply();
    }

    static WidgetSummary loadWidgetSummary(Context context) {
        SharedPreferences stored = prefs(context);
        String[] titles = new String[WIDGET_TX_COUNT];
        String[] amounts = new String[WIDGET_TX_COUNT];
        String[] kinds = new String[WIDGET_TX_COUNT];
        for (int i = 0; i < WIDGET_TX_COUNT; i++) {
            titles[i] = stored.getString(KEY_WIDGET_TX_TITLE + i, "");
            amounts[i] = stored.getString(KEY_WIDGET_TX_AMOUNT + i, "");
            kinds[i] = stored.getString(KEY_WIDGET_TX_KIND + i, "");
        }
        return new WidgetSummary(
                stored.getString(KEY_WIDGET_BALANCE, ""),
                stored.getString(KEY_WIDGET_REMAINING, ""),
                stored.getString(KEY_WIDGET_PERCENTAGE, ""),
                stored.getString(KEY_WIDGET_CASH, ""),
                titles, amounts, kinds,
                stored.getLong(KEY_WIDGET_UPDATED_AT, 0));
    }

    /** Tutar alanı yazımı günceller; sonuç satırına dokunmaz (eşzamanlı yazım ezilmesin). */
    static void saveWidgetEntry(Context context, String entry) {
        prefs(context).edit().putString(KEY_WIDGET_ENTRY, entry).apply();
    }

    static void saveWidgetStatus(Context context, String kind, String text) {
        prefs(context).edit()
                .putString(KEY_WIDGET_STATUS_KIND, kind)
                .putString(KEY_WIDGET_STATUS_TEXT, text)
                .apply();
    }

    static void markWidgetBusy(Context context) {
        prefs(context).edit().putLong(KEY_WIDGET_BUSY_AT, System.currentTimeMillis()).apply();
    }

    static void clearWidgetBusy(Context context) {
        prefs(context).edit().putLong(KEY_WIDGET_BUSY_AT, 0).apply();
    }

    static boolean isWidgetBusy(Context context) {
        long at = prefs(context).getLong(KEY_WIDGET_BUSY_AT, 0);
        if (at <= 0) return false;
        long age = System.currentTimeMillis() - at;
        return age < BUSY_TIMEOUT_MS;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String[] normalize(String[] values) {
        String[] result = new String[WIDGET_TX_COUNT];
        for (int i = 0; i < WIDGET_TX_COUNT; i++) {
            result[i] = valueAt(values, i);
        }
        return result;
    }

    private static String valueAt(String[] values, int index) {
        return values != null && index < values.length && values[index] != null ? values[index] : "";
    }

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
