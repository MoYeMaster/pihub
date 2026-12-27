import { Tooltip } from "@earendil-works/elanor-react";
import type { ReactElement, ReactNode } from "react";

export function HoverTip({ text, children, side }: { text: ReactNode; children: ReactElement; side?: "inline-end" }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side}>
          <Tooltip.Popup data-forge-tooltip="">{text}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
