import type { CSSProperties } from "react";

export type ReservationGridPosition = {
  startIndex: number;
  duration: number;
  isVisible: boolean;
  visualExtension?: number;
};

/** Pré-calcula posições visíveis por quarto para evitar recomputar a cada render. */
export function buildReservationPositionMaps(
  reservationsByRoom: Record<string, unknown[]>,
  computePosition: (reservation: unknown, roomReservations: unknown[]) => ReservationGridPosition,
): {
  positionsByRoom: Map<string, Map<string, ReservationGridPosition>>;
  visibleByRoom: Record<string, unknown[]>;
} {
  const positionsByRoom = new Map<string, Map<string, ReservationGridPosition>>();
  const visibleByRoom: Record<string, unknown[]> = {};

  for (const [roomId, list] of Object.entries(reservationsByRoom)) {
    const inner = new Map<string, ReservationGridPosition>();
    const visible: unknown[] = [];
    for (const reservation of list) {
      const row = reservation as { id?: string };
      if (!row?.id) continue;
      const pos = computePosition(reservation, list);
      inner.set(row.id, pos);
      if (pos.isVisible) visible.push(reservation);
    }
    positionsByRoom.set(roomId, inner);
    visibleByRoom[roomId] = visible;
  }

  return { positionsByRoom, visibleByRoom };
}

export function getCachedRoomReservationPosition(
  positionsByRoom: Map<string, Map<string, ReservationGridPosition>>,
  roomId: string,
  reservationId: string,
  fallback: () => ReservationGridPosition,
): ReservationGridPosition {
  const pos = positionsByRoom.get(roomId)?.get(reservationId);
  return pos ?? fallback();
}

/** Estilo para content-visibility: menos trabalho de layout/paint fora da viewport. */
export const MAP_GRID_ROW_CONTENT_VISIBILITY_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 40px",
};