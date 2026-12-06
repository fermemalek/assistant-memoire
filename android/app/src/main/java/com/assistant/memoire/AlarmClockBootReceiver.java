package com.assistant.memoire;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Reprogramme automatiquement toutes les alarmes setAlarmClock après un redémarrage
 * ou une mise à jour de l'application, et journalise les alarmes manquées pour réconciliation.
 */
public class AlarmClockBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || "android.intent.action.QUICKBOOT_POWERON".equals(action)
        ) {
            restoreAlarms(context);
        }
    }

    public static void restoreAlarms(Context context) {
        try {
            AlarmClockReceiver.ensureChannel(context);
            SharedPreferences prefs = context.getSharedPreferences(
                AlarmClockReceiver.PREFS_NAME,
                Context.MODE_PRIVATE
            );
            String raw = prefs.getString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]");
            JSONArray arr = new JSONArray(raw);
            long now = System.currentTimeMillis();
            JSONArray validFuture = new JSONArray();

            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", -1);
                long triggerAtMs = obj.optLong("triggerAtMs", 0L);
                String title = obj.optString("title", "Rappel Assistant Mémoire");
                String body = obj.optString("body", "");
                if (id <= 0) continue;

                if (triggerAtMs > now + 2000L) {
                    int outcome = AlarmClockPlugin.scheduleSingleAlarmClock(context, id, triggerAtMs, title, body);
                    boolean restored = outcome != AlarmClockPlugin.RESULT_FAILED;
                    Log.i("AssistantAlarmBoot", "Alarm " + id + " restored=" + restored + " outcome=" + outcome);
                    if (restored) {
                        validFuture.put(obj);
                    } else {
                        AlarmClockReceiver.recordNativeEvent(context, "failed_after_boot", id, title);
                    }
                } else {
                    AlarmClockReceiver.recordNativeEvent(context, "missed_after_boot", id, title);
                }
            }
            prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, validFuture.toString()).apply();
        } catch (Exception error) {
            Log.e("AssistantAlarmBoot", "Alarm restoration failed", error);
        }
    }
}
