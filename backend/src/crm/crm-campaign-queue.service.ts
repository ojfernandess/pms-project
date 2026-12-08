import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, OnModuleInit } from "@nestjs/common";
import { Queue } from "bullmq";
import { CRM_QUEUE } from "../queues/queue.constants";

/** BullMQ rejects custom job IDs containing `:`. */
function crmQueueJobId(...parts: string[]): string {
  return parts.map((p) => p.replace(/:/g, "_")).join("_");
}

@Injectable()
export class CrmCampaignQueueService implements OnModuleInit {
  constructor(@InjectQueue(CRM_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // Drena outbox residual a cada minuto (motor/staff já processam na hora via enqueue)
    await this.queue.upsertJobScheduler(
      "crm-outbox-drain",
      { pattern: "* * * * *" },
      { name: "outbox.drain", data: {} },
    );
  }

  enqueueSendCampaign(campaignId: string) {
    return this.queue.add(
      "campaign.send",
      { campaignId, requestedAt: new Date().toISOString() },
      {
        jobId: crmQueueJobId("crm-campaign-send", campaignId, String(Date.now())),
        removeOnComplete: 100,
        removeOnFail: 200,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      },
    );
  }

  enqueueAutomationRun(runId: string) {
    return this.queue.add(
      "automation.run",
      { runId, requestedAt: new Date().toISOString() },
      {
        jobId: crmQueueJobId("crm-automation-run", runId),
        removeOnComplete: 100,
        removeOnFail: 200,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      },
    );
  }
}
