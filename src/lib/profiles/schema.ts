import { z } from "zod";

const amount = z.number().nonnegative();
const degrees = z.number().min(0).max(360);

export const conditionsSchema = z.object({
  swellHeight: z.object({ min: amount, max: amount, unit: z.enum(["m", "ft"]) }),
  swellDirection: z.object({ minDeg: degrees, maxDeg: degrees }),
  swellPeriod: z.object({ min: amount, max: amount }),
  swellEnergy: z.object({ min: amount, max: amount, unit: z.literal("kJ/m²") }),
  wind: z.object({
    unit: z.enum(["kts", "kmh", "m/s", "bft"]),
    maxBySector: z.object({
      offshore: amount,
      sideshoreLeft: amount,
      sideshoreRight: amount,
      onshore: amount,
    }),
  }),
  tide: z.object({
    preferredSubStates: z.array(
      z.enum(["low-low", "low-mid", "mid", "mid-high", "high-high"]),
    ),
  }),
  sessionDurationMinutes: z.number().int().min(30).max(480),
});
