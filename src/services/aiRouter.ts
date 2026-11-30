import { LIEUX_ALGERIE } from '../data/wilayas';
import {
  JOURS_SEMAINE,
  type ActiviteType,
  type JourSemaine,
} from '../types/models';
import { loadTechConfig } from './configService';

export interface ExtractedTaskPayload {
  titre: string;
  jour_semaine: JourSemaine;
  lieu_wilaya: string;
  lieu_personnalise: string;
  activite: ActiviteType;
  montant_dzd: number | null;
  source: 'ai' | 'local';
}

const AI_TIMEOUT_MS = 4000;

const SYSTEM_PROMPT = `Tu es l'assistant vocal quotidien d'un professionnel algérien ayant parfois des oublis ponctuels.
Tu comprends parfaitement le français, l'arabe algérien (darja) en alphabet latin ou arabe, et le mélange des deux (ex: "lazem nechri filtre à huile men Aïn Oussara ghedwa b 4500 DA", "rdv m3a l'ingénieur fi Djelfa", "khassni nchouf la pompe f Benhar").
Tu connais les 58 wilayas d'Algérie et leurs communes majeures (Benhar, Aïn Oussara, Djelfa, Alger, Oran, Tlemcen, Illizi, Ouargla, etc.).

Extrais UNE tâche structurée au format JSON STRICT uniquement (sans markdown, sans texte autour) :
{
  "titre": "Intitulé clair et concis en français",
  "jour_semaine": "Lun" | "Mar" | "Mer" | "Jeu" | "Ven" | "Sam" | "Dim",
  "lieu_wilaya": "Nom officiel d'une des 58 wilayas d'Algérie",
  "lieu_personnalise": "Commune, quartier ou site précis (ex: Benhar, Aïn Oussara, Chambre Froide) ou chaîne vide",
  "activite": "Achat" | "Tache" | "Rendez-vous",
  "montant_dzd": number ou null
}`;

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getCurrentJourSemaine(offsetDays = 0): JourSemaine {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  // JS getDay(): 0 = Dim, 1 = Lun ... 6 = Sam
  const map: JourSemaine[] = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  return map[date.getDay()];
}

function detectJour(text: string): JourSemaine {
  const norm = normalizeText(text);
  if (/\b(demain|ghedwa|ghodwa|غدوة|غدا)\b/.test(norm)) {
    return getCurrentJourSemaine(1);
  }
  if (/\b(aujourd'hui|aujourdhui|lyoum|el youm|اليوم)\b/.test(norm)) {
    return getCurrentJourSemaine(0);
  }
  const dayPatterns: Array<[RegExp, JourSemaine]> = [
    [/\b(lundi|lun|tnin|ethnin|الإثنين)\b/, 'Lun'],
    [/\b(mardi|mar|tlata|ethlata|الثلاثاء)\b/, 'Mar'],
    [/\b(mercredi|mer|larbaa|arbaa|الأربعاء)\b/, 'Mer'],
    [/\b(jeudi|jeu|khmis|khemis|الخميس)\b/, 'Jeu'],
    [/\b(vendredi|ven|djema|jemaa|الجمعة)\b/, 'Ven'],
    [/\b(samedi|sam|sebt|السبت)\b/, 'Sam'],
    [/\b(dimanche|dim|had|ahad|الأحد)\b/, 'Dim'],
  ];
  for (const [regex, jour] of dayPatterns) {
    if (regex.test(norm)) return jour;
  }
  return getCurrentJourSemaine(0);
}

function detectActivite(text: string): ActiviteType {
  const norm = normalizeText(text);
  if (
    /\b(achat|acheter|achete|commande|commander|nechri|chri|achri|jib|njib|filtre|piece|pieces|carburant|mazout|engrais|aliment|شراء|نشري|شري)\b/.test(
      norm,
    )
  ) {
    return 'Achat';
  }
  if (
    /\b(rdv|rendez-vous|rendez vous|reunion|visite|voir|rencontrer|appeler|appel|maw3id|mawid|nchouf|nlaga|موعد|اجتماع)\b/.test(
      norm,
    )
  ) {
    return 'Rendez-vous';
  }
  return 'Tache';
}

function detectMontantDzd(text: string): number | null {
  const norm = normalizeText(text);
  // Ex: "4500 DA", "12 000 DZD", "3500 dinars"
  const directMatch = norm.match(/(\d[\d\s]{1,9})\s*(da|dzd|dinar|dinars)\b/);
  if (directMatch) {
    const val = Number(directMatch[1].replace(/\s+/g, ''));
    if (Number.isFinite(val) && val > 0) return val;
  }
  // Ex darja: "50 alf" -> 500 DZD (50 000 centimes = 500 DA) ou "2000"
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

  // Priorité aux communes / localités spécifiques (ex: Benhar, Aïn Oussara)
  const communes = LIEUX_ALGERIE.filter((l) => l.type === 'commune');
  for (const commune of communes) {
    if (norm.includes(normalizeText(commune.nom))) {
      return {
        lieu_wilaya: commune.wilaya_parent ?? commune.nom,
        lieu_personnalise: commune.nom,
      };
    }
  }

  // Ensuite les 58 wilayas
  const wilayas = LIEUX_ALGERIE.filter((l) => l.type === 'wilaya');
  for (const w of wilayas) {
    if (norm.includes(normalizeText(w.nom))) {
      return {
        lieu_wilaya: w.nom,
        lieu_personnalise: '',
      };
    }
  }

  // Fallback sur la ville courante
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

  return { lieu_wilaya: fallbackCity || 'Alger', lieu_personnalise: '' };
}

function cleanTitle(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return 'Note vocale enregistrée';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Analyseur local de secours (100% hors-ligne, Français + Darja + 58 wilayas).
 */
export function analyzeLocally(
  transcript: string,
  fallbackCity = 'Alger',
): ExtractedTaskPayload {
  const activite = detectActivite(transcript);
  const jour_semaine = detectJour(transcript);
  const montant_dzd = detectMontantDzd(transcript);
  const { lieu_wilaya, lieu_personnalise } = detectLocation(transcript, fallbackCity);

  return {
    titre: cleanTitle(transcript),
    jour_semaine,
    lieu_wilaya,
    lieu_personnalise,
    activite,
    montant_dzd,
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

  return {
    titre,
    jour_semaine,
    lieu_wilaya,
    lieu_personnalise,
    activite,
    montant_dzd,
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
): Promise<ExtractedTaskPayload> {
  const localFallback = analyzeLocally(transcript, fallbackCity);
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
      : config.model || 'qwen/qwen-2.5-72b-instruct:free';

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
        max_tokens: 260,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: `Ville actuelle: ${fallbackCity}. Transcription vocale: "${transcript}"`,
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
    // Timeout 4s dépassé ou réseau fantôme -> repli local immédiat sans bloquer l'utilisateur
    return localFallback;
  } finally {
    clearTimeout(timer);
  }
}
