import { JOURS_SEMAINE, type JourSemaine, type Tache } from '../types/models';

export const JOURS_COMPLETS: Record<JourSemaine, string> = {
  Lun: 'Lundi',
  Mar: 'Mardi',
  Mer: 'Mercredi',
  Jeu: 'Jeudi',
  Ven: 'Vendredi',
  Sam: 'Samedi',
  Dim: 'Dimanche',
};

export const MOIS_FR = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
];

/** Formate une Date locale en YYYY-MM-DD sans décalage UTC. */
export function toIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

/** Index de jour Lundi = 0 .. Dimanche = 6 via (getDay() + 6) % 7. */
export function getMondayFirstDayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

export function getJourSemaineFromDate(date: Date = new Date()): JourSemaine {
  return JOURS_SEMAINE[getMondayFirstDayIndex(date)];
}

export function getJourSemaineFromIso(isoDate: string): JourSemaine {
  return getJourSemaineFromDate(parseIsoDate(isoDate));
}

export function addDays(date: Date, delta: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta, 12, 0, 0);
  return d;
}

export function addDaysIso(isoDate: string, delta: number): string {
  return toIsoDate(addDays(parseIsoDate(isoDate), delta));
}

export function formatFrenchFullDate(date: Date): string {
  const jour = JOURS_COMPLETS[getJourSemaineFromDate(date)];
  const mois = MOIS_FR[date.getMonth()];
  return `${jour} ${date.getDate()} ${mois} ${date.getFullYear()}`;
}

export function formatFrenchShortDate(isoDate: string): string {
  const d = parseIsoDate(isoDate);
  const jour = JOURS_COMPLETS[getJourSemaineFromDate(d)];
  const mois = MOIS_FR[d.getMonth()];
  return `${jour} ${d.getDate()} ${mois}`;
}

export function getRelativeDayLabel(isoDate: string): 'Aujourd’hui' | 'Demain' | null {
  const today = toIsoDate(new Date());
  if (isoDate === today) return 'Aujourd’hui';
  if (isoDate === addDaysIso(today, 1)) return 'Demain';
  return null;
}

/** Retourne les 7 jours (Lun..Dim) de la semaine contenant `reference`. */
export function getWeekDates(reference: Date = new Date()): Date[] {
  const mondayOffset = getMondayFirstDayIndex(reference);
  const monday = addDays(reference, -mondayOffset);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** Retourne la grille mensuelle (Lundi en première colonne) avec cases vides `null`. */
export function getMonthGrid(year: number, monthIndex0: number): Array<Date | null> {
  const firstDay = new Date(year, monthIndex0, 1, 12, 0, 0);
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const leadingBlanks = getMondayFirstDayIndex(firstDay);
  const cells: Array<Date | null> = [];

  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(year, monthIndex0, day, 12, 0, 0));
  }
  return cells;
}

/** Retourne le dernier jour du mois (YYYY-MM-DD) pour une date donnée. */
export function getEndOfMonthIso(isoDate: string): string {
  const d = parseIsoDate(isoDate);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12, 0, 0);
  return toIsoDate(lastDay);
}

/** Indique si une tâche ponctuelle ou une routine quotidienne est active à la date `isoDate`. */
export function isTaskActiveOnDate(tache: Tache, isoDate: string): boolean {
  if (tache.frequence === 'quotidien') {
    const start = tache.date_debut || tache.date;
    const end = tache.date_fin || getEndOfMonthIso(start);
    return isoDate >= start && isoDate <= end;
  }
  return tache.date === isoDate;
}

/** Indique si une tâche ou routine est cochée/validée pour la date `isoDate`. */
export function isTaskDoneOnDate(tache: Tache, isoDate: string): boolean {
  if (tache.frequence === 'quotidien') {
    return (tache.validations_dates ?? []).includes(isoDate);
  }
  return tache.statut === 'fait';
}

/** Formate strictement une heure valide en 24h ('HH:MM'), ou retourne '' si absente/invalide. */
export function formatTime24h(heure?: string): string {
  const mins = parseExplicitTimeMinutes(heure);
  if (mins === null) return '';
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export type TaskTemporalStatus = 'done' | 'overdue' | 'upcoming' | 'untimed';

/** Détermine l'état temporel individuel d'une tâche pour la date du jour. */
export function getTaskTemporalStatus(
  task: Tache,
  todayIso: string,
  nowDate: Date = new Date(),
): TaskTemporalStatus {
  if (isTaskDoneOnDate(task, todayIso)) return 'done';
  const mins = parseExplicitTimeMinutes(task.heure);
  if (mins === null) return 'untimed';
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  return mins < nowMinutes ? 'overdue' : 'upcoming';
}

/** Retourne les minutes depuis minuit pour une heure explicite valide ('08:25', '13h', '7h30'), ou null si sans horaire. */
export function parseExplicitTimeMinutes(heure?: string): number | null {
  if (!heure || !heure.trim()) return null;
  const match = heure.trim().match(/^(\d{1,2})\s*[h:]\s*(\d{0,2})$/i);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = match[2] ? Number(match[2]) : 0;
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

/**
 * Sépare les tâches non accomplies d'aujourd'hui en :
 * - overdueTasks : rappels horaires dont l'heure est strictement dépassée
 * - upcomingTasks : rappels horaires à venir (>= heure actuelle) puis tâches sans horaire
 * Garantit qu'un rappel dépassé n'est jamais présenté comme « Prochain rappel ».
 */
export function partitionTodayTasks(
  todayTasks: Tache[],
  todayIso: string,
  nowDate: Date = new Date(),
): {
  overdueTasks: Tache[];
  nextTask: Tache | null;
} {
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const pending = todayTasks.filter((t) => !isTaskDoneOnDate(t, todayIso));

  const overdueTasks: Tache[] = [];
  const upcomingTimed: Tache[] = [];
  const untimed: Tache[] = [];

  for (const task of pending) {
    const mins = parseExplicitTimeMinutes(task.heure);
    if (mins === null) {
      untimed.push(task);
    } else if (mins < nowMinutes) {
      overdueTasks.push(task);
    } else {
      upcomingTimed.push(task);
    }
  }

  const nextTask = upcomingTimed[0] ?? untimed[0] ?? null;
  return { overdueTasks, nextTask };
}

/** Normalise une heure ('7h', '07h30', '7:00') en 'HH:MM' pour tri fiable. */
export function normalizeHeureForSort(heure?: string): string {
  if (!heure) return '99:99';
  const match = heure.trim().match(/^(\d{1,2})[h:](\d{0,2})$/i);
  if (!match) return '99:99';
  const hh = match[1].padStart(2, '0');
  const mm = (match[2] || '00').padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatHourFromIsoTimestamp(isoTs: string): string {
  try {
    const d = new Date(isoTs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '--:--';
  }
}

/** Teinte douce du fond adaptée au moment de la journée (plein soleil respecté). */
export function getDaylightTintClass(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'from-[#FBF9F2] via-[#F7F7F5] to-[#F7F7F5]'; // Matin doux
  if (hour >= 12 && hour < 18) return 'from-[#F7F7F5] via-[#F7F7F5] to-[#F4F6F8]'; // Plein jour
  return 'from-[#F3F5F8] via-[#F7F7F5] to-[#F7F7F5]'; // Soirée calme
}
