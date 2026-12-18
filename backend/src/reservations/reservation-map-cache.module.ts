import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { ReservationMapCacheService } from "./reservation-map-cache.service";

@Module({
  imports: [PrismaModule],
  providers: [ReservationMapCacheService],
  exports: [ReservationMapCacheService],
})
export class ReservationMapCacheModule {}