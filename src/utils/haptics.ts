import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/**
 * Déclenche un retour haptique tactile (Capacitor Haptics sur Android/iOS,
 * repli navigator.vibrate sur navigateur mobile).
 */
export async function triggerHaptic(
  style: 'light' | 'medium' | 'heavy' = 'medium',
): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      const impact =
        style === 'light'
          ? ImpactStyle.Light
          : style === 'heavy'
            ? ImpactStyle.Heavy
            : ImpactStyle.Medium;
      await Haptics.impact({ style: impact });
      return;
    }

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      const duration = style === 'light' ? 18 : style === 'heavy' ? 45 : 28;
      navigator.vibrate(duration);
    }
  } catch {
    // Aucun blocage si le matériel ne supporte pas la vibration
  }
}
