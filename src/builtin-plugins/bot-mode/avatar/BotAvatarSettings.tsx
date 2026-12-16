/**
 * The Bot's avatar settings (`settingsTab === "voice"`): the colour coats of the Halfbeat comet,
 * a preview of what the comet shows in each state, and an uploaded picture as the alternative.
 */
import { useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Image as ImageIcon, RotateCcw } from "lucide-react";
import { useBotController, useBotSnapshot } from "../botStore";
import { HalfbeatAvatar } from "./HalfbeatAvatar";
import { DEFAULT_HALFBEAT_COAT, HALFBEAT_STATE_LABELS, resolveHalfbeatCoat } from "./halfbeatCoat";
import { HALFBEAT_COAT_IDS, HALFBEAT_COATS, type HalfbeatState } from "./halfbeatData";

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

  const isCustom = snapshot.profile.avatarPreset === "custom";
  const activeCoat = isCustom ? null : resolveHalfbeatCoat(snapshot.profile.avatarPreset);
  const previewCoat = activeCoat ?? DEFAULT_HALFBEAT_COAT;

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

  const selectCoat = (coat: (typeof HALFBEAT_COAT_IDS)[number]) => {
    setUploadError(null);
    void ctrl.updateProfile({ avatarPreset: coat });
  };

  return (
    <div className="qj-bset-stack">
      <div className="qj-settings-char-grid" role="radiogroup" aria-label="头像配色">
        {HALFBEAT_COAT_IDS.map((coat) => {
          const active = activeCoat === coat;
          return (
            <button
              key={coat}
              type="button"
              role="radio"
              aria-checked={active}
              className={`qj-settings-char-card${active ? " active" : ""}`}
              data-coat={coat}
              onClick={() => selectCoat(coat)}
            >
              <div className="qj-settings-bust-frame">
                <HalfbeatAvatar coat={coat} state="idle" size={76} animate={false} />
              </div>
              <span className="qj-settings-char-label">{HALFBEAT_COATS[coat].label}</span>
            </button>
          );
        })}
      </div>

      <section className="qj-settings-state-strip" aria-label="头像状态">
        <div className="qj-settings-upload-title">头像会随任务变化</div>
        <ul className="qj-settings-state-list">
          {PREVIEW_STATES.map((state) => (
            <li key={state} className="qj-settings-state-item" data-state={state}>
              <HalfbeatAvatar coat={previewCoat} state={state} size={44} animate={false} />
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
            拖入或上传一张图片，会代替彗星显示。图片不会随任务状态变化。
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
              title="改用彗星"
              aria-label="改用彗星"
              onClick={() => selectCoat(DEFAULT_HALFBEAT_COAT)}
            >
              <RotateCcw size={12.5} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
