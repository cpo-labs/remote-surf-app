"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { startTransition, useOptimistic, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n/provider";
import {
  deleteSpotAction,
  reorderSpotsAction,
  updateSpotPriorityAction,
} from "@/lib/spots/actions";

import { SpotCard } from "./spot-card";
import type { DashboardSpot } from "./types";

export function SpotList({
  spots: savedSpots,
  maxSpots,
  onCreate,
  onEdit,
}: {
  spots: DashboardSpot[];
  maxSpots: number;
  onCreate: () => void;
  onEdit: (spot: DashboardSpot) => void;
}) {
  const t = useT();
  // Shows a change at once and falls back to the saved list if it fails.
  const [spots, showSpots] = useOptimistic(savedSpots);
  const [toDelete, setToDelete] = useState<DashboardSpot | null>(null);
  const sensors = useSensors(
    // A small distance first, so a tap on the handle does not start a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const isFull = spots.length >= maxSpots;

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = spots.findIndex((spot) => spot.id === active.id);
    const to = spots.findIndex((spot) => spot.id === over.id);
    if (from === -1 || to === -1) return;
    const reordered = arrayMove(spots, from, to);
    startTransition(async () => {
      showSpots(reordered);
      await reorderSpotsAction(reordered.map((spot) => spot.id));
    });
  }

  function changePriority(id: string, priority: DashboardSpot["priority"]) {
    startTransition(async () => {
      showSpots(spots.map((s) => (s.id === id ? { ...s, priority } : s)));
      await updateSpotPriorityAction({ spotId: id, priority });
    });
  }

  return (
    <section>
      <div className="flex items-end justify-between gap-4">
        <h2 className="block-title text-2xl">{t("spots.title")}</h2>
        <span className="label tabular-nums">
          {t("spots.count", { count: spots.length, max: maxSpots })}
        </span>
      </div>

      <DndContext
        id="spots"
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={spots.map((spot) => spot.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="mt-4 flex flex-col gap-4">
            {spots.map((spot) => (
              <SpotCard
                key={spot.id}
                spot={spot}
                onPriorityChange={(next) => changePriority(spot.id, next)}
                onEdit={() => onEdit(spot)}
                onDelete={() => setToDelete(spot)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      <button
        type="button"
        onClick={onCreate}
        disabled={isFull}
        className="stamp stamp-outline mt-5 w-full"
      >
        <Plus className="size-4" strokeWidth={3} aria-hidden="true" />
        {t("spots.add")}
      </button>
      {isFull ? (
        <p className="mt-2 text-sm text-muted">{t("spots.full", { max: maxSpots })}</p>
      ) : null}
      {spots.length > 1 ? (
        <p className="mt-4 text-sm text-muted">{t("spots.priorityHint")}</p>
      ) : null}

      <DeleteDialog spot={toDelete} onClose={() => setToDelete(null)} />
    </section>
  );
}

function DeleteDialog({
  spot,
  onClose,
}: {
  spot: DashboardSpot | null;
  onClose: () => void;
}) {
  const t = useT();
  const [isPending, startDelete] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function confirm() {
    if (!spot) return;
    startDelete(async () => {
      const result = await deleteSpotAction(spot.id);
      setError(result.ok ? null : result.error);
      if (result.ok) onClose();
    });
  }

  return (
    <ConfirmDialog
      open={spot !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("spots.deleteTitle", { name: spot?.name ?? "" })}
      body={t("spots.deleteBody")}
      confirmLabel={t("spots.deleteConfirm")}
      onConfirm={confirm}
      busy={isPending}
    >
      {error ? (
        <p className="notice notice-error" role="alert">
          {t("common.error", { error })}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}
