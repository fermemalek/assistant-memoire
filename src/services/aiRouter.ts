import { LIEUX_ALGERIE } from '../data/wilayas';
import {
  JOURS_SEMAINE,
  type ActiviteType,
  type FrequenceTache,
  type JourSemaine,
} from '../types/models';
import {
  addDaysIso,
  getJourSemaineFromIso,
  getMondayFirstDayIndex,
  toIsoDate,
} from '../utils/dates';
import { loadTechConfig } from './configService';
import { getKnownPlace } from './geocodingService';

export interface ExtractedTaskPayload {
  titre: string;
  jour_semaine: JourSemaine;
  date: string; // YYYY-MM-DD
  heure?: string; // HH:MM
  lieu_wilaya: string;
  lieu_personnalise: string;
  activite: ActiviteType;
  montant_dzd: number | null;
  frequence: FrequenceTache;
  date_debut: string;
  source: 'ai' | 'local';
}

const AI_TIMEOUT_MS = 4000;

const SYSTEM_PROMPT = `Tu es l'assistant vocal quotidien d'un professionnel algérien ayant parfois des oublis ponctuels.
Tu comprends parfaitement le français, l'arabe standard, l'arabe algérien (darja) en alphabet latin ou arabe, et le mélange des trois.
Exemples :
- "اليوم كل يوم à 7h fais-moi rappeler de faire manger mon bétail" -> frequence: "quotidien", heure: "07:00", titre: "Faire manger mon bétail"
- "lazem nechri filtre à huile men Aïn Oussara ghedwa b 4500 DA" -> activite: "Achat", lieu_wilaya: "Djelfa", lieu_personnalise: "Aïn Oussara", montant_dzd: 4500

Tu connais les 58 wilayas d'Algérie et leurs communes (Benhar, Aïn Oussara, Djelfa, Alger, Oran, Tlemcen, Illizi, Ouargla, etc.).

Extrais UNE tâche ou routine au format JSON STRICT uniquement (sans markdown) :
{
  "titre": "Intitulé clair et concis en français",
  "jour_semaine": "Lun" | "Mar" | "Mer" | "Jeu" | "Ven" | "Sam" | "Dim",
  "heure": "HH:MM" ou null,
  "frequence": "ponctuel" | "quotidien",
  "lieu_wilaya": "Nom officiel d'une des 58 wilayas d'Algérie",
  "lieu_personnalise": "Commune, quartier ou site précis ou chaîne vide",
  "activite": "Achat" | "Tache" | "Rendez-vous",
  "montant_dzd": number ou null
}`;

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function detectFrequence(text: string): FrequenceTache {
  const norm = normalizeText(text);
  if (
    /(كل يوم|كل نهار|يوميا|يوميًا|chaque jour|tous les jours|tout les jours|quotidien|quotidienne|koul youm|kul youm|koul nhar|every day)/i.test(
      text,
    ) ||
    /\b(chaque jour|tous les jours|quotidien|koul youm|koul nhar)\b/.test(norm)
  ) {
    return 'quotidien';
  }
  return 'ponctuel';
}

function detectHeure(text: string): string | undefined {
  // Ex: "à 7h", "7h30", "07:00", "18h15", "الساعة 7"
  const hMatch = text.match(/(?:à|a|الساعة|على)?\s*(\d{1,2})\s*[hH:]\s*(\d{2})?(?!\d)/);
  if (hMatch) {
    const hh = Number(hMatch[1]);
    const mm = hMatch[2] ? Number(hMatch[2]) : 0;
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  const arHour = text.match(/الساعة\s*(\d{1,2})/);
  if (arHour) {
    const hh = Number(arHour[1]);
    if (hh >= 0 && hh <= 23) {
      return `${String(hh).padStart(2, '0')}:00`;
    }
  }
  return undefined;
}

function detectDateAndJour(
  text: string,
  baseDateIso: string,
): { date: string; jour_semaine: JourSemaine } {
  const norm = normalizeText(text);

  if (/\b(demain|ghedwa|ghodwa)\b/.test(norm) || /(غدوة|غدا|غداً)/.test(text)) {
    const tomorrow = addDaysIso(baseDateIso, 1);
    return { date: tomorrow, jour_semaine: getJourSemaineFromIso(tomorrow) };
  }

  if (/\b(aujourd'hui|aujourdhui|lyoum|el youm)\b/.test(norm) || /اليوم/.test(text)) {
    return { date: baseDateIso, jour_semaine: getJourSemaineFromIso(baseDateIso) };
  }

  const dayPatterns: Array<[RegExp, number]> = [
    [/\b(lundi|lun|tnin|ethnin)\b|الإثنين|الاثنين/, 0],
    [/\b(mardi|mar|tlata|ethlata)\b|الثلاثاء/, 1],
    [/\b(mercredi|mer|larbaa|arbaa)\b|الأربعاء/, 2],
    [/\b(jeudi|jeu|khmis|khemis)\b|الخميس/, 3],
    [/\b(vendredi|ven|djema|jemaa)\b|الجمعة/, 4],
    [/\b(samedi|sam|sebt)\b|السبت/, 5],
    [/\b(dimanche|dim|had|ahad)\b|الأحد/, 6],
  ];

  const todayIdx = getMondayFirstDayIndex(new Date());
  for (const [regex, targetIdx] of dayPatterns) {
    if (regex.test(norm) || regex.test(text)) {
      const delta = (targetIdx - todayIdx + 7) % 7;
      const targetDate = addDaysIso(baseDateIso, delta);
      return { date: targetDate, jour_semaine: JOURS_SEMAINE[targetIdx] };
    }
  }

  return { date: baseDateIso, jour_semaine: getJourSemaineFromIso(baseDateIso) };
}

function detectActivite(text: string): ActiviteType {
  const norm = normalizeText(text);
  if (
    /\b(achat|acheter|achete|commande|commander|nechri|chri|achri|jib|njib|filtre|piece|pieces|carburant|mazout|engrais)\b/.test(
      norm,
    ) ||
    /(شراء|نشري|شري)/.test(text)
  ) {
    return 'Achat';
  }
  if (
    /\b(rdv|rendez-vous|rendez vous|reunion|visite|voir|rencontrer|appeler|appel|maw3id|mawid|nchouf|nlaga)\b/.test(
      norm,
    ) ||
    /(موعد|اجتماع)/.test(text)
  ) {
    return 'Rendez-vous';
  }
  return 'Tache';
}

function detectMontantDzd(text: string): number | null {
  const norm = normalizeText(text);
  const directMatch = norm.match(/(\d[\d\s]{1,9})\s*(da|dzd|dinar|dinars)\b/);
  if (directMatch) {
    const val = Number(directMatch[1].replace(/\s+/g, ''));
    if (Number.isFinite(val) && val > 0) return val;
  }
  const alfMatch = norm.match(/(\d+)\s*alf\b/);
  if (alfMatch) {
    const val = Number(alfMatch[1]) * 10;
    if (Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

function detectLocation(
  text: string,
  fallbackCity: string,
): { lieu_wilaya: string; lieu_personnalise: string } {
  const norm = normalizeText(text);

  const communes = LIEUX_ALGERIE.filter((l) => l.type === 'commune');
  for (const commune of communes) {
    if (norm.includes(normalizeText(commune.nom))) {
      return {
        lieu_wilaya: commune.wilaya_parent ?? commune.nom,
        lieu_personnalise: commune.nom,
      };
    }
  }

  const wilayas = LIEUX_ALGERIE.filter((l) => l.type === 'wilaya');
  for (const w of wilayas) {
    if (norm.includes(normalizeText(w.nom))) {
      return {
        lieu_wilaya: w.nom,
        lieu_personnalise: '',
      };
    }
  }

  const currentMatch = LIEUX_ALGERIE.find(
    (l) => normalizeText(l.nom) === normalizeText(fallbackCity),
  );
  if (currentMatch) {
    return currentMatch.type === 'commune'
      ? {
          lieu_wilaya: currentMatch.wilaya_parent ?? currentMatch.nom,
          lieu_personnalise: currentMatch.nom,
        }
      : { lieu_wilaya: currentMatch.nom, lieu_personnalise: '' };
  }

  // Commune découverte dynamiquement par géocodage (hors dictionnaire local)
  const knownPlace = getKnownPlace(fallbackCity);
  if (knownPlace) {
    return { lieu_wilaya: knownPlace.wilaya, lieu_personnalise: knownPlace.commune };
  }

  return { lieu_wilaya: fallbackCity || 'Alger', lieu_personnalise: '' };
}

function cleanSmartTitle(raw: string): string {
  let cleaned = raw
    .replace(/(اليوم|كل يوم|كل نهار|يوميا|يوميًا|غدوة|غدا|غداً)/g, ' ')
    .replace(/\b(chaque jour|tous les jours|tout les jours|koul youm|koul nhar)\b/gi, ' ')
    .replace(/(?:^|\s)(?:à|a)\s*\d{1,2}\s*[hH:]\s*\d{0,2}\b/gi, ' ')
    .replace(/\b\d{1,2}\s*[hH:]\s*\d{0,2}\b/gi, ' ')
    .replace(
      /\b(fais[- ]moi rappeler de|fais[- ]moi penser à|rappelle[- ]moi de|rappelle[- ]moi d'|pense à|lazem|khassni)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
    .trim();

  if (!cleaned) {
    cleaned = raw.trim().replace(/\s+/g, ' ');
  }
  if (!cleaned) return 'Note vocale enregistrée';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Analyseur local de secours (100% hors-ligne, Arabe + Darja + Français + routines quotidiennes).
 */
export function analyzeLocally(
  transcript: string,
  fallbackCity = 'Alger',
  targetDateIso?: string,
): ExtractedTaskPayload {
  const baseDate = targetDateIso || toIsoDate(new Date());
  const frequence = detectFrequence(transcript);
  const heure = detectHeure(transcript);
  const { date, jour_semaine } = detectDateAndJour(transcript, baseDate);
  const activite = detectActivite(transcript);
  const montant_dzd = detectMontantDzd(transcript);
  const { lieu_wilaya, lieu_personnalise } = detectLocation(transcript, fallbackCity);

  return {
    titre: cleanSmartTitle(transcript),
    jour_semaine,
    date,
    heure,
    lieu_wilaya,
    lieu_personnalise,
    activite,
    montant_dzd,
    frequence,
    date_debut: date,
    source: 'local',
  };
}

function sanitizeAiJson(
  rawObj: Record<string, unknown>,
  fallback: ExtractedTaskPayload,
): ExtractedTaskPayload {
  const titre =
    typeof rawObj.titre === 'string' && rawObj.titre.trim()
      ? rawObj.titre.trim()
      : fallback.titre;

  const jourRaw = typeof rawObj.jour_semaine === 'string' ? rawObj.jour_semaine.trim() : '';
  const jour_semaine: JourSemaine = JOURS_SEMAINE.includes(jourRaw as JourSemaine)
    ? (jourRaw as JourSemaine)
    : fallback.jour_semaine;

  const actRaw = typeof rawObj.activite === 'string' ? rawObj.activite.trim() : '';
  const activite: ActiviteType =
    actRaw === 'Achat' || actRaw === 'Tache' || actRaw === 'Rendez-vous'
      ? actRaw
      : fallback.activite;

  const lieu_wilaya =
    typeof rawObj.lieu_wilaya === 'string' && rawObj.lieu_wilaya.trim()
      ? rawObj.lieu_wilaya.trim()
      : fallback.lieu_wilaya;

  const lieu_personnalise =
    typeof rawObj.lieu_personnalise === 'string'
      ? rawObj.lieu_personnalise.trim()
      : fallback.lieu_personnalise;

  const montant_dzd =
    typeof rawObj.montant_dzd === 'number' && Number.isFinite(rawObj.montant_dzd)
      ? rawObj.montant_dzd
      : fallback.montant_dzd;

  const frequence: FrequenceTache =
    rawObj.frequence === 'quotidien' || fallback.frequence === 'quotidien'
      ? 'quotidien'
      : 'ponctuel';

  const heure =
    typeof rawObj.heure === 'string' && /^\d{1,2}:\d{2}$/.test(rawObj.heure.trim())
      ? rawObj.heure.trim().padStart(5, '0')
      : fallback.heure;

  return {
    titre,
    jour_semaine,
    date: fallback.date,
    heure,
    lieu_wilaya,
    lieu_personnalise,
    activite,
    montant_dzd,
    frequence,
    date_debut: fallback.date_debut,
    source: 'ai',
  };
}

/**
 * Routeur IA gratuit (OpenRouter Qwen/DeepSeek ou DeepSeek API) avec timeout strict 4s
 * et repli automatique sur l'analyseur local.
 */
export async function routeToAI(
  transcript: string,
  fallbackCity = 'Alger',
  isOnline = true,
  targetDateIso?: string,
): Promise<ExtractedTaskPayload> {
  const localFallback = analyzeLocally(transcript, fallbackCity, targetDateIso);
  const config = loadTechConfig();

  if (!isOnline || !config.apiKey.trim()) {
    return localFallback;
  }

  const endpoint =
    config.provider === 'deepseek'
      ? 'https://api.deepseek.com/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';

  const model =
    config.provider === 'deepseek'
      ? config.model || 'deepseek-chat'
      : config.model || 'openrouter/free';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    };
    if (config.provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://assistant-memoire.local';
      headers['X-Title'] = 'Assistant Memoire';
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 280,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Date du jour: ${toIsoDate(new Date())}. Ville actuelle: ${fallbackCity}. Transcription vocale: "${transcript}"`,
          },
        ],
      }),
    });

    if (!response.ok) {
      return localFallback;
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return localFallback;
    }

    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    return sanitizeAiJson(parsed, localFallback);
  } catch {
    return localFallback;
  } finally {
    clearTimeout(timer);
  }
}
