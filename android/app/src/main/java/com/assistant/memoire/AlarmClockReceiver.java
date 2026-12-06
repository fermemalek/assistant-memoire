package com.assistant.memoire;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Récepteur natif déclenché par AlarmManager.setAlarmClock même après « Tout fermer »
 * ou écran éteint (Doze / ColorOS).
 * Respecte la confidentialité écran verrouillé via canal privé versionné v2 + version publique neutre.
 */
public class AlarmClockReceiver extends BroadcastReceiver {
    public static final String LEGACY_CHANNEL_ID = "assistant-memoire-alarms";
    public static final String CHANNEL_ID = "assistant-memoire-alarms-v2";
    public static final String EXTRA_ID = "alarm_id";
    public static final String EXTRA_TITLE = "alarm_title";
    public static final String EXTRA_BODY = "alarm_body";
    public static final String PREFS_NAME = "assistant_memoire_alarm_clock_store";
    public static final String PREFS_KEY_ALARMS = "scheduled_alarms_json";
    public static final String PREFS_KEY_EVENTS = "alarm_events_log_json";
    private static final int MAX_LOG_EVENTS = 60;

    @Override
    public void onReceive(Context context, Intent intent) {
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = null;
        if (pm != null) {
            wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "assistantmemoire:AlarmClockWakeLock"
            );
            wakeLock.acquire(10_000L);
        }

        try {
            int alarmId = intent.getIntExtra(EXTRA_ID, (int) (System.currentTimeMillis() % 100000));
            String title = intent.getStringExtra(EXTRA_TITLE);
            String body = intent.getStringExtra(EXTRA_BODY);

            if (title == null || title.isEmpty()) {
                title = "Rappel Assistant Mémoire";
            }
            if (body == null) {
                body = "";
            }

            ensureChannel(context);

            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent contentIntent = PendingIntent.getActivity(
                context,
                alarmId,
                launchIntent,
                piFlags
            );

            Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmSound == null) {
                alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }

            int iconRes = context.getApplicationInfo().icon;
            int smallIcon = iconRes != 0 ? iconRes : android.R.drawable.ic_lock_idle_alarm;

            // Version publique neutre sur écran verrouillé (aucun détail personnel exposé)
            Notification publicNotification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(smallIcon)
                .setContentTitle("Assistant Mémoire")
                .setContentText("Rappel programmé — déverrouillez pour consulter")
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .build();

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(smallIcon)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicNotification)
                .setAutoCancel(true)
                .setSound(alarmSound)
                .setVibrate(new long[]{0, 400, 200, 400, 200, 500})
                .setContentIntent(contentIntent);

            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(alarmId, builder.build());
            }

            recordNativeEvent(context, "triggered", alarmId, title);
            removeFiredAlarmFromStore(context, alarmId);
        } finally {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        }
    }

    /**
     * Crée le canal privé versionné v2 avec migration contrôlée des préférences depuis l'ancien canal v1.
     */
    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel existingV2 = nm.getNotificationChannel(CHANNEL_ID);
        if (existingV2 != null) return;

        Uri alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (alarmSound == null) {
            alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        boolean enableVibrate = true;
        boolean enableLights = true;
        boolean bypassDnd = true;
        Uri inheritedSound = alarmSound;
        AudioAttributes inheritedAttrs = audioAttributes;

        // Migration contrôlée depuis v1 si présent
        NotificationChannel legacy = nm.getNotificationChannel(LEGACY_CHANNEL_ID);
        if (legacy != null) {
            enableVibrate = legacy.shouldVibrate();
            enableLights = legacy.shouldShowLights();
            bypassDnd = legacy.canBypassDnd();
            if (legacy.getSound() != null) {
                inheritedSound = legacy.getSound();
                if (legacy.getAudioAttributes() != null) {
                    inheritedAttrs = legacy.getAudioAttributes();
                }
            }
        }

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Alarmes Assistant Mémoire",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Rappels horaires et routines (écran verrouillé privé)");
        channel.enableVibration(enableVibrate);
        channel.setVibrationPattern(new long[]{0, 400, 200, 400, 200, 500});
        channel.enableLights(enableLights);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PRIVATE);
        channel.setBypassDnd(bypassDnd);
        if (inheritedSound != null) {
            channel.setSound(inheritedSound, inheritedAttrs);
        }

        nm.createNotificationChannel(channel);

        if (legacy != null) {
            try {
                nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
            } catch (Exception ignored) {
                // Ignore si le système refuse la suppression
            }
        }
    }

    public static void recordNativeEvent(Context context, String status, int alarmId, String label) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(PREFS_KEY_EVENTS, "[]");
            JSONArray arr = new JSONArray(raw);
            JSONObject ev = new JSONObject();
            ev.put("timestampMs", System.currentTimeMillis());
            ev.put("status", status);
            ev.put("alarmId", alarmId);
            ev.put("label", label != null ? label : "");
            arr.put(ev);

            JSONArray trimmed = new JSONArray();
            int start = Math.max(0, arr.length() - MAX_LOG_EVENTS);
            for (int i = start; i < arr.length(); i++) {
                trimmed.put(arr.get(i));
            }
            prefs.edit().putString(PREFS_KEY_EVENTS, trimmed.toString()).apply();
        } catch (Exception ignored) {
            // Aucun blocage si le journal échoue
        }
    }

    private static void removeFiredAlarmFromStore(Context context, int firedId) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(PREFS_KEY_ALARMS, "[]");
            JSONArray arr = new JSONArray(raw);
            JSONArray kept = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                int id = obj.optInt("id", -1);
                if (id != firedId) {
                    kept.put(obj);
                }
            }
            prefs.edit().putString(PREFS_KEY_ALARMS, kept.toString()).apply();
        } catch (Exception ignored) {
            // Aucun blocage si le nettoyage échoue
        }
    }
}
