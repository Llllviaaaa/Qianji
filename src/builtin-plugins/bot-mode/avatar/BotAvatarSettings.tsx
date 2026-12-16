/**
 * The Bot's avatar settings (`settingsTab === "voice"`): the silhouette and the colour coat of
 * the Halfbeat avatar, a preview of what it shows in each state, and an uploaded picture as
 * the alternative.
 */
import { useRef, useState, type ChangeEvent, type CSSProperties, type DragEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Image as ImageIcon, RotateCcw } from "lucide-react";
import { BotCompanionAvatar } from "../BotAvatarArt";
import { useBotController, useBotSnapshot } from "../botStore";
import { HalfbeatAvatar } from "./HalfbeatAvatar";
import {
  HALFBEAT_STATE_LABELS,
  presetOfLook,
  resolveHalfbeatLook,
  type HalfbeatLook,
} from "./halfbeatCoat";
import {
  HALFBEAT_COAT_IDS,
  HALFBEAT_COATS,
  HALFBEAT_SHAPE_IDS,
  HALFBEAT_SHAPES,
  type HalfbeatState,
} from "./halfbeatData";

const PREVIEW_STATES = [
  "idle",
  "thinking",
  "working",
  "waiting",
  "blocked",
  "done",
] as const satisfies readonly HalfbeatState[];

export function BotAvatarSettings({ ctx }: { readonly ctx?: Context }): ReactElement {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const { avatarPreset, customAvatarDataUrl } = snapshot.profile;
  const isCustom = avatarPreset === "custom";
  const look = resolveHalfbeatLook(avatarPreset);

  const chooseLook = (next: HalfbeatLook) => {
    setUploadError(null);
    void ctrl.updateProfile({ avatarPreset: presetOfLook(next) });
  };

  const applyImageFile = (file: File) => {
    if (!file.type.startsWith("image/")) {
      setUploadError("只支持图片文件（PNG、JPG、WebP 等）");
      return;
    }
    setUploadError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        void ctrl.updateProfile({ avatarPreset: "custom", customAvatarDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImageInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) applyImageFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) applyImageFile(file);
  };

  return (
    <div className="qj-bset-stack">
      <section className="qj-settings-avatar-pick" aria-label="头像形象">
        <div className="qj-settings-avatar-stage">
          <BotCompanionAvatar
            preset={avatarPreset}
            customDataUrl={customAvatarDataUrl}
            size={152}
            status="idle"
            label="当前头像"
          />
        </div>

        <div className="qj-settings-avatar-choices">
          <div className="qj-settings-choice-group">
            <div className="qj-settings-choice-title">形态</div>
            <div className="qj-settings-shape-row" role="radiogroup" aria-label="头像形态">
              {HALFBEAT_SHAPE_IDS.map((shape) => {
                const active = !isCustom && look.shape === shape;
                return (
                  <button
                    key={shape}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`qj-settings-shape-card${active ? " active" : ""}`}
                    data-shape={shape}
                    onClick={() => chooseLook({ shape, coat: look.coat })}
                  >
                    <HalfbeatAvatar shape={shape} coat={look.coat} size={52} animate={false} />
                    <span>{HALFBEAT_SHAPES[shape].label}</span>
                  </button>
                );
              })}
            </div>
            <p className="qj-settings-choice-note">
              彗星的身形会随任务变化；其他形态保持轮廓，用眼神表达状态。
            </p>
          </div>

          <div className="qj-settings-choice-group">
            <div className="qj-settings-choice-title">配色</div>
            <div className="qj-settings-coat-row" role="radiogroup" aria-label="头像配色">
              {HALFBEAT_COAT_IDS.map((coat) => {
                const palette = HALFBEAT_COATS[coat];
                const active = !isCustom && look.coat === coat;
                return (
                  <button
                    key={coat}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={palette.label}
                    title={palette.label}
                    className={`qj-settings-coat-swatch${active ? " active" : ""}`}
                    data-coat={coat}
                    style={{ "--coat-back": palette.back, "--coat-front": palette.front } as CSSProperties}
                    onClick={() => chooseLook({ shape: look.shape, coat })}
                  />
                );
              })}
            </div>
            <div className="qj-settings-choice-note">
              {isCustom ? "正在使用上传的图片" : HALFBEAT_COATS[look.coat].label}
            </div>
          </div>
        </div>
      </section>

      <section className="qj-settings-state-strip" aria-label="头像状态">
        <div className="qj-settings-upload-title">头像会随任务变化</div>
        <ul className="qj-settings-state-list">
          {PREVIEW_STATES.map((state) => (
            <li key={state} className="qj-settings-state-item" data-state={state}>
              <HalfbeatAvatar shape={look.shape} coat={look.coat} state={state} size={44} animate={false} />
              <span>{HALFBEAT_STATE_LABELS[state]}</span>
            </li>
          ))}
        </ul>
      </section>

      <div
        className={`qj-settings-upload-dropzone${dragActive ? " drag-active" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!dragActive) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
      >
        <div className="qj-settings-upload-copy">
          <div className="qj-settings-upload-title">使用自己的头像图片</div>
          <div className="qj-settings-upload-desc">
            拖入或上传一张图片，会代替上面的形象显示。图片不会随任务状态变化。
          </div>
          {uploadError !== null && (
            <div className="qj-settings-upload-error" role="alert">
              {uploadError}
            </div>
          )}
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleImageInput}
        />

        <div className="qj-settings-upload-actions">
          <button
            type="button"
            className="qj-soft-btn qj-settings-upload-pill"
            onClick={() => imageInputRef.current?.click()}
          >
            <ImageIcon size={13} />
            <span>上传图片</span>
          </button>
          {isCustom && (
            <button
              type="button"
              className="qj-soft-btn qj-settings-upload-pill"
              title="改用内置形象"
              aria-label="改用内置形象"
              onClick={() => chooseLook({ shape: "comet", coat: look.coat })}
            >
              <RotateCcw size={12.5} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
