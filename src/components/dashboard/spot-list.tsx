"use client";

import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, Pencil, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ConditionsProfileJSON, SpotPriority } from "@/lib/db/schema";
import { useLocale, useT } from "@/lib/i18n";
import {
  deleteSpotAction,
  reorderSpotsAction,
  updateSpotPriorityAction,
} from "@/lib/spots/actions";
import {
  WIZARD_EVENT,
  type WizardEventDetail,
} from "@/components/spot-wizard/types";

import type { SerializedStatus } from "./types";

export type SpotPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** `null` fuer Standalones, `<areaId>` fuer Local-Spots in einer Area. */
  areaSpotId: string | null;
  /**
   * Tier-Label fuer den Conflict-Resolver. Wird via 2 Ink-Stamp-Buttons direkt
   * auf der Spot-Card gesetzt (1-Klick, kein Modal). Default `"favorite"` —
   * neue Spots starten als Favorit, User klickt explizit auf "Alternative"
   * wenn er Fallback haben will.
   */
  priority: SpotPriority;
};

export type AreaPin = {
  id: string;
  name: string;
  lat: number;
  lng: number;
};

type DeleteTarget = { id: string; name: string };

type DeleteFeedback =
  | { kind: "idle" }
  | { kind: "error"; message: string };

type Props = {
  spots: SpotPin[];
  areas: AreaPin[];
  statuses: SerializedStatus[];
  profiles: Record<string, ConditionsProfileJSON>;
  selectedSpotId: string | null;
  onSelect: (spotId: string) => void;
  maxSpots: number;
  forecastHorizonDays: number;
};

/**
 * Eintrag in der gruppierten Spot-Liste. Entweder ein Area-Header mit seinen
 * Local-Spots, oder ein einzelner Standalone-Spot. Wir flachen das vor dem
 * Render aus, damit das JSX nicht 3 Verschachtelungsebenen tief geht.
 */
type Group =
  | { kind: "area"; area: AreaPin; locals: SpotPin[] }
  | { kind: "standalone"; spot: SpotPin };

function buildGroups(spots: SpotPin[], areas: AreaPin[]): Group[] {
  const localsByArea = new Map<string, SpotPin[]>();
  const standalones: SpotPin[] = [];
  // Server liefert Spots seit 2026-05 bereits nach `sortOrder asc` — wir
  // behalten diese Reihenfolge sowohl fuer Locals innerhalb einer Area als
  // auch fuer Standalones. Priority steuert NUR den Match-Engine-Tiebreak,
  // nicht mehr die UI-Sortierung.
  for (const spot of spots) {
    if (spot.areaSpotId === null) {
      standalones.push(spot);
      continue;
    }
    const list = localsByArea.get(spot.areaSpotId) ?? [];
    list.push(spot);
    localsByArea.set(spot.areaSpotId, list);
  }
  const groups: Group[] = [];
  // Areas zuerst — Reihenfolge wie sie der Server liefert. Leere Areas (z.B.
  // neu angelegt, noch kein lokaler Spot drin) werden trotzdem angezeigt —
  // der User soll sehen dass sie da sind und einen ersten Spot reinhaengen
  // kann.
  for (const area of areas) {
    groups.push({
      kind: "area",
      area,
      locals: localsByArea.get(area.id) ?? [],
    });
  }
  for (const spot of standalones) {
    groups.push({ kind: "standalone", spot });
  }
  return groups;
}

export function SpotList({
  spots,
  areas,
  statuses,
  profiles,
  selectedSpotId,
  onSelect,
  maxSpots,
  forecastHorizonDays,
}: Props) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  // Areas zaehlen NICHT zum Cap — nur "echte" Spots (Local + Standalone).
  const capReached = spots.length >= maxSpots;
  const byId = new Map(statuses.map((s) => [s.spotId, s]));

  // ─── Mounted-Guard fuer `formatRelativeTime` ────────────────────────────
  //
  // `formatRelativeTime` ruft `Date.now()` — beim SSR auf dem Server (oft UTC,
  // unsync zur Client-Wall-Clock) entstehen 1-60s Diff zum Hydration-Render,
  // was React-Hydration-Warnings ausloest. Wir markieren den initialen
  // SSR-Render als "noch nicht gemountet" und schalten `formatRelativeTime`
  // erst client-seitig nach Mount frei. Bis dahin zeigt die UI `"—"`. Same
  // Pattern wie in `sync-bar.tsx::now` (useState-Initializer + Interval).
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  const [isDeleting, startDelete] = useTransition();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteFeedback, setDeleteFeedback] = useState<DeleteFeedback>({
    kind: "idle",
  });

  // Optimistic Delete: der geloeschte Spot verschwindet sofort aus der Liste,
  // waehrend deleteSpotAction im Hintergrund laeuft. Schlaegt die Action fehl,
  // nehmen wir die ID wieder raus (Rollback) und zeigen den Fehler. Nach
  // Erfolg raeumt der useEffect-Sync auf `spots` den Eintrag ab.
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set());

  // Optimistic priority overrides: solange die Server-Action lauft, zeigen
  // wir bereits den neuen Tier-Stempel — der `revalidatePath("/")` im Server
  // refresht spaeter die Server-Component-Daten, und der Override-Eintrag
  // wird obsolet. Map-by-spotId statt boolean-flag pro Spot, damit mehrere
  // gleichzeitige Klicks (z.B. quick-tap zwischen Tier-Buttons) sich nicht
  // gegenseitig ueberschreiben.
  const [, startPriorityChange] = useTransition();
  const [pendingPriority, setPendingPriority] = useState<
    Map<string, SpotPriority>
  >(new Map());

  // ─── DnD-Reorder ──────────────────────────────────────────────────────────
  //
  // Optimistic-Spot-Reihenfolge waehrend die Server-Action laeuft. Nach
  // erfolgreicher Persistierung loescht das naechste `revalidatePath("/")`-
  // Render diesen Override ueber den useEffect-Sync auf `spots`-Prop.
  //
  // `null` heisst "kein Override aktiv" — wir nutzen die Server-Reihenfolge.
  const [optimisticOrder, setOptimisticOrder] = useState<SpotPin[] | null>(
    null,
  );
  const [, startReorder] = useTransition();
  // Wenn der Server die props neu liefert (revalidatePath nach erfolgreichem
  // Save), den Override droppen — sonst klebt eine zwischenzeitlich gespielte
  // optimistische Reihenfolge an aenderen Server-Refreshes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptimisticOrder(null);
    setDeletedIds(new Set());
  }, [spots]);

  // Sensor: PointerSensor mit 6px Activation-Distance — verhindert dass
  // jeder Klick auf den Drag-Handle (z.B. zum Fokussieren) sofort als Drag
  // gewertet wird und Buttons im Listenkopf nicht mehr klickbar sind.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const effectiveSpots = useMemo(
    () => (optimisticOrder ?? spots).filter((s) => !deletedIds.has(s.id)),
    [optimisticOrder, spots, deletedIds],
  );
  const standalonesOrdered = useMemo(
    () => effectiveSpots.filter((s) => s.areaSpotId === null),
    [effectiveSpots],
  );

  // Groups bauen wir aus den EFFECTIVE spots — wenn ein DnD-Move noch in
  // Flight ist, soll die UI direkt die optimistic-order zeigen.
  const groups = useMemo(
    () => buildGroups(effectiveSpots, areas),
    [effectiveSpots, areas],
  );

  function handleStandaloneDragEnd(event: DragEndEvent): void {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = standalonesOrdered.findIndex((s) => s.id === active.id);
    const newIndex = standalonesOrdered.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reorderedStandalones = arrayMove(
      standalonesOrdered,
      oldIndex,
      newIndex,
    );
    // Komplettes optimisticOrder-Array baut sich aus: Locals in alter Order
    // + neue Standalones-Reihenfolge. Server kriegt nur die IDs der Locals
    // PLUS die neuen Standalone-Order, damit `sortOrder` durchgehend
    // 0..N-1 vergeben wird.
    const locals = effectiveSpots.filter((s) => s.areaSpotId !== null);
    const next = [...locals, ...reorderedStandalones];
    setOptimisticOrder(next);
    persistReorder(next.map((s) => s.id));
  }

  function handleAreaLocalsDragEnd(
    areaId: string,
    event: DragEndEvent,
  ): void {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const locals = effectiveSpots.filter((s) => s.areaSpotId === areaId);
    const oldIndex = locals.findIndex((s) => s.id === active.id);
    const newIndex = locals.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    const reorderedLocals = arrayMove(locals, oldIndex, newIndex);
    // Restliche Spots (andere Areas + Standalones) bleiben in ihrer aktuellen
    // Relativ-Order. Wir bauen die finale Liste als [andere Spots,
    // ...reorderedLocals]. Server vergibt sortOrder 0..N-1 entsprechend; die
    // Render-Logik in `buildGroups` zieht die Locals dieser Area sowieso
    // wieder unter den Area-Header — die absolute Position im Array spielt
    // also keine Rolle, nur die Relative-Order der Area-Locals untereinander.
    const finalOrder = [
      ...effectiveSpots.filter((s) => s.areaSpotId !== areaId),
      ...reorderedLocals,
    ];
    setOptimisticOrder(finalOrder);
    persistReorder(finalOrder.map((s) => s.id));
  }

  function persistReorder(spotIds: string[]): void {
    startReorder(async () => {
      const result = await reorderSpotsAction({ spotIds });
      if (!result.ok) {
        // Rollback — Server hat NICHT persistiert, also Original-Server-
        // Reihenfolge wieder zeigen.
        setOptimisticOrder(null);
      }
    });
  }

  function openWizard(detail: WizardEventDetail) {
    window.dispatchEvent(new CustomEvent(WIZARD_EVENT, { detail }));
  }

  function handlePriorityChange(spotId: string, priority: SpotPriority) {
    setPendingPriority((prev) => {
      const next = new Map(prev);
      next.set(spotId, priority);
      return next;
    });
    startPriorityChange(async () => {
      const result = await updateSpotPriorityAction({ spotId, priority });
      if (!result.ok) {
        // Rollback: Override entfernen, damit die Original-Server-Daten wieder
        // den effektiven Wert bestimmen. Wir zeigen den Fehler bewusst NICHT
        // als globalen Toast (waere overkill fuer 1-Klick) — der User klickt
        // einfach nochmal.
        setPendingPriority((prev) => {
          const next = new Map(prev);
          next.delete(spotId);
          return next;
        });
      }
      // Bei Success bleibt der Override drin bis das naechste Server-Render
      // die props neu liefert — verhindert Flicker.
    });
  }

  function openEdit(spotId: string) {
    const spot = spots.find((s) => s.id === spotId);
    if (!spot) return;
    openWizard({
      spotId,
      initialStage: "swell-height",
      prefilled: {
        name: spot.name,
        lat: spot.lat,
        lng: spot.lng,
        conditions: profiles[spotId],
      },
    });
  }

  function requestDelete(spotId: string, spotName: string) {
    setDeleteFeedback({ kind: "idle" });
    setDeleteTarget({ id: spotId, name: spotName });
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    // Optimistic: Spot sofort ausblenden + Dialog schliessen. Die Action
    // laeuft im Hintergrund weiter — kein Warten, kein Full-Reload.
    setDeletedIds((prev) => new Set(prev).add(target.id));
    setDeleteTarget(null);
    setDeleteFeedback({ kind: "idle" });
    startDelete(async () => {
      const result = await deleteSpotAction({ spotId: target.id });
      if (!result.ok) {
        // Rollback: Spot wieder einblenden, Dialog mit Fehler erneut oeffnen.
        setDeletedIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
        setDeleteTarget(target);
        setDeleteFeedback({ kind: "error", message: result.error });
        return;
      }
      // RSC-Refresh statt Full-Reload — Server-Daten frisch, ohne Bundle-Reload.
      router.refresh();
    });
  }

  function renderSpotCard(
    spot: SpotPin,
    idx: number,
    areaName?: string,
    dragHandleProps?: DragHandleProps,
  ) {
    const status = byId.get(spot.id);
    const active = spot.id === selectedSpotId;
    const rotateClass = active
      ? "polaroid-card-flat"
      : idx % 2 === 0
        ? "polaroid-card-rotate-l"
        : "polaroid-card-rotate-r";
    // Effective Priority = optimistic Override > Server-Wert. Solange ein
    // Klick noch laeuft (oder nach erfolgreicher Action bis das Server-Render
    // die props refresht), zeigen wir den optimistic value.
    const effectivePriority: SpotPriority =
      pendingPriority.get(spot.id) ?? spot.priority;
    return (
      <div
        className={`polaroid-card ${rotateClass} group relative overflow-hidden p-0 pb-9 transition-all duration-200 ${
          active
            ? "ring-2 ring-[var(--volcom-yellow)] ring-offset-2 ring-offset-transparent"
            : ""
        }`}
      >
        {dragHandleProps ? (
          <button
            type="button"
            aria-label={t("spotList.dragHandleAriaLabel", { name: spot.name })}
            title={t("spotList.dragHandleTitle")}
            {...dragHandleProps.listeners}
            {...dragHandleProps.attributes}
            ref={dragHandleProps.setActivatorNodeRef}
            className="absolute top-1.5 left-1.5 z-20 size-7 rounded-sm flex items-center justify-center text-[var(--surf-deep)]/35 hover:text-[var(--surf-deep)] dark:text-white/40 dark:hover:text-white cursor-grab active:cursor-grabbing touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)]"
          >
            <GripVertical className="size-4" strokeWidth={2.25} />
          </button>
        ) : null}
        <svg
          aria-hidden="true"
          viewBox="0 0 200 60"
          className="pointer-events-none absolute -right-4 -top-2 w-32 h-16 text-[var(--surf-deep)] dark:text-white opacity-0 group-hover:opacity-[0.06] transition-opacity duration-300"
          preserveAspectRatio="xMidYMid slice"
        >
          <path
            d="M0 40 C30 10, 60 10, 90 30 S150 50, 200 20"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          />
          <path
            d="M0 50 C30 25, 60 25, 90 40 S150 55, 200 35"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
          />
        </svg>

        {active && (
          <span
            aria-hidden="true"
            className="stamp-badge absolute top-2 right-3 z-10"
          >
            {t("spotList.activeBadge")}
          </span>
        )}

        <button
          type="button"
          onClick={() => onSelect(spot.id)}
          className="relative w-full text-left px-5 pt-6 pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--volcom-yellow)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col min-w-0">
              {areaName ? (
                <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 mb-0.5 truncate">
                  {areaName}
                </span>
              ) : null}
              <span className="font-stencil text-[18px] tracking-wide text-[var(--surf-deep)] dark:text-white truncate">
                {spot.name}
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                {spot.lat.toFixed(2)}, {spot.lng.toFixed(2)}
              </span>
            </div>
            {!active && <StatusBadge status={status} t={t} />}
          </div>
          <StatusDetail
            status={status}
            forecastHorizonDays={forecastHorizonDays}
            mounted={mounted}
            locale={locale}
          />
        </button>
        <div className="relative flex items-center justify-between gap-2 px-3 py-1.5 border-t border-[var(--surf-deep)]/10 dark:border-white/10">
          <PriorityToggle
            spotId={spot.id}
            priority={effectivePriority}
            onChange={(next) => handlePriorityChange(spot.id, next)}
          />
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => openEdit(spot.id)}
              aria-label={t("spotList.editAriaLabel", { name: spot.name })}
              title={t("spotList.editTitle")}
              className="text-slate-500 hover:text-[var(--surf-deep)] dark:text-slate-400 dark:hover:text-white"
            >
              <Pencil strokeWidth={2} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => requestDelete(spot.id, spot.name)}
              disabled={isDeleting}
              aria-label={t("spotList.deleteAriaLabel", { name: spot.name })}
              title={t("spotList.deleteTitle")}
              className="text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
            >
              <Trash2 strokeWidth={2} />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Pre-compute Card-Index pro Spot ueber alle Gruppen hinweg. Wir brauchen
  // einen durchgaengigen Index damit das Polaroid-Rotation-Pattern (links/
  // rechts alternierend) konsistent bleibt — ohne Index wuerde jede Gruppe
  // wieder mit "links" anfangen. React 19 strict-immutability verbietet
  // mutierende let-Variablen im JSX, daher der Pre-Computation-Pfad.
  const spotIndexById = useMemo(() => {
    const map = new Map<string, number>();
    let i = 0;
    for (const g of groups) {
      if (g.kind === "standalone") {
        map.set(g.spot.id, i);
        i += 1;
      } else {
        for (const local of g.locals) {
          map.set(local.id, i);
          i += 1;
        }
      }
    }
    return map;
  }, [groups]);

  return (
    <aside className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between px-1">
        <h2
          className="font-stencil text-2xl text-[var(--surf-deep)] dark:text-white leading-none tracking-wide"
          title={t("spotList.headingTooltip")}
        >
          {t("spotList.heading")}
        </h2>
        <span className="font-stencil text-xs text-[var(--stone)]/70 dark:text-white/60 tabular-nums">
          {t("spotList.countSuffix", { count: spots.length, max: maxSpots })}
        </span>
      </div>

      <ul className="flex flex-col gap-5">
        {groups.map((group) => {
          if (group.kind === "standalone") {
            // Standalones bilden EINE sortierbare Liste — Locals einer Area
            // werden separat unten gerendert (mit eigenem DndContext pro
            // Area). Visuelle Reihenfolge in `groups` ist [Areas..,
            // Standalones..], aber wir batchen alle Standalones in einen
            // einzigen Sortable-Block, damit der User sie quer sortieren
            // kann. Trick: nur das erste Standalone-Item rendert den
            // DndContext — danach werden die uebrigen via map ueber
            // standalonesOrdered eingehaengt.
            const isFirstStandalone =
              standalonesOrdered[0]?.id === group.spot.id;
            if (!isFirstStandalone) return null;
            return (
              <li key="standalones-block">
                <DndContext
                  // Stabile `id` — ohne sie generiert dnd-kit eine
                  // Counter-ID (`DndDescribedBy-N`), die zwischen Server-
                  // und Client-Render abweicht -> React-Hydration-Mismatch
                  // auf dem `aria-describedby` der Spot-Items.
                  id="spot-dnd-standalones"
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleStandaloneDragEnd}
                >
                  <SortableContext
                    items={standalonesOrdered.map((s) => s.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <ul className="flex flex-col gap-5">
                      {standalonesOrdered.map((sp) => (
                        <SortableSpotItem key={sp.id} id={sp.id}>
                          {(handleProps) =>
                            renderSpotCard(
                              sp,
                              spotIndexById.get(sp.id) ?? 0,
                              undefined,
                              handleProps,
                            )
                          }
                        </SortableSpotItem>
                      ))}
                    </ul>
                  </SortableContext>
                </DndContext>
              </li>
            );
          }
          // Area-Gruppe: kein prominenter Header, kein "+ Spot"-Button mehr.
          // Der Area-Name erscheint als Eyebrow direkt auf jeder lokalen
          // Spot-Card — das gibt dem User die Region-Info ohne extra UI-
          // Verzicht. Leere Areas (kann passieren wenn der einzige Spot der
          // Area geloescht wurde) zeigen wir gar nicht — sie wuerden sonst
          // nur Visual-Noise ohne Inhalt sein.
          if (group.locals.length === 0) return null;
          return (
            <li key={`area-${group.area.id}`}>
              <DndContext
                // Stabile `id` pro Area — verhindert den dnd-kit
                // Counter-ID-Hydration-Mismatch (siehe Standalone-Block).
                id={`spot-dnd-area-${group.area.id}`}
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={(e) => handleAreaLocalsDragEnd(group.area.id, e)}
              >
                <SortableContext
                  items={group.locals.map((s) => s.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <ul className="flex flex-col gap-5">
                    {group.locals.map((spot) => (
                      <SortableSpotItem key={spot.id} id={spot.id}>
                        {(handleProps) =>
                          renderSpotCard(
                            spot,
                            spotIndexById.get(spot.id) ?? 0,
                            group.area.name,
                            handleProps,
                          )
                        }
                      </SortableSpotItem>
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        disabled={capReached}
        onClick={() => openWizard({})}
        className={`mt-2 ${
          spots.length === 0
            ? "ink-stamp"
            : "ink-stamp ink-stamp-outline"
        }`}
      >
        {spots.length === 0
          ? t("spotList.addFirst")
          : t("spotList.addAnother")}
      </button>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteFeedback({ kind: "idle" });
          }
        }}
      >
        <DialogContent className="rounded-sm border-2 border-[var(--stone)] bg-white dark:bg-zinc-900 shadow-[6px_6px_0_var(--stone)] before:content-[''] before:absolute before:-top-2 before:left-6 before:w-14 before:h-4 before:bg-[var(--volcom-yellow)]/85 before:rotate-[-4deg] before:shadow-[1px_1px_2px_rgba(0,0,0,0.12)] after:content-[''] after:absolute after:-top-2 after:right-6 after:w-14 after:h-4 after:bg-[var(--volcom-yellow)]/85 after:rotate-[3deg] after:shadow-[1px_1px_2px_rgba(0,0,0,0.12)]">
          <DialogHeader>
            <DialogTitle className="font-stencil text-xl text-[var(--surf-deep)] dark:text-white tracking-wide">
              {t("spotList.deleteDialog.title")}
            </DialogTitle>
            <DialogDescription>
              {deleteTarget
                ? t("spotList.deleteDialog.description", {
                    name: deleteTarget.name,
                  })
                : null}
            </DialogDescription>
          </DialogHeader>

          {deleteFeedback.kind === "error" ? (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {t("spotList.deleteDialog.errorPrefix")}: {deleteFeedback.message}
            </p>
          ) : null}

          <DialogFooter>
            <DialogClose
              render={
                <Button variant="outline" size="sm" disabled={isDeleting} />
              }
            >
              {t("spotList.deleteDialog.cancel")}
            </DialogClose>
            <button
              type="button"
              onClick={confirmDelete}
              disabled={isDeleting}
              className="ink-stamp ink-stamp-sm bg-[var(--surf-coral)] text-white"
            >
              {isDeleting
                ? t("spotList.deleteDialog.confirming")
                : t("spotList.deleteDialog.confirm")}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

type TFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

function StatusBadge({
  status,
  t,
}: {
  status: SerializedStatus | undefined;
  t: TFn;
}) {
  if (!status) {
    return <Badge tone="zinc">{t("spotList.statusBadgeUnknown")}</Badge>;
  }
  if (status.kind === "match") {
    return status.nextStatus === "green" ? (
      <Badge tone="mint">{t("spotList.statusBadgeMatch")}</Badge>
    ) : (
      <Badge tone="coral">{t("spotList.statusBadgeMatch")}</Badge>
    );
  }
  if (status.kind === "no-match")
    return <Badge tone="zinc">{t("spotList.statusBadgeNoMatch")}</Badge>;
  return <Badge tone="zinc">{t("spotList.statusBadgeNeedsForecast")}</Badge>;
}

function StatusDetail({
  status,
  forecastHorizonDays,
  mounted,
  locale,
}: {
  status: SerializedStatus | undefined;
  forecastHorizonDays: number;
  /** `true` sobald der Client gemountet ist — vorher zeigen wir keine
   *  `Date.now()`-abhaengigen Strings, um Hydration-Mismatches zu vermeiden. */
  mounted: boolean;
  locale: "de" | "en";
}) {
  const t = useT();
  if (!status) return null;
  if (status.kind === "match") {
    return (
      <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
        {t("spotList.nextSession")}{" "}
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          {formatDateRange(status.nextStart, status.nextEnd, locale)}
        </span>
        {status.upcomingCount > 1
          ? t("spotList.moreCount", { count: status.upcomingCount - 1 })
          : ""}
      </p>
    );
  }
  if (status.kind === "no-match") {
    return (
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        {t("spotList.noMatchHelp", {
          days: forecastHorizonDays,
          ago: mounted
            ? formatRelativeTime(status.lastSyncedMs, t)
            : t("spotList.noMatchPending"),
        })}
      </p>
    );
  }
  return (
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
      {t("spotList.needsForecastHelp")}
    </p>
  );
}

function Badge({
  tone,
  children,
}: {
  tone: "mint" | "coral" | "zinc";
  children: React.ReactNode;
}) {
  // Skate-Brand-Inspired: Mint fuer "fresh green match", Coral fuer "sunset
  // warning match". Yellow bleibt Hi-Vis-Spotlight (Stepper, aktive Card,
  // Hero-Stamp) — nicht hier. Grau fuer no-match. Scharfe Edges (rounded-sm).
  const map = {
    mint:
      "bg-[var(--surf-deep)] text-[var(--surf-mint)] dark:bg-white dark:text-[var(--surf-deep)] border border-[var(--surf-mint)]/40",
    coral:
      "bg-[var(--surf-coral)] text-white dark:bg-[var(--surf-coral)] dark:text-white",
    zinc: "bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-slate-400",
  };
  return (
    <span
      className={`text-[10px] font-semibold font-oswald uppercase tracking-[0.18em] px-2 py-0.5 rounded-sm ${map[tone]}`}
    >
      {children}
    </span>
  );
}

function formatDateRange(
  startMs: number,
  endMs: number,
  locale: "de" | "en",
): string {
  const intlLocale = locale === "de" ? "de-DE" : "en-US";
  const start = new Date(startMs);
  const end = new Date(endMs);
  const dayFmt = new Intl.DateTimeFormat(intlLocale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const timeFmt = new Intl.DateTimeFormat(intlLocale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${dayFmt.format(start)}, ${timeFmt.format(start)}–${timeFmt.format(end)}`;
}

function formatRelativeTime(ms: number, t: TFn): string {
  const diff = Date.now() - ms;
  const hours = Math.floor(diff / (60 * 60 * 1000));
  if (hours < 1) return t("spotList.relativeJustNow");
  if (hours < 24) return t("spotList.relativeHoursAgo", { hours });
  const days = Math.floor(hours / 24);
  return t("spotList.relativeDaysAgo", { days });
}

// ─── Priority-Toggle ────────────────────────────────────────────────────────
//
// 2 Ink-Stamp-Buttons (Volcom-Style) auf der Spot-Card. Aktive Auswahl =
// yellow-gefuellter Stamp, inaktiv = outline-only. 1-Klick fuer 1-Aenderung
// — keine Confirmations, kein Modal. Score-Multiplier-Effekt erst beim
// naechsten Sync sichtbar (Resolve-Conflicts laeuft im Server).
//
// Volle deutsche Labels ("Favorit"/"Alternative") statt Akronyme — die
// Buttons sind breit genug damit beide Worte komplett lesbar bleiben.

type PriorityTier = {
  value: SpotPriority;
  /** Volles Label — NICHT als Akronym. */
  label: string;
  /** Tooltip-Text mit Multiplier-Hint, damit der User die Mechanik versteht. */
  tooltip: string;
};

function buildPriorityTiers(t: TFn): ReadonlyArray<PriorityTier> {
  return [
    {
      value: "favorite",
      label: t("spotList.priority.favoriteLabel"),
      tooltip: t("spotList.priority.favoriteTooltip"),
    },
    {
      value: "alternative",
      label: t("spotList.priority.alternativeLabel"),
      tooltip: t("spotList.priority.alternativeTooltip"),
    },
  ];
}

function PriorityToggle({
  spotId,
  priority,
  onChange,
}: {
  spotId: string;
  priority: SpotPriority;
  onChange: (next: SpotPriority) => void;
}) {
  const t = useT();
  const tiers = buildPriorityTiers(t);
  return (
    <div
      role="radiogroup"
      aria-label={t("spotList.priority.ariaLabel")}
      className="flex items-center gap-1"
    >
      {tiers.map((tier) => {
        const isActive = tier.value === priority;
        // Aktiv: ink-stamp-on (gelb-Fill + Haken). Inaktiv: ink-stamp-off
        // (gedaempfter Rahmen) — klarer Kontrast, welcher Tier gewaehlt ist.
        const cls = isActive
          ? "ink-stamp ink-stamp-sm ink-stamp-on"
          : "ink-stamp ink-stamp-sm ink-stamp-off";
        return (
          <button
            key={`${spotId}-${tier.value}`}
            type="button"
            role="radio"
            aria-checked={isActive}
            aria-label={tier.tooltip}
            title={tier.tooltip}
            disabled={isActive}
            onClick={() => {
              if (!isActive) onChange(tier.value);
            }}
            className={`${cls} !gap-1 !px-2.5 !py-0.5 !text-[10px] !tracking-[0.08em] !whitespace-nowrap`}
          >
            {isActive && (
              <Check
                className="size-3 shrink-0"
                strokeWidth={3.5}
                aria-hidden="true"
              />
            )}
            {tier.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── DnD-Helper ─────────────────────────────────────────────────────────────
//
// Wrappt jede Spot-Card mit `useSortable`. Den DragHandle (3-Linien-Icon
// oben-links der Card) bekommt der Aufrufer als `handleProps` durchgereicht,
// damit Klick auf Buttons/Edit/Delete den Drag NICHT triggert — nur das
// Handle selbst.

type DragHandleProps = {
  attributes: ReturnType<typeof useSortable>["attributes"];
  listeners: ReturnType<typeof useSortable>["listeners"];
  setActivatorNodeRef: ReturnType<typeof useSortable>["setActivatorNodeRef"];
};

function SortableSpotItem({
  id,
  children,
}: {
  id: string;
  children: (handleProps: DragHandleProps) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    // Beim Dragging das gezogene Item visuell hervorheben — schon ein leichtes
    // Opacity-Drop + z-index liftet das gefuehlt, ohne dass wir die
    // Polaroid-Animation neu komponieren muessen.
    opacity: isDragging ? 0.8 : 1,
    zIndex: isDragging ? 10 : undefined,
  };
  return (
    <li ref={setNodeRef} style={style}>
      {children({ attributes, listeners: listeners ?? {}, setActivatorNodeRef })}
    </li>
  );
}
