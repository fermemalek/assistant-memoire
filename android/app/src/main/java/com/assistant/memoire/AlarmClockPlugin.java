package com.assistant.memoire;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Plugin Capacitor natif :
 * - Programme les rappels horaires via AlarmManager.setAlarmClock (icône réveil système + réveil même après « Tout fermer »).
 * - Demande l'exemption d'optimisation batterie (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) contre les coupures ColorOS.
 */
@CapacitorPlugin(name = "AlarmClock")
public class AlarmClockPlugin extends Plugin {

    @PluginMethod
    public void scheduleAlarms(PluginCall call) {
        Context context = getContext();
        AlarmClockReceiver.ensureChannel(context);

        // Annule les anciennes alarmes gérées avant de reprogrammer
        cancelStoredAlarms(context);

        JSArray alarms = call.getArray("alarms");
        if (alarms == null) {
            JSObject ret = new JSObject();
            ret.put("scheduled", 0);
            call.resolve(ret);
            return;
        }

        long now = System.currentTimeMillis();
        JSONArray stored = new JSONArray();
        int scheduledCount = 0;

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj == null) continue;
            int id = obj.optInt("id", -1);
            long triggerAtMs = obj.optLong("triggerAtMs", 0L);
            String title = obj.optString("title", "Rappel Assistant Mémoire");
            String body = obj.optString("body", "");

            if (id <= 0 || triggerAtMs <= now + 1500L) continue;

            if (scheduleSingleAlarmClock(context, id, triggerAtMs, title, body)) {
                stored.put(obj);
                scheduledCount++;
            }
        }

        SharedPreferences prefs = context.getSharedPreferences(
            AlarmClockReceiver.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, stored.toString()).apply();

        JSObject ret = new JSObject();
        ret.put("scheduled", scheduledCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelAllAlarms(PluginCall call) {
        cancelStoredAlarms(getContext());
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        boolean ignoring = isBatteryOptimizationIgnored(getContext());
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        Context context = getContext();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || isBatteryOptimizationIgnored(context)) {
            JSObject ret = new JSObject();
            ret.put("alreadyIgnoring", true);
            ret.put("prompted", false);
            call.resolve(ret);
            return;
        }

        boolean prompted = false;
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            prompted = true;
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
                prompted = true;
            } catch (Exception ignored) {
                prompted = false;
            }
        }

        JSObject ret = new JSObject();
        ret.put("alreadyIgnoring", false);
        ret.put("prompted", prompted);
        call.resolve(ret);
    }

    private static boolean isBatteryOptimizationIgnored(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (pm == null) return true;
        return pm.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    public static boolean scheduleSingleAlarmClock(
        Context context,
        int alarmId,
        long triggerAtMs,
        String title,
        String body
    ) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return false;

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        Intent receiverIntent = new Intent(context, AlarmClockReceiver.class);
        receiverIntent.putExtra(AlarmClockReceiver.EXTRA_ID, alarmId);
        receiverIntent.putExtra(AlarmClockReceiver.EXTRA_TITLE, title);
        receiverIntent.putExtra(AlarmClockReceiver.EXTRA_BODY, body);

        PendingIntent operationIntent = PendingIntent.getBroadcast(
            context,
            alarmId,
            receiverIntent,
            piFlags
        );

        Intent showAppIntent = new Intent(context, MainActivity.class);
        showAppIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent showPendingIntent = PendingIntent.getActivity(
            context,
            alarmId,
            showAppIntent,
            piFlags
        );

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operationIntent);
                return true;
            }
            // AlarmManager.setAlarmClock : affiche l'icône de réveil système et contourne Doze / ColorOS
            AlarmManager.AlarmClockInfo clockInfo = new AlarmManager.AlarmClockInfo(
                triggerAtMs,
                showPendingIntent
            );
            alarmManager.setAlarmClock(clockInfo, operationIntent);
            return true;
        } catch (SecurityException se) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operationIntent);
                } else {
                    alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, operationIntent);
                }
                return true;
            } catch (Exception ignored) {
                return false;
            }
        } catch (Exception ignored) {
            return false;
        }
    }

    private static void cancelStoredAlarms(Context context) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences prefs = context.getSharedPreferences(
            AlarmClockReceiver.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String raw = prefs.getString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]");

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", -1);
                if (id <= 0 || alarmManager == null) continue;
                Intent receiverIntent = new Intent(context, AlarmClockReceiver.class);
                PendingIntent pi = PendingIntent.getBroadcast(context, id, receiverIntent, piFlags);
                alarmManager.cancel(pi);
                pi.cancel();
            }
        } catch (Exception ignored) {
            // Ignore
        }

        prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]").apply();
    }
}
