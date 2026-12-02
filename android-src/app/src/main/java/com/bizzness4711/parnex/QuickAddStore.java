package com.bizzness4711.parnex;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Hızlı ekleme bildiriminin arka planda kullanacağı oturum.
 * WebView tarafındaki js/quickadd.js yazar; uygulama kapalıyken okunur.
 *
 * Refresh token SharedPreferences'ta düz metin durur — Firebase Android SDK'sının
 * da yaptığı şey budur (kendi korumalı deposu). APK cihaz sahibine aittir.
 */
final class QuickAddStore {

    private static final String PREFS = "parnex_quickadd";
    private static final String KEY_UID = "uid";
    private static final String KEY_REFRESH_TOKEN = "refreshToken";
    private static final String KEY_API_KEY = "apiKey";
    private static final String KEY_PROJECT_ID = "projectId";
    private static final String KEY_ACCOUNT_ID = "defaultAccountId";
    private static final String KEY_ACCOUNT_NAME = "defaultAccountName";

    private QuickAddStore() {
    }

    static final class Session {
        final String uid;
        final String refreshToken;
        final String apiKey;
        final String projectId;
        final String defaultAccountId;
        final String defaultAccountName;

        Session(String uid, String refreshToken, String apiKey, String projectId,
                String defaultAccountId, String defaultAccountName) {
            this.uid = uid;
            this.refreshToken = refreshToken;
            this.apiKey = apiKey;
            this.projectId = projectId;
            this.defaultAccountId = defaultAccountId == null ? "" : defaultAccountId;
            this.defaultAccountName = defaultAccountName == null ? "" : defaultAccountName;
        }
    }

    static void save(Context context, String uid, String refreshToken, String apiKey,
                     String projectId, String accountId, String accountName) {
        prefs(context).edit()
                .putString(KEY_UID, uid)
                .putString(KEY_REFRESH_TOKEN, refreshToken)
                .putString(KEY_API_KEY, apiKey)
                .putString(KEY_PROJECT_ID, projectId)
                .putString(KEY_ACCOUNT_ID, accountId)
                .putString(KEY_ACCOUNT_NAME, accountName)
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
                stored.getString(KEY_ACCOUNT_ID, ""), stored.getString(KEY_ACCOUNT_NAME, ""));
    }

    static void clear(Context context) {
        prefs(context).edit().clear().apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
