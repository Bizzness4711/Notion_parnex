package com.bizzness4711.parnex;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * js/quickadd.js ile konuşan köprü.
 *
 * setSession: WebView'daki Firebase oturumunu (uid + yenileme anahtarı + proje +
 * varsayılan hesap) native depoya yazar ve kalıcı "hızlı ekleme" bildirimini
 * açar. clearSession: çıkışta oturumu ve bildirimi temizler.
 */
@CapacitorPlugin(
    name = "QuickAdd",
    permissions = @Permission(
        alias = QuickAddPlugin.POST_NOTIFICATIONS,
        strings = { Manifest.permission.POST_NOTIFICATIONS }
    )
)
public class QuickAddPlugin extends Plugin {

    static final String POST_NOTIFICATIONS = "POST_NOTIFICATIONS";

    @PluginMethod
    public void setSession(PluginCall call) {
        String uid = call.getString("uid");
        String refreshToken = call.getString("refreshToken");
        String apiKey = call.getString("apiKey");
        String projectId = call.getString("projectId");
        String accountId = call.getString("defaultAccountId", "");
        String accountName = call.getString("defaultAccountName", "");
        String currency = call.getString("defaultAccountCurrency", "");

        if (isBlank(uid) || isBlank(refreshToken) || isBlank(apiKey) || isBlank(projectId)) {
            call.reject("uid, refreshToken, apiKey ve projectId zorunlu");
            return;
        }

        QuickAddStore.save(getContext(), uid, refreshToken, apiKey, projectId, accountId, accountName, currency);
        // Widget hesap adını ve para birimi simgesini tazelesin.
        ParnexWidget.renderAll(getContext());
        promptAndShow(call);
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        QuickAddStore.clear(getContext());
        QuickAddNotifier.cancelQuickAdd(getContext());
        ParnexWidget.renderAll(getContext());
        call.resolve();
    }

    /**
     * İzin sormaz, yalnızca varsa yeniden kurar. Her açılışta çağrılır; oturum
     * aynı kaldığında setSession tekrar tetiklenmez, dolayısıyla izin istemi tekrarlanmaz.
     */
    @PluginMethod
    public void showQuickAdd(PluginCall call) {
        QuickAddNotifier.showQuickAdd(getContext());
        ParnexWidget.renderAll(getContext());
        call.resolve();
    }

    /** js/widget-sync.js'in Firestore özetini native widget deposuna yazar. */
    @PluginMethod
    public void updateWidgetData(PluginCall call) {
        QuickAddStore.saveWidgetSummary(
                getContext(),
                call.getString("balance", ""),
                call.getString("remainingBudget", ""),
                call.getString("percentage", ""),
                call.getString("cashStatus", ""),
                toStringArray(call.getArray("txTitles")),
                toStringArray(call.getArray("txAmounts")),
                toStringArray(call.getArray("txKinds")));
        ParnexWidget.renderAll(getContext());
        call.resolve();
    }

    /** Widget'ın parnex://add-expense veya parnex://add-income bağlantısını JS'e taşır. */
    @PluginMethod
    public void consumePendingQuickAdd(PluginCall call) {
        JSObject result = new JSObject();
        result.put("type", MainActivity.consumePendingQuickAdd());
        call.resolve(result);
    }

    private static String[] toStringArray(JSArray array) {
        if (array == null) return new String[0];
        String[] result = new String[array.length()];
        for (int i = 0; i < result.length; i++) {
            try {
                result[i] = array.getString(i);
            } catch (Exception e) {
                result[i] = "";
            }
        }
        return result;
    }

    private void promptAndShow(PluginCall call) {
        // API 33 altında POST_NOTIFICATIONS yoktur; izin istemek reddedilir ve bildirim hiç görünmez.
        if (Build.VERSION.SDK_INT < 33 || getPermissionState(POST_NOTIFICATIONS) == PermissionState.GRANTED) {
            QuickAddNotifier.showQuickAdd(getContext());
            call.resolve();
            return;
        }
        requestPermissionForAlias(POST_NOTIFICATIONS, call, "quickAddPermissionCallback");
    }

    @PermissionCallback
    private void quickAddPermissionCallback(PluginCall call) {
        QuickAddNotifier.showQuickAdd(getContext());
        call.resolve();
    }

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
