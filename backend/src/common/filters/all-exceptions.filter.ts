import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { applyCorsHeadersIfAllowed, type CorsPolicy } from "../../config/cors-options";

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    private readonly corsPolicy?: CorsPolicy,
    private readonly extraCorsOrigin?: (origin: string) => boolean,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== "http") {
      this.logger.error(this.describe(exception));
      return;
    }

    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<Request>();
    if (this.corsPolicy) {
      applyCorsHeadersIfAllowed(request, response, this.corsPolicy, this.extraCorsOrigin);
    }
    if (isClientDisconnected(exception, request)) {
      if (!response.headersSent && !response.writableEnded) {
        response.status(HttpStatus.BAD_REQUEST).end();
      }
      return;
    }

    const payloadTooLarge = isPayloadTooLarge(exception);
    const status = resolveHttpStatus(exception, payloadTooLarge);

    const body = exception instanceof HttpException ? exception.getResponse() : null;
    let message: string | string[] =
      typeof body === "string"
        ? body
        : body && typeof body === "object" && "message" in body
          ? (body as { message: string | string[] }).message
          : "Internal server error";

    if (payloadTooLarge) {
      const limit = process.env.PMS_JSON_BODY_LIMIT?.trim() || "50mb";
      message = `Corpo da requisição excede o limite (${limit}). Reduza o JSON ou aumente PMS_JSON_BODY_LIMIT no backend.`;
    }

    if (status >= 500) {
      this.logger.error(this.describe(exception));
    } else if (payloadTooLarge) {
      this.logger.warn(`Payload too large: ${request.method} ${request.path}`);
    }

    response.status(status).json({
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
    });
  }

  private describe(exception: unknown): string {
    return exception instanceof Error ? (exception.stack ?? exception.message) : String(exception);
  }
}

function isClientDisconnected(exception: unknown, request: Request): boolean {
  if (!exception || typeof exception !== "object") return false;
  const err = exception as { type?: string; message?: string; code?: string };
  if (err.type === "request.aborted") return true;
  if (err.code === "ECONNRESET" || err.code === "EPIPE") return true;
  const msg = typeof err.message === "string" ? err.message.toLowerCase() : "";
  if (msg.includes("request aborted") || msg.includes("socket hang up")) return true;
  if ((request as Request & { aborted?: boolean }).aborted) return true;
  return false;
}

function resolveHttpStatus(exception: unknown, payloadTooLarge: boolean): number {
  if (payloadTooLarge) return HttpStatus.PAYLOAD_TOO_LARGE;
  if (exception instanceof HttpException) return exception.getStatus();
  if (exception && typeof exception === "object") {
    const err = exception as { status?: number; statusCode?: number };
    const code = err.status ?? err.statusCode;
    if (typeof code === "number" && code >= 400 && code < 600) return code;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}

function isPayloadTooLarge(exception: unknown): boolean {
  if (!exception || typeof exception !== "object") return false;
  const err = exception as { type?: string; status?: number; statusCode?: number; name?: string };
  if (err.type === "entity.too.large") return true;
  if (err.status === 413 || err.statusCode === 413) return true;
  if (err.name === "PayloadTooLargeError") return true;
  return false;
}
