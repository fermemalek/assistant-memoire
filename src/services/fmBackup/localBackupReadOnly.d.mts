export type BackupSection = 'taches' | 'lieux' | 'remarques' | 'file_audio' | 'gps_targets' | 'web_fired_alarms';
export interface BackupInspection {
  format: 'FM_BACKUP_ENCRYPTED_V1' | 'FM_BACKUP_AM_ENCRYPTED_V1';
  appId: 'AM';
  schemaVersion: string;
  createdAt: string;
  counts: Record<BackupSection, number>;
  digest: string;
}
export function exportAMBackup(password: string, confirmation: string, consent: boolean): Promise<string>;
export function inspectAMBackup(text: string, password: string, consent: boolean): Promise<BackupInspection>;
/** Read-only candidate snapshot; not a restoration function. */
export function snapshotLocalBackup(): Promise<Record<BackupSection, unknown[]>>;
