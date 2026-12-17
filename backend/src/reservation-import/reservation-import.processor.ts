import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { RESERVATION_IMPORT_QUEUE } from "../queues/queue.constants";
import { ReservationImportService } from "./reservation-import.service";

@Processor(RESERVATION_IMPORT_QUEUE, {
  concurrency: 1,
  /** Jobs grandes (milhares de reservas) ultrapassam o lock padrão (~30s) e paravam ~1000 itens. */
  lockDuration: 30 * 60 * 1000,
  stalledInterval: 60 * 1000,
  maxStalledCount: 5,
})
export class ReservationImportProcessor extends WorkerHost {
  private readonly logger = new Logger(ReservationImportProcessor.name);

  constructor(private readonly service: ReservationImportService) {
    super();
  }

  async process(job: Job<{ jobId: string }>) {
    if (job.name === "import.run") {
      this.logger.log(`Processing reservation import job ${job.data.jobId}`);
      return this.service.processJob(job.data.jobId, job);
    }
    throw new Error(`Unsupported reservation-import job: ${job.name}`);
  }
}
