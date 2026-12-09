import { Injectable, Logger, Optional } from "@nestjs/common";
import { reservation_status, room_status } from "@prisma/client";
import {
  dateOnlyToYmd,
  localEstablishmentParts,
  timeColumnToMinutes,
} from "../lib/establishment-local-time";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { CrmService } from "../crm/crm.service";

@Injectable()
export class AutoCheckoutService {
  private readonly logger = new Logger(AutoCheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crm: CrmService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  async run(establishmentId?: string) {
    const hotels = await this.prisma.hotel_settings.findMany({
      where: {
        auto_checkout_enabled: true,
        establishment_id: { not: null },
        ...(establishmentId ? { establishment_id: establishmentId } : {}),
      },
      select: {
        establishment_id: true,
        auto_checkout_time: true,
        checkout_time: true,
        timezone: true,
      },
    });

    if (!hotels.length) {
      return {
        status: 200,
        body: { success: true, processed: 0, message: "Nenhum estabelecimento com check-out automático ativo." },
      };
    }

    let processed = 0;
    let skipped = 0;
    const errors: Array<{ reservation_id: string; error: string }> = [];

    for (const hotel of hotels) {
      const estId = hotel.establishment_id;
      if (!estId) continue;

      const tz = hotel.timezone || "America/Sao_Paulo";
      const local = localEstablishmentParts(tz);
      const autoMinutes =
        timeColumnToMinutes(hotel.auto_checkout_time) ??
        timeColumnToMinutes(hotel.checkout_time) ??
        12 * 60;
      const defaultHotelCheckout =
        timeColumnToMinutes(hotel.checkout_time) ?? 12 * 60;

      const candidates = await this.prisma.reservations.findMany({
        where: {
          establishment_id: estId,
          status: reservation_status.checkedin,
          auto_checkout_disabled: false,
          room_id: { not: null },
          checkout_date: { lte: new Date(`${local.dateYmd}T00:00:00.000Z`) },
        },
        select: {
          id: true,
          establishment_id: true,
          room_id: true,
          checkout_date: true,
          checkout_time: true,
          reservation_code: true,
          client_id: true,
          guest_id: true,
        },
      });

      for (const res of candidates) {
        const checkoutYmd = dateOnlyToYmd(res.checkout_date);
        if (checkoutYmd > local.dateYmd) {
          skipped += 1;
          continue;
        }

        const resCheckoutMinutes =
          timeColumnToMinutes(res.checkout_time) ?? defaultHotelCheckout;
        const cutoffMinutes = Math.max(autoMinutes, resCheckoutMinutes);

        if (checkoutYmd === local.dateYmd && local.minutesOfDay < cutoffMinutes) {
          skipped += 1;
          continue;
        }

        try {
          await this.checkOutReservation(res.id, res.room_id!, res.establishment_id!);
          processed += 1;
          this.logger.log(
            `Check-out automático reserva ${res.reservation_code ?? res.id} (${estId})`,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push({ reservation_id: res.id, error: message });
          this.logger.warn(`Falha check-out automático ${res.id}: ${message}`);
        }
      }
    }

    return {
      status: 200,
      body: {
        success: errors.length === 0,
        processed,
        skipped,
        errors: errors.length ? errors : undefined,
      },
    };
  }

  private async checkOutReservation(reservationId: string, roomId: string, establishmentId: string) {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.reservations.findUnique({
        where: { id: reservationId },
        select: { status: true, auto_checkout_disabled: true, room_id: true },
      });
      if (!current || current.status !== reservation_status.checkedin || current.auto_checkout_disabled) {
        return;
      }

      await tx.reservations.update({
        where: { id: reservationId },
        data: { status: reservation_status.checkedout },
      });

      const rid = current.room_id ?? roomId;
      if (rid) {
        await tx.rooms.update({
          where: { id: rid },
          data: { status: room_status.cleaning },
        });
      }
    });

    this.realtime?.publish({
      table: "reservations",
      event: "UPDATE",
      row: { id: reservationId, establishment_id: establishmentId, status: reservation_status.checkedout, room_id: roomId },
    });
    this.realtime?.publish({
      table: "rooms",
      event: "UPDATE",
      row: { id: roomId, establishment_id: establishmentId, status: room_status.cleaning },
    });

    const row = await this.prisma.reservations.findUnique({
      where: { id: reservationId },
      select: {
        id: true,
        establishment_id: true,
        reservation_code: true,
        client_id: true,
        guest_id: true,
      },
    });

    if (row?.establishment_id) {
      try {
        await this.crm.enqueueOutbox({
          establishmentId: row.establishment_id,
          eventType: "booking.checked_out",
          idempotencyKey: `booking.checked_out:${row.id}`,
          payload: {
            reservation_id: row.id,
            reservation_code: row.reservation_code,
            client_id: row.client_id || row.guest_id || null,
            source: "auto_checkout",
          },
        });
      } catch (crmError) {
        this.logger.warn(`CRM outbox check-out automático ${row.id}: ${crmError}`);
      }
    }
  }
}