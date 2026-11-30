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

export interface Tache {
  id: string;
  titre: string;
  jour_semaine: JourSemaine;
  date: string; // YYYY-MM-DD
  heure?: string; // e.g. '18h00'
  lieu_wilaya: string;
  lieu_personnalise: string;
  activite: ActiviteType;
  statut: StatutTache;
  montant_dzd?: number | null;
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

export type AppScreen = 'accueil' | 'planning' | 'bilan';

export type PlanningFilterMode = 'Jour' | 'Endroit' | 'Activité';

export type StorageEngine = 'sqlite' | 'indexeddb' | 'localstorage';
