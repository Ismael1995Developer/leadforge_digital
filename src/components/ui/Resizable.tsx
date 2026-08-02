"use client";

import * as React from "react";
import { GripVertical } from "lucide-react";
import {
  Group,
  Panel,
  Separator,
  type GroupProps,
  type SeparatorProps,
} from "react-resizable-panels";
import { cn } from "@/utils/utils";

export function ResizablePanelGroup({ className, ...props }: GroupProps) {
  return <Group className={cn("flex h-full w-full", className)} {...props} />;
}

export const ResizablePanel = Panel;

export function ResizableHandle({
  className,
  withHandle = false,
  ...props
}: SeparatorProps & { withHandle?: boolean }) {
  return (
    <Separator
      className={cn(
        "group relative flex w-px items-center justify-center bg-border outline-none transition-colors focus-visible:bg-ring data-[separator=hover]:bg-ring",
        className,
      )}
      {...props}
    >
      {withHandle && (
        <span className="z-10 flex h-8 w-4 items-center justify-center rounded-sm border border-border bg-background text-muted-foreground shadow-sm group-focus-visible:ring-2 group-focus-visible:ring-ring">
          <GripVertical className="h-3 w-3" />
        </span>
      )}
    </Separator>
  );
}
