"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { cellStyle, type CardSize } from "@/lib/grid";
import { cn } from "@/lib/utils";

/** The drag handle for the enclosing sortable item (null outside one); DashCard puts it in its header. */
const DragHandleContext = createContext<ReactNode>(null);
export const useDragHandle = () => useContext(DragHandleContext);

export type GridItem<Id extends string> = {
  id: Id;
  size: CardSize;
  node: ReactNode;
};

/** A grid whose items can be reordered by dragging their handle (or with the keyboard: focus the handle, Space, arrows, Space). */
export function SortableGrid<Id extends string>({
  items,
  onReorder,
  className,
}: {
  items: GridItem<Id>[];
  onReorder: (order: Id[]) => void;
  className?: string;
}) {
  const sensors = useSensors(
    // A small distance so clicking the handle doesn't start a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const ids = items.map((item) => item.id);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(
      arrayMove(ids, ids.indexOf(active.id as Id), ids.indexOf(over.id as Id)),
    );
  };

  return (
    <DndContext
      id="dashboard-cards"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className={className}>
          {items.map((item) => (
            <SortableItem key={item.id} id={item.id} size={item.size}>
              {item.node}
            </SortableItem>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableItem({
  id,
  size,
  children,
}: {
  id: string;
  size: CardSize;
  children: ReactNode;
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
  const handle = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label="Drag to move this card"
      className="-ml-1.5 cursor-grab touch-none rounded p-0.5 text-muted-foreground/40 transition-colors group-hover/card:text-muted-foreground hover:bg-muted active:cursor-grabbing"
    >
      <GripVertical className="size-4" />
    </button>
  );
  return (
    <div
      ref={setNodeRef}
      // Translate, not Transform: cards differ in size, and scaling would stretch them mid-drag.
      style={{
        ...cellStyle(size),
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      className={cn(
        "dash-cell [&>[data-slot=card]]:h-full",
        isDragging && "relative z-10 opacity-80 shadow-2xl",
      )}
    >
      <DragHandleContext.Provider value={handle}>
        {children}
      </DragHandleContext.Provider>
    </div>
  );
}
