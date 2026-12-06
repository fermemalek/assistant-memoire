package com.assistant.memoire;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;

/**
 * Plugin natif Android SpeechRecognizer :
 * - Vérifie la disponibilité réelle du moteur système (avec <queries> RecognitionService dans AndroidManifest).
 * - Gère la langue demandée (fr-FR, ar-DZ, etc.) sans conflit micro avec la WebView.
 * - Attend proprement le résultat final (onResults) ou diagnostique précisément toute erreur (onError).
 */
@CapacitorPlugin(
    name = "NativeSpeech",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "audio")
    }
)
public class NativeSpeechPlugin extends Plugin {
    private static final long STOP_WAIT_TIMEOUT_MS = 5500L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private boolean isListening = false;
    private boolean finished = false;
    private String lastPartialText = "";
    private String finalTranscript = "";
    private String lastErrorCode = null;
    private String lastErrorMessage = null;
    private PluginCall pendingStopCall = null;
    private Runnable stopTimeoutRunnable = null;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        Context context = getContext();
        boolean available = false;
        try {
            available = SpeechRecognizer.isRecognitionAvailable(context);
        } catch (Exception ignored) {
            available = false;
        }
        boolean hasPermission =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;

        JSObject ret = new JSObject();
        ret.put("available", available);
        ret.put("permissionGranted", hasPermission);
        call.resolve(ret);
    }

    @PluginMethod
    public void startListening(PluginCall call) {
        if (getPermissionState("audio") != PermissionState.GRANTED) {
            requestPermissionForAlias("audio", call, "onAudioPermissionResult");
            return;
        }
        beginNativeListening(call);
    }

    @PermissionCallback
    private void onAudioPermissionResult(PluginCall call) {
        if (getPermissionState("audio") == PermissionState.GRANTED) {
            beginNativeListening(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("errorCode", "ERROR_INSUFFICIENT_PERMISSIONS");
            ret.put("errorMessage", "Permission microphone refusée par Android.");
            call.resolve(ret);
        }
    }

    private void beginNativeListening(PluginCall call) {
        Context context = getContext();
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("errorCode", "UNAVAILABLE");
            ret.put("errorMessage", "Aucun moteur de reconnaissance vocale système disponible sur cet appareil.");
            call.resolve(ret);
            return;
        }

        final String locale = call.getString("locale", "fr-FR");
        final boolean preferOffline = call.getBoolean("preferOffline", false);

        mainHandler.post(() -> {
            destroyRecognizerLocked();

            lastPartialText = "";
            finalTranscript = "";
            lastErrorCode = null;
            lastErrorMessage = null;
            finished = false;
            pendingStopCall = null;

            try {
                recognizer = SpeechRecognizer.createSpeechRecognizer(context);
                recognizer.setRecognitionListener(new RecognitionListener() {
                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        JSObject ev = new JSObject();
                        ev.put("state", "listening");
                        notifyListeners("speechStatus", ev);
                    }

                    @Override
                    public void onBeginningOfSpeech() {}

                    @Override
                    public void onRmsChanged(float rmsdB) {}

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {
                        JSObject ev = new JSObject();
                        ev.put("state", "processing");
                        notifyListeners("speechStatus", ev);
                    }

                    @Override
                    public void onError(int error) {
                        isListening = false;
                        finished = true;
                        lastErrorCode = mapErrorCode(error);
                        lastErrorMessage = mapErrorMessage(error);
                        // Si un résultat partiel non vide a déjà été capté avant NO_MATCH/SPEECH_TIMEOUT, on le conserve
                        if (finalTranscript.isEmpty() && !lastPartialText.isEmpty() &&
                            (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)) {
                            finalTranscript = lastPartialText;
                            lastErrorCode = null;
                            lastErrorMessage = null;
                        }
                        resolvePendingStopIfWaiting();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        isListening = false;
                        finished = true;
                        ArrayList<String> matches =
                            results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                            finalTranscript = matches.get(0).trim();
                        } else if (!lastPartialText.isEmpty()) {
                            finalTranscript = lastPartialText;
                        }
                        resolvePendingStopIfWaiting();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches =
                            partialResults != null
                                ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                : null;
                        if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                            String text = matches.get(0).trim();
                            if (!text.isEmpty()) {
                                lastPartialText = text;
                                JSObject ev = new JSObject();
                                ev.put("text", text);
                                notifyListeners("partialResult", ev);
                            }
                        }
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {}
                });

                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, locale);
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2000L);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L);
                if (preferOffline) {
                    intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
                }

                isListening = true;
                recognizer.startListening(intent);

                JSObject ret = new JSObject();
                ret.put("started", true);
                ret.put("locale", locale);
                call.resolve(ret);
            } catch (Exception e) {
                destroyRecognizerLocked();
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("errorCode", "START_FAILED");
                ret.put("errorMessage", "Impossible de démarrer la reconnaissance vocale native.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        mainHandler.post(() -> {
            if (finished) {
                resolveStopCallWithCurrentState(call);
                destroyRecognizerLocked();
                return;
            }

            pendingStopCall = call;
            if (recognizer != null && isListening) {
                try {
                    recognizer.stopListening();
                } catch (Exception ignored) {
                    finished = true;
                    resolvePendingStopIfWaiting();
                    return;
                }
            } else {
                finished = true;
                resolvePendingStopIfWaiting();
                return;
            }

            stopTimeoutRunnable = () -> {
                if (pendingStopCall != null) {
                    if (finalTranscript.isEmpty() && !lastPartialText.isEmpty()) {
                        finalTranscript = lastPartialText;
                    } else if (finalTranscript.isEmpty() && lastErrorCode == null) {
                        lastErrorCode = "TIMEOUT_FINAL_RESULT";
                        lastErrorMessage = "Délai dépassé en attente du résultat de transcription.";
                    }
                    finished = true;
                    resolvePendingStopIfWaiting();
                }
            };
            mainHandler.postDelayed(stopTimeoutRunnable, STOP_WAIT_TIMEOUT_MS);
        });
    }

    @PluginMethod
    public void cancelListening(PluginCall call) {
        mainHandler.post(() -> {
            destroyRecognizerLocked();
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
        });
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        mainHandler.post(this::destroyRecognizerLocked);
    }

    @Override
    protected void handleOnDestroy() {
        mainHandler.post(this::destroyRecognizerLocked);
        super.handleOnDestroy();
    }

    private void resolvePendingStopIfWaiting() {
        if (stopTimeoutRunnable != null) {
            mainHandler.removeCallbacks(stopTimeoutRunnable);
            stopTimeoutRunnable = null;
        }
        if (pendingStopCall != null) {
            PluginCall callToResolve = pendingStopCall;
            pendingStopCall = null;
            resolveStopCallWithCurrentState(callToResolve);
            destroyRecognizerLocked();
        }
    }

    private void resolveStopCallWithCurrentState(PluginCall call) {
        String transcript = !finalTranscript.isEmpty() ? finalTranscript : lastPartialText;
        JSObject ret = new JSObject();
        ret.put("transcript", transcript != null ? transcript : "");
        if (lastErrorCode != null && (transcript == null || transcript.isEmpty())) {
            ret.put("errorCode", lastErrorCode);
            ret.put("errorMessage", lastErrorMessage != null ? lastErrorMessage : "Erreur de reconnaissance vocale.");
        }
        call.resolve(ret);
    }

    private void destroyRecognizerLocked() {
        if (stopTimeoutRunnable != null) {
            mainHandler.removeCallbacks(stopTimeoutRunnable);
            stopTimeoutRunnable = null;
        }
        isListening = false;
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (Exception ignored) {
                // Ignore
            }
            recognizer = null;
        }
    }

    private static String mapErrorCode(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "ERROR_AUDIO";
            case SpeechRecognizer.ERROR_CLIENT:
                return "ERROR_CLIENT";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "ERROR_INSUFFICIENT_PERMISSIONS";
            case SpeechRecognizer.ERROR_NETWORK:
                return "ERROR_NETWORK";
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "ERROR_NETWORK_TIMEOUT";
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "ERROR_NO_MATCH";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "ERROR_RECOGNIZER_BUSY";
            case SpeechRecognizer.ERROR_SERVER:
                return "ERROR_SERVER";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "ERROR_SPEECH_TIMEOUT";
            default:
                return "ERROR_UNKNOWN_" + error;
        }
    }

    private static String mapErrorMessage(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_AUDIO:
                return "Conflit ou erreur d'accès au microphone.";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Permission microphone refusée.";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Réseau indisponible pour la reconnaissance vocale.";
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "Aucune parole reconnue — parlez plus distinctement ou essayez le mémo audio.";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Moteur vocal occupé, réessayez dans un instant.";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "Aucune voix détectée.";
            case SpeechRecognizer.ERROR_SERVER:
                return "Service vocal temporairement indisponible.";
            default:
                return "Échec de reconnaissance vocale (code " + error + ").";
        }
    }
}
