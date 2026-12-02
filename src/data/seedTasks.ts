import type { Tache } from '../types/models';
import { addDaysIso, getJourSemaineFromIso, toIsoDate } from '../utils/dates';

export function buildSeedTaches(): Tache[] {
  const today = toIsoDate(new Date());
  const tomorrow = addDaysIso(today, 1);
  const inTwoDays = addDaysIso(today, 2);

  return [
    {
      id: 't-1',
      titre: 'Enregistrement des températures (Chambre Froide)',
      jour_semaine: getJourSemaineFromIso(today),
      date: today,
      heure: '08:30',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Benhar',
      activite: 'Tache',
      statut: 'fait',
      montant_dzd: null,
      frequence: 'ponctuel',
    },
    {
      id: 't-2',
      titre: "Planification de l'irrigation des parcelles",
      jour_semaine: getJourSemaineFromIso(today),
      date: today,
      heure: '10:00',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Aïn Oussara',
      activite: 'Tache',
      statut: 'fait',
      montant_dzd: null,
      frequence: 'ponctuel',
    },
    {
      id: 't-3',
      titre: 'Entretien de la génératrice et du tableau EMKO',
      jour_semaine: getJourSemaineFromIso(today),
      date: today,
      heure: '16:30',
      lieu_wilaya: 'Djelfa',
      lieu_personnalise: 'Aïn Oussara',
      activite: 'Tache',
      statut: 'a_faire',
      montant_dzd: 18500,
      frequence: 'ponctuel',
    },
    {
      id: 't-4',
      titre: "Réunion avec l'équipe",
      jour_semaine: getJourSemaineFromIso(today),
      date: today,
      heure: '18:00',
      lieu_wilaya: 'Alger',
      lieu_personnalise: 'Bureau central',
      activite: 'Rendez-vous',
      statut: 'a_faire',
      montant_dzd: null,
      frequence: 'ponctuel',
    },
    {
      id: 't-5',
      titre: 'Évaluation des besoins',
      jour_semaine: getJourSemaineFromIso(tomorrow),
      date: tomorrow,
      heure: '09:30',
      lieu_wilaya: 'Oran',
      lieu_personnalise: 'Dépôt Ouest',
      activite: 'Achat',
      statut: 'a_faire',
      montant_dzd: 45000,
      frequence: 'ponctuel',
    },
    {
      id: 't-6',
      titre: 'Commande pièces de rechange pompe',
      jour_semaine: getJourSemaineFromIso(inTwoDays),
      date: inTwoDays,
      heure: '15:00',
      lieu_wilaya: 'Ouargla',
      lieu_personnalise: 'Zone industrielle',
      activite: 'Achat',
      statut: 'a_faire',
      montant_dzd: 32000,
      frequence: 'ponctuel',
    },
  ];
}

export const SEED_TACHES: Tache[] = buildSeedTaches();
