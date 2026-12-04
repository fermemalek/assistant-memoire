export const DB_NAME = 'assistant_memoire_db';

export const CREATE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS taches (
  id TEXT PRIMARY KEY NOT NULL,
  titre TEXT NOT NULL,
  jour_semaine TEXT NOT NULL CHECK(jour_semaine IN ('Lun','Mar','Mer','Jeu','Ven','Sam','Dim')),
  date TEXT NOT NULL,
  heure TEXT,
  lieu_wilaya TEXT NOT NULL,
  lieu_personnalise TEXT NOT NULL DEFAULT '',
  activite TEXT NOT NULL CHECK(activite IN ('Achat','Tache','Rendez-vous')),
  statut TEXT NOT NULL CHECK(statut IN ('a_faire','fait','reporte')),
  montant_dzd REAL,
  frequence TEXT NOT NULL DEFAULT 'ponctuel',
  date_debut TEXT,
  date_fin TEXT,
  validations_dates TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS lieux (
  id TEXT PRIMARY KEY NOT NULL,
  code_wilaya TEXT NOT NULL,
  nom TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('wilaya','commune')),
  wilaya_parent TEXT,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS remarques (
  id TEXT PRIMARY KEY NOT NULL,
  texte TEXT NOT NULL,
  cree_le TEXT NOT NULL,
  modifie_le TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_audio (
  id TEXT PRIMARY KEY NOT NULL,
  tache_id TEXT,
  chemin_fichier TEXT NOT NULL,
  donnees_base64 TEXT,
  mime_type TEXT,
  transcription TEXT,
  duree_ms INTEGER NOT NULL DEFAULT 0,
  statut TEXT NOT NULL CHECK(statut IN ('en_attente','traite','erreur')),
  cree_le TEXT NOT NULL
);
`;
