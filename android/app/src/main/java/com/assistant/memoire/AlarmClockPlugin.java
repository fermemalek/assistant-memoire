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

import java.util.HashSet;
import java.util.Set;

/**
 * Plugin Capacitor natif :
 * - Programme les rappels horaires via AlarmManager.setAlarmClock (exact) ou setAndAllowWhileIdle (approximatif).
 * - Préserve les alarmes valides existantes en cas d'échec partiel (ne supprime jamais tout avant de programmer).
 * - Demande l'exemption d'optimisation batterie (REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).
 */
@CapacitorPlugin(name = "AlarmClock")
public class AlarmClockPlugin extends Plugin {

    public static final int RESULT_FAILED = 0;
    public static final int RESULT_EXACT = 1;
    public static final int RESULT_APPROXIMATE = 2;

    @PluginMethod
    public void scheduleAlarms(PluginCall call) {
        Context context = getContext();
        AlarmClockReceiver.ensureChannel(context);

        SharedPreferences prefs = context.getSharedPreferences(
            AlarmClockReceiver.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        JSONArray previousStored = readStoredAlarms(prefs);

        JSArray alarms = call.getArray("alarms");
        if (alarms == null || alarms.length() == 0) {
            cancelRemovedAlarms(context, previousStored, new HashSet<Integer>());
            prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]").apply();
            JSObject ret = new JSObject();
            ret.put("scheduled", 0);
            ret.put("exactCount", 0);
            ret.put("approximateCount", 0);
            ret.put("failedCount", 0);
            call.resolve(ret);
            return;
        }

        long now = System.currentTimeMillis();
        JSONArray nextStored = new JSONArray();
        Set<Integer> nextIds = new HashSet<>();
        int exactCount = 0;
        int approximateCount = 0;
        int failedCount = 0;

        for (int i = 0; i < alarms.length(); i++) {
            JSONObject obj = alarms.optJSONObject(i);
            if (obj == null) continue;
            int id = obj.optInt("id", -1);
            long triggerAtMs = obj.optLong("triggerAtMs", 0L);
            String title = obj.optString("title", "Rappel Assistant Mémoire");
            String body = obj.optString("body", "");

            if (id <= 0 || triggerAtMs <= now + 1500L) continue;

            int outcome = scheduleSingleAlarmClock(context, id, triggerAtMs, title, body);
            if (outcome == RESULT_EXACT) {
                nextStored.put(obj);
                nextIds.add(id);
                exactCount++;
            } else if (outcome == RESULT_APPROXIMATE) {
                nextStored.put(obj);
                nextIds.add(id);
                approximateCount++;
            } else {
                failedCount++;
                AlarmClockReceiver.recordNativeEvent(context, "failed", id, title);
            }
        }

        int scheduledTotal = exactCount + approximateCount;

        // Préserve les anciennes alarmes valides si aucune nouvelle programmation n'a réussi malgré des candidates
        if (scheduledTotal == 0 && failedCount > 0 && previousStored.length() > 0) {
            JSObject ret = new JSObject();
            ret.put("scheduled", 0);
            ret.put("exactCount", 0);
            ret.put("approximateCount", 0);
            ret.put("failedCount", failedCount);
            call.resolve(ret);
            return;
        }

        // N'annule que les anciennes alarmes absentes du nouveau jeu valide
        cancelRemovedAlarms(context, previousStored, nextIds);
        prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, nextStored.toString()).apply();

        JSObject ret = new JSObject();
        ret.put("scheduled", scheduledTotal);
        ret.put("exactCount", exactCount);
        ret.put("approximateCount", approximateCount);
        ret.put("failedCount", failedCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelAllAlarms(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = context.getSharedPreferences(
            AlarmClockReceiver.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        JSONArray previousStored = readStoredAlarms(prefs);
        cancelRemovedAlarms(context, previousStored, new HashSet<Integer>());
        prefs.edit().putString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]").apply();
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAlarmEvents(PluginCall call) {
        Context context = getContext();
        SharedPreferences prefs = context.getSharedPreferences(
            AlarmClockReceiver.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String raw = prefs.getString(AlarmClockReceiver.PREFS_KEY_EVENTS, "[]");
        JSObject ret = new JSObject();
        try {
            ret.put("events", new JSArray(raw));
        } catch (Exception e) {
            ret.put("events", new JSArray());
        }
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

    public static int scheduleSingleAlarmClock(
        Context context,
        int alarmId,
        long triggerAtMs,
        String title,
        String body
    ) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return RESULT_FAILED;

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
                return RESULT_APPROXIMATE;
            }
            AlarmManager.AlarmClockInfo clockInfo = new AlarmManager.AlarmClockInfo(
                triggerAtMs,
                showPendingIntent
            );
            alarmManager.setAlarmClock(clockInfo, operationIntent);
            return RESULT_EXACT;
        } catch (SecurityException se) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operationIntent);
                } else {
                    alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, operationIntent);
                }
                return RESULT_APPROXIMATE;
            } catch (Exception ignored) {
                return RESULT_FAILED;
            }
        } catch (Exception ignored) {
            return RESULT_FAILED;
        }
    }

    private static JSONArray readStoredAlarms(SharedPreferences prefs) {
        String raw = prefs.getString(AlarmClockReceiver.PREFS_KEY_ALARMS, "[]");
        try {
            return new JSONArray(raw);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private static void cancelRemovedAlarms(
        Context context,
        JSONArray previousStored,
        Set<Integer> keepIds
    ) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }

        for (int i = 0; i < previousStored.length(); i++) {
            JSONObject obj = previousStored.optJSONObject(i);
            if (obj == null) continue;
            int id = obj.optInt("id", -1);
            if (id <= 0 || keepIds.contains(id)) continue;
            try {
                Intent receiverIntent = new Intent(context, AlarmClockReceiver.class);
                PendingIntent pi = PendingIntent.getBroadcast(context, id, receiverIntent, piFlags);
                alarmManager.cancel(pi);
                pi.cancel();
            } catch (Exception ignored) {
                // Ignore
            }
        }
    }
}
