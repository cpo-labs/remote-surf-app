import { google, type calendar_v3 } from "googleapis";

/**
 * Erstellt einen Google-Calendar-Client mit einem bereits gueltigen
 * Access-Token. Refresh / Token-Persistierung liegt ausserhalb dieses Moduls
 * (better-auth uebernimmt das).
 */
export function calendarClient(accessToken: string): calendar_v3.Calendar {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.calendar({ version: "v3", auth });
}
