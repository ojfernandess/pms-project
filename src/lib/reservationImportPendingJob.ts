const STORAGE_KEY = "pms_reservation_import_pending";

export type PendingReservationImportJob = {
  establishmentId: string;
  jobId: string;
  startedAt: string;
};

export function setPendingReservationImportJob(establishmentId: string, jobId: string) {
  const payload: PendingReservationImportJob = {
    establishmentId,
    jobId,
    startedAt: new Date().toISOString(),
  };
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export function peekPendingReservationImportJob(
  establishmentId?: string | null,
): PendingReservationImportJob | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingReservationImportJob;
    if (!parsed?.jobId || !parsed?.establishmentId) return null;
    if (establishmentId && parsed.establishmentId !== establishmentId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingReservationImportJob() {
  sessionStorage.removeItem(STORAGE_KEY);
}