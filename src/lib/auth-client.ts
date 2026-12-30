import { createAuthClient } from "better-auth/react";

const authClient = createAuthClient();

export const { signOut } = authClient;

/** Same call for the first login and for reconnecting after a lost token. */
export function signInWithGoogle(): void {
  void authClient.signIn.social({ provider: "google", callbackURL: "/" });
}
