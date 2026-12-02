package com.bizzness4711.parnex;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.core.app.RemoteInput;
import java.util.concurrent.Executors;

/** Bildirim eylemlerini yakalar, tutarı RemoteInput'tan okur ve arka planda yazar. */
public class QuickAddReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        final boolean income;
        if (QuickAddNotifier.ACTION_EXPENSE.equals(action)) {
            income = false;
        } else if (QuickAddNotifier.ACTION_INCOME.equals(action)) {
            income = true;
        } else {
            return;
        }

        Bundle results = RemoteInput.getResultsFromIntent(intent);
        CharSequence typed = results == null ? null : results.getCharSequence(QuickAddNotifier.EXTRA_AMOUNT);
        if (typed == null || typed.toString().trim().isEmpty()) {
            QuickAddNotifier.showResult(context, false, "Tutar girilmedi",
                    "Bildirimdeki alana tutarı yazıp tekrar deneyin.");
            return;
        }

        final String amount = typed.toString();
        final Context appContext = context.getApplicationContext();
        // Ağ isteği BroadcastReceiver yaşam döngüsünü aşar; goAsync() süreci ayakta tutar.
        final PendingResult pending = goAsync();
        Executors.newSingleThreadExecutor().execute(new Runnable() {
            @Override
            public void run() {
                try {
                    QuickAddWriter.Result result = QuickAddWriter.write(appContext, income, amount);
                    QuickAddNotifier.showResult(appContext, result.ok, result.title, result.body);
                } catch (Exception e) {
                    QuickAddNotifier.showResult(appContext, false, "Başarısız", describe(e));
                } finally {
                    pending.finish();
                }
            }
        });
    }

    private static String describe(Throwable error) {
        String message = error.getMessage();
        return (message == null || message.trim().isEmpty()) ? error.getClass().getSimpleName() : message;
    }
}
