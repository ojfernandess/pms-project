import { HttpException, HttpStatus } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";
import { AllExceptionsFilter } from "./all-exceptions.filter";

describe("AllExceptionsFilter", () => {
  const buildHost = (request: Record<string, unknown> = {}, response: Record<string, unknown> = {}) => {
    const json = jest.fn();
    const end = jest.fn();
    const status = jest.fn().mockReturnValue({ json, end });
    const res = {
      headersSent: false,
      writableEnded: false,
      status,
      ...response,
    };
    const req = { method: "POST", path: "/test", ...request };
    return {
      host: {
        getType: () => "http",
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => res,
        }),
      } as unknown as ArgumentsHost,
      status,
      json,
      end,
    };
  };

  it("returns the HTTP status without leaking the stack", () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = buildHost();

    filter.catch(new HttpException("nope", HttpStatus.BAD_REQUEST), host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400, message: "nope" }),
    );
    expect(JSON.stringify(json.mock.calls[0][0])).not.toContain("stack");
  });

  it("ignores client-aborted body parse errors without JSON body", () => {
    const filter = new AllExceptionsFilter();
    const { host, status, end, json } = buildHost();
    const aborted = Object.assign(new Error("request aborted"), {
      name: "BadRequestError",
      status: 400,
      statusCode: 400,
      type: "request.aborted",
    });

    filter.catch(aborted, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(end).toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it("maps express body-parser 400 errors without treating them as 500", () => {
    const filter = new AllExceptionsFilter();
    const { host, status, json } = buildHost();
    const parseError = Object.assign(new Error("Unexpected token"), {
      name: "BadRequestError",
      status: 400,
      statusCode: 400,
      type: "entity.parse.failed",
    });

    filter.catch(parseError, host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });
});
