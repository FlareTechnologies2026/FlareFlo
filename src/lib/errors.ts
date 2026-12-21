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

/** A connected tool stopped accepting our key or token. The user has to connect it again. */
export class NeedsReauth extends AppError {
  constructor(message: string) {
    super('needs_reauth', message, 503);
  }
}

/** The user's plan or credits for a connected tool have run out. */
export class QuotaExceeded extends AppError {
  constructor(message: string) {
    super('quota_exceeded', message, 402);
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

/** We asked a tool to do something once, and can't tell whether it did. Never retry this by itself. */
export class OutcomeUnknown extends AppError {
  constructor(message: string) {
    super('outcome_unknown', message, 502);
  }
}

export class AiOutputError extends AppError {
  constructor(message = 'Claude could not finish that. Try again.') {
    super('ai_output', message, 502);
  }
}
