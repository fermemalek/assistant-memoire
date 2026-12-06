# LIAISON TECHNIQUE — Assistant Mémoire 2.0

**Autorité :** Maestro  
**Coordination :** Ingénieur ChatGPT  
**Exécution :** Antigravity IDE  
**Branche de développement exclusive :** `develop/maestro-2.0` (`main` protégée sur `130deee`)  
**Dernière mise à jour :** 06/12/2026

---

## 1. Décisions du Maestro

1. **Protection de `main` et des utilisateurs :** Aucune modification directe sur `main`, aucune Release officielle ni déploiement GitHub Pages avant validation complète.
2. **Séparation des APK expérimentaux :** Variante Android dédiée `experimental` (`applicationIdSuffix ".experimental"`, nom `Assistant Mémoire Exp`) installable en parallèle de l'application officielle sans désinstallation ni perte de données.
3. **Signature officielle persistante :** Préparation de `signingConfigs.release` via variables d'environnement / GitHub Secrets. **Aucune bascule de la signature officielle avant validation physique réelle de la restauration chiffrée.** Aucune clé privée dans le dépôt ni dans les rapports.
4. **Suppression du `08:30` imposé :** Une tâche sans horaire conserve une heure nulle ; `08:30` devient uniquement un rappel matinal groupé configurable.
5. **GPS autonome sans GSM :** Plugin natif Android léger `NativeGnssPlugin` (`LocationManager.GPS_PROVIDER`), sans dépendance Google Play Services, avec arrêt automatique borné pour préserver la batterie.
6. **Contraintes permanentes :** Zéro abonnement obligatoire, Offline-First, priorité batterie, préservation des données, aucun résultat de test inventé.

---

## 2. Journal des interventions & commits (`develop/maestro-2.0`)

| Commit | Auteur | Chantier | Détail |
|---|---|---|---|
| `976ef4c` | Ingénieur ChatGPT | Météo | Sécurisation initiale des données météorologiques |
| `40edbab` | Ingénieur ChatGPT | Météo | Correction interface météo |
| `2476038` | Antigravity IDE | Météo (Ordre 002) | Cache validé, anti-race-condition, 0 repli Alger, tests météo (`10/10`) |
| `b38bc7a` | Antigravity IDE | CI (Ordre 002) | Workflow isolé `.github/workflows/maestro-validation.yml` |
| `aa2a250` | Ingénieur ChatGPT | Alarmes | Conservation des alarmes en attente + `VISIBILITY_PRIVATE` |
| `cca35e9` | Antigravity IDE | Localisation (Ordre 003) | Suppression défaut Alger, états `gps`/`last_known`/`manual`/`unknown`, précision/ancienneté |
| `d93c304` | Antigravity IDE | Ordre 004 — Lot A | Restauration chiffrée transactionnelle + rollback + UI + flavor `.experimental` + SHA build + `test-backup.mjs` |
| `0c61779` | Antigravity IDE | Ordre 004 — Lot C | Suppression 08h30 imposé, parsing horaires FR/AR/Darja, section **En retard** vs **Prochain rappel**, `test-schedule-parsing.mjs` |
| `084cb53` | Antigravity IDE | Ordre 004 — Lot B | Préservation des alarmes valides, statuts `exact`/`approximate`/`failed`/`missed`, journal local durable, canal privé versionné v2 + `setPublicVersion`, `test-alarms.mjs` |
| `e33f271` | Antigravity IDE | Ordre 004 — Lot D | Plugin GNSS natif `NativeGnssPlugin.java` (`LocationManager.GPS_PROVIDER`, sans GMS, arrêt auto borné), intégré dans `geoRadarService.ts` |

---

## 3. Résultats CI GitHub Actions (`Maestro Validation`)

| Run ID | Commit | Statut | Artefact / Lien |
|---|---|---|---|
| `47621064699` | `b38bc7a` | SUCCESS | https://github.com/fermemalek/assistant-memoire/actions/runs/47621064699 |
| `47621232892` | `aa2a250` | SUCCESS | https://github.com/fermemalek/assistant-memoire/actions/runs/47621232892 |
| `47623251320` | `cca35e9` | SUCCESS | Artefact `15976905754` — https://github.com/fermemalek/assistant-memoire/actions/runs/47623251320 |
| *(à compléter après push)* | Lot 004 (`d93c304`..`e33f271`+) | En attente de run | Voir le rapport de liaison N° 004 |

---

## 4. Retours physiques du client

- **Alarmes (APK `cca35e9`) :**
  - Application fermée : alarme déclenchée.
  - Mode Ne pas déranger : alarme déclenchée.
  - Redémarrage sans arrêt préalable : notification reçue.
  - Arrêt avant redémarrage : aucune notification *(à clarifier : retrait des récents vs arrêt forcé Android ; l'arrêt forcé Android empêche nativement tout `BroadcastReceiver` tant que l'utilisateur ne rouvre pas l'app — restriction système respectée sans tentative de contournement).*
- **Capture réelle (06/12/2026) :**
  - Localisation Bouirat El Hedab OK après GSM ; carte météo lisible.
  - Version figée sur `v1.4.2` -> **corrigée** (`v2.0.0-exp+<sha>`).
  - À 08h29, Prochain rappel affichait 08h25 -> **corrigé** (section **En retard** dédiée).
  - Titre contenant 13h avec heure 08h25 + 08h30 imposé -> **corrigés** (parsing FR/AR/Darja renforcé, heure détectée affichée avant validation, 08h30 réservé au rappel matinal groupé optionnel).

---

## 5. Procédure de configuration GitHub Secrets (Signature Officielle Persistante)

> **Règle absolue :** Ne jamais committer le fichier `.jks`/`.keystore` ni aucun mot de passe dans Git ou dans un rapport. **Ne pas activer la bascule sur `build-apk.yml` avant validation physique de la restauration `.enc.json` par le client.**

1. **Génération locale hors dépôt** (sur un poste sécurisé avec JDK 17+) :
   ```bash
   keytool -genkeypair -v \
     -keystore assistant-memoire-release.jks \
     -keyalg RSA -keysize 2048 -validity 10000 \
     -alias assistant-memoire-release
   ```
   Conserver une copie chiffrée hors-ligne du keystore et de ses mots de passe.
2. **Encodage Base64 (sans retour à la ligne)** :
   ```bash
   base64 -w 0 assistant-memoire-release.jks > keystore.b64
   ```
3. **Ajout dans GitHub → Settings → Secrets and variables → Actions :**
   - `ANDROID_KEYSTORE_BASE64` : contenu de `keystore.b64`
   - `ANDROID_KEYSTORE_PASSWORD` : mot de passe du keystore
   - `ANDROID_KEY_ALIAS` : `assistant-memoire-release`
   - `ANDROID_KEY_PASSWORD` : mot de passe de la clé
4. **Activation ultérieure (après feu vert Maestro) :** Dans le workflow officiel uniquement, décoder le secret vers un fichier temporaire du runner (`ANDROID_KEYSTORE_PATH`), exécuter `./gradlew assembleOfficialRelease`, puis supprimer le fichier temporaire.

---

## 6. Problèmes ouverts & tests physiques restants

1. **Test physique de restauration chiffrée** (export `.enc.json` depuis l'app officielle -> import dans `Assistant Mémoire Exp` avec la clé papier).
2. **Test physique de mise à jour en place** entre deux builds successifs de `Assistant Mémoire Exp` (vérifier la conservation de SQLite + `localStorage` grâce au `versionCode` croissant — noter qu'en `assembleExperimentalDebug`, le certificat debug reste éphémère sur runner CI tant qu'un keystore expérimental dédié n'est pas également configuré en secret si l'on souhaite des mises à jour en place entre deux builds expérimentaux).
3. **Test physique GNSS en mode avion (extérieur, vue ciel dégagée)** avec `NativeGnssPlugin` (`LocationManager.GPS_PROVIDER`) + relevé réel de consommation batterie.
4. **Test physique écran verrouillé** du canal privé `assistant-memoire-alarms-v2` + `setPublicVersion`.
5. Clarifier le cas « arrêt avant redémarrage » (retrait des applications récentes vs « Forcer l'arrêt » système).

---

## 7. Responsable du prochain chantier

- **Ingénieur ChatGPT / Maestro :** Vérifier le run GitHub Actions du lot 004, transmettre l'APK `Assistant Mémoire Exp` au client pour les tests physiques (restauration `.enc.json`, mode avion GNSS, écran verrouillé v2, section En retard), puis décider du feu vert pour la configuration des GitHub Secrets de signature persistante.


## Liaison 008 — retour client et prochain lot
CI 47665204727 vérifiée : toutes étapes réussies, APK expérimental. SHA installé lors des captures non confirmé. Client signale dictée FR/darja non convertie même Wi-Fi, Alger initial, date non sélectionnable à la création, mention 08:30 par défaut, tâches dépassées non différenciées individuellement, format AM/PM. Audit ChatGPT : voiceService utilise Web Speech API, CreateModal ne propose pas de date et conserve libellé 08:30. Mission Antigravity : intégrer reconnaissance native Android avec diagnostic disponibilité/langue/erreurs, résultat final et validation directe, conservation audio si échec, tester FR/AR/darja et mode avion sans promettre disponibilité offline. Étudier capture audio et reconnaissance sans concurrence microphone. Ajouter date modifiable création, transmettre aux parcours texte et voix, heure facultative, contrôle 24h explicite indépendant locale, états retard individuels actualisés, supprimer toute localisation fictive et vérifier cache/migrations. Préserver acquis et tests alarmes, GNSS, restauration, météo. Un lot global puis CI et APK, rapport avec SHA. Aucun code applicatif modifié dans cette intervention ChatGPT. Main intacte.

### Livraison Ordre 008 (Antigravity IDE — 06/12/2026)
- **P0 Voix native Android :** Création de `NativeSpeechPlugin.java` (`android.speech.SpeechRecognizer`), déclaration `<queries>` `RecognitionService` (obligatoire Android 11+), enregistrement dans `MainActivity.java`. Zéro conflit micro : sur Android natif, la dictée utilise `NativeSpeech` seul sans `MediaRecorder` concurrent, attend `onResults` (timeout 5,5 s), diagnostique précisément chaque code d'erreur, affiche la transcription partielle en direct, ouvre automatiquement `VoiceConfirmModal` après analyse, et bascule/propose le **Mémo audio durable** (`file_audio`) en cas d'indisponibilité ou d'échec (jamais de transcription inventée). Sélecteur explicite `Français (FR)` / `العربية · الدارجة (DZ)`. PWA PC préservée.
  - *Étude moteur hors-ligne gratuit (si natif Android insuffisant en mode avion) :* **Vosk Android** (Apache 2.0, modèles légers ~40–50 Mo FR/AR) ou **Sherpa-ONNX** (Apache 2.0) — à n'intégrer que si le test terrain du `SpeechRecognizer` natif (avec packs hors-ligne Android) s'avère insuffisant, pour éviter d'alourdir l'APK de +50 Mo inutilement.
- **P1 Agenda & 24h :** `CreateModal.tsx` dispose désormais d'une date modifiable + raccourcis **Aujourd'hui / Demain / Dans 7 jours** transmis aux parcours texte et voix ; suppression du libellé « 08:30 par défaut » ; nouveau composant `TimeInput24h.tsx` strictement 24h (immunisé contre AM/PM WebView) appliqué à `CreateModal`, `TaskEditModal` et `VoiceConfirmModal` ; `HomeScreen.tsx` affiche un badge individuel par tâche (`Accomplie`, `En retard`, `À venir`, `Sans horaire`) actualisé à la minute pile et suspendu en arrière-plan (`visibilitychange`).
- **P1 Localisation :** Suppression du défaut résiduel `'Alger'` dans `TaskEditModal.tsx` et migration de la clé GPS de `assistant_memoire_last_gps_pos_v1` vers `v2` avec purge de `v1` pour éliminer tout `Alger` fantôme issu d'une version antérieure.
- **Validations locales exécutées :** `36/36` tests automatisés réussis (`test-weather` 10/10, `test-location` 8/8, `test-backup` 5/5, `test-schedule-parsing` 5/5, `test-alarms` 3/3, `test-voice-and-agenda` 5/5), `npm run typecheck` OK, `npm run build` OK (`376.92 kB` / gzip `108.21 kB`), `npx cap sync android` OK (`0.823s`).
- **Tests physiques restants :** Dictée native FR / arabe-darja en Wi-Fi et mode avion, sélection date/raccourcis + format 24h sur Android, vérification premier démarrage sur « Position inconnue » (vérifier le SHA affiché dans le badge `v2.0.0-exp+<sha>`), non-régression alarmes/redémarrage/météo/restauration.
- **Prochain responsable :** Ingénieur ChatGPT / Maestro (contrôle du run CI GitHub Actions et validation terrain de l'APK expérimental global).
