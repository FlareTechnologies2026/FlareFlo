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
