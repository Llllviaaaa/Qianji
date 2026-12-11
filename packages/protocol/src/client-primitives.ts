/**
 * What `@qianji/client-primitives` exports. The renderer is held to this list by a test, and
 * the Host reports it to agents through `qianji_inspect`.
 */
export const CLIENT_PRIMITIVES_EXPORTS = [
  "Badge",
  "Button",
  "Card",
  "Dialog",
  "DialogSection",
  "IconButton",
  "Input",
  "Markdown",
  "Popover",
  "ScrollArea",
  "Select",
  "Switch",
  "Tabs",
  "TabsContent",
  "TabsList",
  "TabsTrigger",
  "Tooltip",
] as const;

export type ClientPrimitiveExportName = (typeof CLIENT_PRIMITIVES_EXPORTS)[number];
