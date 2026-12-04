export type JourSemaine = 'Lun' | 'Mar' | 'Mer' | 'Jeu' | 'Ven' | 'Sam' | 'Dim';

export const JOURS_SEMAINE: JourSemaine[] = [
  'Lun',
  'Mar',
  'Mer',
  'Jeu',
  'Ven',
  'Sam',
  'Dim',
];

export type ActiviteType = 'Achat' | 'Tache' | 'Rendez-vous';

export const ACTIVITES: ActiviteType[] = ['Achat', 'Tache', 'Rendez-vous'];

export type StatutTache = 'a_faire' | 'fait' | 'reporte';

export type FrequenceTache = 'ponctuel' | 'quotidien';

export interface Tache {
  id: string;
  titre: string;
  jour_semaine: JourSemaine;
  date: string; // YYYY-MM-DD (local)
  heure?: string; // e.g. '07:00', '18:00'
  lieu_wilaya: string;
  lieu_personnalise: string;
  activite: ActiviteType;
  statut: StatutTache;
  montant_dzd?: number | null;
  frequence?: FrequenceTache;
  date_debut?: string; // YYYY-MM-DD pour les routines quotidiennes
  date_fin?: string; // YYYY-MM-DD (fin du mois en cours par défaut)
  validations_dates?: string[]; // Dates YYYY-MM-DD validées pour les routines
}

export interface Lieu {
  id: string;
  code_wilaya: string; // '01' .. '58'
  nom: string;
  type: 'wilaya' | 'commune';
  wilaya_parent?: string;
  latitude: number;
  longitude: number;
}

export type StatutAudio = 'en_attente' | 'traite' | 'erreur';

export interface FileAudio {
  id: string;
  tache_id?: string | null;
  chemin_fichier: string;
  donnees_base64?: string | null;
  mime_type?: string | null;
  transcription?: string | null;
  duree_ms: number;
  statut: StatutAudio;
  cree_le: string; // ISO string
}

export type AppScreen =
  | 'accueil'
  | 'semaine'
  | 'mois'
  | 'jour'
  | 'planning'
  | 'bilan'
  | 'remarques';

/** Note libre (sans date ni heure obligatoire), distincte de l'agenda des tâches. */
export interface Remarque {
  id: string;
  texte: string;
  cree_le: string; // ISO string
  modifie_le: string; // ISO string
}

export type PlanningFilterMode = 'Jour' | 'Endroit' | 'Activité';

export type StorageEngine = 'sqlite' | 'indexeddb' | 'localstorage';
