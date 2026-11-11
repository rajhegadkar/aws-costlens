import { Request, Response, NextFunction, RequestHandler } from 'express';

/** An error whose message is safe to show to the client. */
export class HttpError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** Raised when live AWS data is unavailable and no cached copy exists (instead of fake data). */
export class LiveDataUnavailableError extends HttpError {
  constructor(what: string) {
    super(503, `Live AWS data for ${what} is temporarily unavailable. Check your AWS credentials and permissions, then try Refresh.`);
    this.name = 'LiveDataUnavailableError';
  }
}

/** Wraps an async route so rejected promises reach the global error handler. */
export function asyncRoute(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch(next);
  };
}

/** Escapes text for safe interpolation into HTML (element content and quoted attributes). */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
