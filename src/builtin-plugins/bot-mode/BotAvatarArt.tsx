/**
 * The Bot's avatar (`BotCompanionAvatar`: a Halfbeat character, or an uploaded picture) and
 * small tile icons.
 */
import type { ReactElement } from "react";
import type { BotAvatarPresetId } from "@qianji/protocol";
import { HalfbeatAvatar } from "./avatar/HalfbeatAvatar";
import { resolveHalfbeatLook, stateOfExpression } from "./avatar/halfbeatLook";
import type { HalfbeatState } from "./avatar/halfbeatData";
import type { BotExpressionId } from "./botUiAtoms";

export function BotCompanionAvatar({
  preset,
  customDataUrl,
  size = 124,
  shape = "squircle",
  expression,
  status,
  label,
}: {
  readonly preset: BotAvatarPresetId;
  readonly customDataUrl?: string;
  readonly size?: number;
  /** Frame of an uploaded picture; the Halfbeat characters are free-standing and have none. */
  readonly shape?: "squircle" | "circle";
  /** The stage's older expression vocabulary; ignored when `status` is given. */
  readonly expression?: BotExpressionId;
  readonly status?: HalfbeatState;
  readonly label?: string;
}): ReactElement {
  const isCustomImage =
    preset === "custom" &&
    typeof customDataUrl === "string" &&
    customDataUrl.startsWith("data:image/");

  if (isCustomImage) {
    const borderRadius = shape === "circle" ? "9999px" : `${Math.max(8, Math.round(size * 0.24))}px`;
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius,
          overflow: "hidden",
          border: "1px solid var(--qj-border-default)",
          flexShrink: 0,
          display: "inline-flex",
        }}
      >
        <img
          src={customDataUrl}
          alt={label ?? "Bot 头像"}
          width={size}
          height={size}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      </div>
    );
  }

  const look = resolveHalfbeatLook(preset);
  return (
    <HalfbeatAvatar
      character={look.character}
      coat={look.coat}
      state={status ?? stateOfExpression(expression)}
      size={size}
      label={label}
    />
  );
}

export function CalendarTaskTileIcon(): ReactElement {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" style={{ flexShrink: 0, borderRadius: 11 }}>
      <rect width="40" height="40" rx="11" fill="rgba(255,255,255,0.78)" />
      <g fill="#9ca3af">
        <circle cx="12" cy="12.5" r="1.4" />
        <circle cx="17" cy="12.5" r="1.4" />
        <circle cx="22" cy="12.5" r="1.4" />
        <circle cx="27" cy="12.5" r="1.4" />
        <circle cx="12" cy="18" r="1.4" />
        <circle cx="17" cy="18" r="1.4" />
        <circle cx="22" cy="18" r="1.4" />
        <circle cx="27" cy="18" r="1.4" />
        <circle cx="12" cy="23.5" r="1.4" />
        <circle cx="17" cy="23.5" r="1.4" />
        <circle cx="22" cy="23.5" r="1.4" />
      </g>
      <circle cx="28" cy="27.5" r="6" fill="#006ee4" />
      <path d="M28 24.6v3.1l1.9 1.2" fill="none" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
