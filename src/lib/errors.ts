/** An error whose message is safe to show to the user. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class Forbidden extends AppError {
  constructor(message = 'Only the founder or an admin can do this.') {
    super('forbidden', message, 403);
  }
}

export class NotFound extends AppError {
  constructor(message = 'We could not find that.') {
    super('not_found', message, 404);
  }
}

export class NotConnected extends AppError {
  constructor(message: string) {
    super('not_connected', message, 503);
  }
}

export class RateLimited extends AppError {
  constructor(message: string) {
    super('rate_limited', message, 429);
  }
}

export class ProviderError extends AppError {
  constructor(message: string) {
    super('provider_error', message, 502);
  }
}

export class AiOutputError extends AppError {
  constructor(message = 'Claude could not finish that. Try again.') {
    super('ai_output', message, 502);
  }
}
