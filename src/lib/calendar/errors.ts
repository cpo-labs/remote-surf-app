/**
 * Error code for a missing or rejected Google login. The UI shows a
 * translated text with a reconnect button for it instead of the raw message.
 */
export const GOOGLE_NOT_CONNECTED_ERROR = "google-not-connected";

export function isGoogleNotConnectedError(
  error: string | null | undefined,
): boolean {
  return error?.includes(GOOGLE_NOT_CONNECTED_ERROR) ?? false;
}
