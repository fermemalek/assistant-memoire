package com.assistant.memoire;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Plugin GNSS natif léger utilisant directement android.location.LocationManager.GPS_PROVIDER :
 * - Fonctionne sans GSM, sans Wi-Fi et sans Google Play Services.
 * - Acquisition strictement bornée dans le temps (timeout configurable) et arrêt automatique
 *   dès qu'une position suffisamment précise est obtenue.
 * - Aucun GPS permanent : arrêt garanti dans handleOnPause() / handleOnDestroy() / cancelAcquisition().
 */
@CapacitorPlugin(name = "NativeGnss")
public class NativeGnssPlugin extends Plugin {
    private static final int DEFAULT_TIMEOUT_MS = 25_000;
    private static final int MIN_TIMEOUT_MS = 5_000;
    private static final int MAX_TIMEOUT_MS = 45_000;
    private static final float DEFAULT_TARGET_ACCURACY_M = 35f;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private LocationManager activeLocationManager;
    private LocationListener activeListener;
    private Runnable activeTimeoutRunnable;
    private PluginCall activeCall;
    private Location bestLocation;

    @PluginMethod
    public void acquireGnssFix(PluginCall call) {
        Context context = getContext();
        if (
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED
        ) {
            call.reject("PERMISSION_DENIED");
            return;
        }

        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("LOCATION_SERVICE_UNAVAILABLE");
            return;
        }

        boolean gpsEnabled = false;
        try {
            gpsEnabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (Exception ignored) {
            gpsEnabled = false;
        }
        if (!gpsEnabled) {
            call.reject("GPS_DISABLED");
            return;
        }

        int rawTimeout = call.getInt("timeoutMs", DEFAULT_TIMEOUT_MS);
        final int timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, rawTimeout));
        final float targetAccuracy = call.getFloat("targetAccuracyMeters", DEFAULT_TARGET_ACCURACY_M);

        mainHandler.post(() -> {
            // Annule toute acquisition antérieure pour éviter les appels concurrents énergivores
            stopActiveAcquisition("CANCELLED_BY_NEW_REQUEST");

            activeLocationManager = lm;
            activeCall = call;
            bestLocation = null;

            activeListener = new LocationListener() {
                @Override
                public void onLocationChanged(Location location) {
                    if (location == null) return;
                    if (bestLocation == null || location.getAccuracy() < bestLocation.getAccuracy()) {
                        bestLocation = location;
                    }
                    if (location.hasAccuracy() && location.getAccuracy() <= targetAccuracy) {
                        resolveAndStop(location);
                    }
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String provider) {}

                @Override
                public void onProviderDisabled(String provider) {
                    if (LocationManager.GPS_PROVIDER.equals(provider)) {
                        if (bestLocation != null) {
                            resolveAndStop(bestLocation);
                        } else {
                            stopActiveAcquisition("GPS_DISABLED");
                        }
                    }
                }
            };

            activeTimeoutRunnable = () -> {
                if (bestLocation != null) {
                    resolveAndStop(bestLocation);
                } else {
                    stopActiveAcquisition("TIMEOUT_NO_FIX");
                }
            };

            try {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    1000L,
                    0f,
                    activeListener,
                    Looper.getMainLooper()
                );
                mainHandler.postDelayed(activeTimeoutRunnable, timeoutMs);
            } catch (SecurityException se) {
                stopActiveAcquisition("PERMISSION_DENIED");
            } catch (Exception e) {
                stopActiveAcquisition("GPS_START_FAILED");
            }
        });
    }

    @PluginMethod
    public void cancelAcquisition(PluginCall call) {
        mainHandler.post(() -> {
            stopActiveAcquisition("CANCELLED");
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getLastGpsLocation(PluginCall call) {
        Context context = getContext();
        if (
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED
        ) {
            call.reject("PERMISSION_DENIED");
            return;
        }

        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            call.reject("LOCATION_SERVICE_UNAVAILABLE");
            return;
        }

        long maxAgeMs = call.getInt("maxAgeMs", 3_600_000);
        try {
            Location last = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            if (last == null) {
                JSObject ret = new JSObject();
                ret.put("available", false);
                call.resolve(ret);
                return;
            }
            long ageMs = System.currentTimeMillis() - last.getTime();
            if (ageMs < 0 || ageMs > maxAgeMs) {
                JSObject ret = new JSObject();
                ret.put("available", false);
                call.resolve(ret);
                return;
            }
            JSObject ret = locationToJs(last);
            ret.put("available", true);
            call.resolve(ret);
        } catch (SecurityException se) {
            call.reject("PERMISSION_DENIED");
        } catch (Exception e) {
            call.reject("LAST_LOCATION_FAILED");
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        mainHandler.post(() -> stopActiveAcquisition("APP_PAUSED"));
    }

    @Override
    protected void handleOnDestroy() {
        mainHandler.post(() -> stopActiveAcquisition("APP_DESTROYED"));
        super.handleOnDestroy();
    }

    private void resolveAndStop(Location location) {
        PluginCall callToResolve = activeCall;
        clearResources();
        if (callToResolve != null) {
            callToResolve.resolve(locationToJs(location));
        }
    }

    private void stopActiveAcquisition(String reason) {
        PluginCall callToReject = activeCall;
        clearResources();
        if (callToReject != null) {
            callToReject.reject(reason);
        }
    }

    private void clearResources() {
        if (activeTimeoutRunnable != null) {
            mainHandler.removeCallbacks(activeTimeoutRunnable);
            activeTimeoutRunnable = null;
        }
        if (activeLocationManager != null && activeListener != null) {
            try {
                activeLocationManager.removeUpdates(activeListener);
            } catch (Exception ignored) {
                // Ignore
            }
        }
        activeListener = null;
        activeLocationManager = null;
        activeCall = null;
        bestLocation = null;
    }

    private static JSObject locationToJs(Location loc) {
        JSObject ret = new JSObject();
        ret.put("latitude", loc.getLatitude());
        ret.put("longitude", loc.getLongitude());
        ret.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : -1f);
        ret.put("timestamp", loc.getTime());
        ret.put("provider", loc.getProvider() != null ? loc.getProvider() : "gps");
        return ret;
    }
}
