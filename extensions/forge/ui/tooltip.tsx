import { Tooltip } from "@earendil-works/elanor-react";
import type { HoverTipProps } from "./contract.web.ts";

export function HoverTip({ text, children, side }: HoverTipProps) {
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
