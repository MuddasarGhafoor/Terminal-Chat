// Failures whose text is meant for the person using the app.

/** Something that cannot be done; the text says why. */
export class MessageError extends Error {}

/** A wrong password, or an account that cannot be opened. */
export class AuthError extends MessageError {
  constructor() {
    super('Authentication failed.');
  }
}

/** What to tell the user about a failure. */
export function errorText(err: unknown): string {
  return err instanceof MessageError ? err.message : 'Something went wrong.';
}
