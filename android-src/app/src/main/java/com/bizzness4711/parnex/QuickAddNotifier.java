package com.bizzness4711.parnex;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

/**
 * Kalıcı "hızlı ekleme" bildirimi ve ✓/✗ sonuç bildirimi.
 *
 * Eylemler RemoteInput ile tutarı bildirimden alır; QuickAddReceiver
 * Firestore'a yazar ve QuickAddNotifier.showResult ile geri bildirir.
 */
final class QuickAddNotifier {

    static final String EXTRA_AMOUNT = "amount";
    static final String ACTION_EXPENSE = "com.bizzness4711.parnex.QUICK_ADD_EXPENSE";
    static final String ACTION_INCOME = "com.bizzness4711.parnex.QUICK_ADD_INCOME";

    private static final String CHANNEL_ID = "parnex_quickadd";
    private static final int QUICK_ADD_ID = 7101;
    private static final int RESULT_ID = 7102;
    private static final int CONTENT_REQUEST = 7201;
    private static final int EXPENSE_REQUEST = 7202;
    private static final int INCOME_REQUEST = 7203;
    private static final int ACCENT = 0xFF6D5DFC;
    private static final int OK_COLOR = 0xFF2E9E5B;
    private static final int FAIL_COLOR = 0xFFD64545;

    private QuickAddNotifier() {
    }

    static void showQuickAdd(Context context) {
        if (!isEnabled(context)) return;
        ensureChannel(context);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_parnex)
                .setColor(ACCENT)
                .setContentTitle("Parnex hızlı ekleme")
                .setContentText("Tutarı yazıp Masraf veya Gelir'e dokunun.")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(
                        "Tutarı yazıp Masraf veya Gelir'e dokunun — uygulama açılmadan kaydedilir."))
                .setContentIntent(openApp(context, CONTENT_REQUEST))
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                // Kalıcı: kullanıcı kaydırarak silerse hızlı ekleme yoluna erişim kalmaz.
                .setOngoing(true)
                .setOnlyAlertOnce(true);

        builder.addAction(action(context, ACTION_EXPENSE, "Masraf", EXPENSE_REQUEST));
        builder.addAction(action(context, ACTION_INCOME, "Gelir", INCOME_REQUEST));

        post(context, QUICK_ADD_ID, builder.build());
    }

    static void showResult(Context context, boolean ok, String title, String body) {
        if (!isEnabled(context)) return;
        ensureChannel(context);

        Notification notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_parnex)
                .setColor(ok ? OK_COLOR : FAIL_COLOR)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(openApp(context, CONTENT_REQUEST + 1))
                .setAutoCancel(true)
                .build();

        post(context, RESULT_ID, notification);
    }

    static void cancelQuickAdd(Context context) {
        NotificationManagerCompat.from(context).cancel(QUICK_ADD_ID);
    }

    static boolean isEnabled(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private static NotificationCompat.Action action(Context context, String actionName, String label, int requestCode) {
        RemoteInput remoteInput = new RemoteInput.Builder(EXTRA_AMOUNT)
                .setLabel("Tutar (₺)")
                .build();
        Intent intent = new Intent(context, QuickAddReceiver.class).setAction(actionName);
        // RemoteInput'un doldurabilmesi için PendingIntent MUTABLE olmalı (Android 12+).
        PendingIntent pending = PendingIntent.getBroadcast(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        return new NotificationCompat.Action.Builder(R.drawable.ic_stat_parnex, label, pending)
                .addRemoteInput(remoteInput)
                .build();
    }

    private static PendingIntent openApp(Context context, int requestCode) {
        Intent intent = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Hızlı ekleme", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("Bildirimden masraf veya gelir ekleme");
        manager.createNotificationChannel(channel);
    }

    private static void post(Context context, int id, Notification notification) {
        try {
            NotificationManagerCompat.from(context).notify(id, notification);
        } catch (SecurityException e) {
            // Bildirim izni yok: sessizce geç, uygulama akışı bozulmasın.
        }
    }
}
