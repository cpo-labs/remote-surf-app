import { vi } from "vitest";

interface GoogleEvent {
  id: string;
  summary: string;
  start: { dateTime: string };
  end: { dateTime: string };
  extendedProperties: { private: Record<string, string> };
}

/** The events part of the Google Calendar API, in memory, for all users. */
export function stubGoogleCalendar() {
  const events = new Map<string, GoogleEvent>();
  let nextId = 1;

  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const id = url.pathname.split("/events/")[1];
    const body = init.body ? (JSON.parse(String(init.body)) as GoogleEvent) : null;
    const event = id ? events.get(id) : undefined;
    if (id && !event) return new Response(null, { status: 404 });

    if (init.method === "POST" && body) {
      const created = { ...body, id: `event-${nextId++}` };
      events.set(created.id, created);
      return Response.json(created);
    }
    if (init.method === "PATCH" && event) {
      return Response.json(Object.assign(event, body));
    }
    if (init.method === "DELETE" && id) {
      events.delete(id);
      return new Response(null, { status: 204 });
    }
    if (event) return Response.json(event);

    const query = (name: string) => url.searchParams.get(name) ?? "";
    const [key = "", value] = query("privateExtendedProperty").split("=");
    return Response.json({
      items: [...events.values()].filter(
        (e) =>
          new Date(e.end.dateTime) > new Date(query("timeMin")) &&
          new Date(e.start.dateTime) < new Date(query("timeMax")) &&
          e.extendedProperties.private[key] === value,
      ),
    });
  });

  return {
    events,
    titles: () => [...events.values()].map((event) => event.summary),
    /** What happens when somebody drags an event to another time. */
    move(event: GoogleEvent | undefined, start: Date) {
      if (!event) throw new Error("No event to move");
      const length =
        Date.parse(event.end.dateTime) - Date.parse(event.start.dateTime);
      event.start = { dateTime: start.toISOString() };
      event.end = { dateTime: new Date(start.getTime() + length).toISOString() };
    },
  };
}
