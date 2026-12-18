/**
 * The Bot's avatar settings (`settingsTab === "voice"`): which Halfbeat character the Bot is,
 * in which colours, a preview of what it shows in each state, and an uploaded picture as the alternative.
 */
import { useRef, useState, type ChangeEvent, type CSSProperties, type DragEvent, type ReactElement } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { Image as ImageIcon, RotateCcw } from "lucide-react";
import { BotCompanionAvatar } from "../BotAvatarArt";
import { useBotController, useBotSnapshot } from "../botStore";
import { HalfbeatAvatar } from "./HalfbeatAvatar";
import {
  HALFBEAT_CHARACTER_IDS,
  HALFBEAT_COAT_IDS,
  presetOfLook,
  resolveHalfbeatLook,
  withCharacter,
  type HalfbeatLook,
} from "./halfbeatLook";
import {
  HALFBEAT_CHARACTER_LABELS,
  HALFBEAT_COATS,
  HALFBEAT_STATE_LABELS,
  HALFBEAT_STATES,
  type HalfbeatCharacterId,
} from "./halfbeatData";

export function BotAvatarSettings({ ctx }: { readonly ctx?: Context }): ReactElement {
  const snapshot = useBotSnapshot();
  const ctrl = useBotController(ctx);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const { avatarPreset, customAvatarDataUrl } = snapshot.profile;
  const isCustom = avatarPreset === "custom";
  const look = resolveHalfbeatLook(avatarPreset);
  const { character } = look;

  const chooseLook = (next: HalfbeatLook) => {
    setUploadError(null);
    void ctrl.updateProfile({ avatarPreset: presetOfLook(next) });
  };
  const chooseCharacter = (next: HalfbeatCharacterId) => chooseLook(withCharacter(look, next));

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
            <div className="qj-settings-choice-title">形象</div>
            <div className="qj-settings-character-row" role="radiogroup" aria-label="头像形象">
              {HALFBEAT_CHARACTER_IDS.map((id) => {
                const active = !isCustom && character === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`qj-settings-character-card${active ? " active" : ""}`}
                    data-character={id}
                    onClick={() => chooseCharacter(id)}
                  >
                    <HalfbeatAvatar character={id} coat={withCharacter(look, id).coat} size={48} animate={false} />
                    <span>{HALFBEAT_CHARACTER_LABELS[id]}</span>
                  </button>
                );
              })}
            </div>
            <div className="qj-settings-choice-note">
              {isCustom ? "正在使用上传的图片" : `${HALFBEAT_CHARACTER_LABELS[character]} · 每个形象都会随任务换表情和动作`}
            </div>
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
                    onClick={() => chooseLook({ character, coat })}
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
          {HALFBEAT_STATES.map((state) => (
            <li key={state} className="qj-settings-state-item" data-state={state}>
              <HalfbeatAvatar character={character} coat={look.coat} state={state} size={48} />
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
              onClick={() => chooseLook(look)}
            >
              <RotateCcw size={12.5} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
