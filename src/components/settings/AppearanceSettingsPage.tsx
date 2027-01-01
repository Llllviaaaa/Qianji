import { LayoutGroup, motion } from "motion/react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import type { AppearanceCatalog, AppearanceThemeDefinition } from "../../lib/appearanceCatalog";
import type { AppSettings } from "../../types";
import {
  NAV_SPRING,
  normalizeSettingsDisplayMode,
  Row,
  Section,
  SettingsSwitch,
  type Update,
} from "./settingsPrimitives";

function ThemeModeIcon({ theme }: { theme: AppearanceThemeDefinition }) {
  if (theme.id === "system") return <Monitor size={13} strokeWidth={1.85} />;
  if (theme.mode === "dark") return <Moon size={13} strokeWidth={1.85} />;
  return <Sun size={13} strokeWidth={1.85} />;
}

function MiniWindowGraphic({ mode }: { mode: "light" | "dark" }) {
  return (
    <div className={`theme-preview-window is-${mode}`} aria-hidden="true">
      <div className="tp-sidebar">
        <span className="tp-dot" />
        <span className="tp-line" />
        <span className="tp-line" style={{ width: "64%" }} />
      </div>
      <div className="tp-stage">
        <span className="tp-bubble-user" />
        <span className="tp-bubble-agent" />
        <span className="tp-composer" />
      </div>
    </div>
  );
}

function ThemePreviewIllustration({ theme }: { theme: AppearanceThemeDefinition }) {
  if (theme.id === "system" || theme.mode === "system") {
    return (
      <div className="theme-preview-system-split" aria-hidden="true">
        <MiniWindowGraphic mode="light" />
        <MiniWindowGraphic mode="dark" />
      </div>
    );
  }
  return <MiniWindowGraphic mode={theme.mode === "dark" ? "dark" : "light"} />;
}

export function AppearancePage({
  form,
  update,
  catalog,
}: {
  form: AppSettings;
  update: Update;
  catalog: AppearanceCatalog;
}) {
  return (
    <>
      <section className="settings-layered-section">
        <h2>主题</h2>
        <div className="theme-mode-grid" role="radiogroup" aria-label="主题模式">
          {[...catalog.themes].sort((a, b) => Number(a.id === "system") - Number(b.id === "system")).map((theme) => {
            const selected = form.theme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`theme-mode-card ${selected ? "active" : ""}`}
                onClick={() => update("theme", theme.id)}
              >
                <ThemePreviewIllustration theme={theme} />
                <div className="theme-mode-footer">
                  <span className="theme-mode-label-group">
                    <span className="theme-mode-icon" aria-hidden="true">
                      <ThemeModeIcon theme={theme} />
                    </span>
                    <span className="theme-mode-label">{theme.label}</span>
                  </span>
                  {selected && (
                    <span className="theme-mode-check" aria-hidden="true">
                      <Check size={10} strokeWidth={2.6} />
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <Section title="阅读与布局">
        <Row title="消息字号" description="调整对话正文和代码的字号。">
          <LayoutGroup id="appearance-fontsize-seg">
            <div className="settings-segmented" role="radiogroup" aria-label="对话字号">
              {[13, 14, 15, 16, 18].map((size) => {
                const active = form.messageFontSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => update("messageFontSize", size)}
                  >
                    {active && <motion.span layoutId="fontsize-seg-thumb" className="settings-segmented-thumb" transition={NAV_SPRING} />}
                    <span>{size}px</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </Row>
        <Row title="界面缩放" description="同时调整侧栏、对话和按钮的大小。">
          <LayoutGroup id="appearance-uiscale-seg">
            <div className="settings-segmented" role="radiogroup" aria-label="界面缩放">
              {[90, 100, 110, 125].map((scale) => {
                const active = form.uiScale === scale;
                return (
                  <button
                    key={scale}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => update("uiScale", scale)}
                  >
                    {active && <motion.span layoutId="uiscale-seg-thumb" className="settings-segmented-thumb" transition={NAV_SPRING} />}
                    <span>{scale}%</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </Row>
        <Row title="消息密度" description="调整消息间距和工具调用的显示细节。">
          <LayoutGroup id="appearance-density-seg">
            <div className="settings-segmented" role="radiogroup" aria-label="消息密度">
              {([
                ["summary", "精简"],
                ["normal", "标准"],
                ["verbose", "详细"],
              ] as const).map(([val, label]) => {
                const active = form.transcriptDensity === val;
                return (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => update("transcriptDensity", val)}
                  >
                    {active && <motion.span layoutId="density-seg-thumb" className="settings-segmented-thumb" transition={NAV_SPRING} />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </Row>
      </Section>
      <section className="settings-layered-section">
        <h2>预览</h2>
        <div className="qj-reading-preview" style={{ fontSize: form.messageFontSize,
          gap: form.transcriptDensity === "normal" ? 14 : form.transcriptDensity === "summary" ? 7 : 21 }}>
          <p>已整理好本周的用户反馈。最常见的建议是简化照片导入流程。</p>
          <p>建议先在相册空白页增加一个清晰的导入入口。</p>
        </div>
      </section>
      <Section title="其他">
        <Row
          title="设置页面展示方式"
          description="选择在独立页面还是悬浮弹窗里打开设置。"
        >
          <LayoutGroup id="appearance-settings-mode-seg">
            <div className="settings-segmented" role="radiogroup" aria-label="设置页面展示方式">
              {([
                ["page", "独立页面"],
                ["modal", "居中弹窗"],
              ] as const).map(([val, label]) => {
                const active = normalizeSettingsDisplayMode(form.settingsDisplayMode) === val;
                return (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => update("settingsDisplayMode", val)}
                  >
                    {active && <motion.span layoutId="settings-mode-seg-thumb" className="settings-segmented-thumb" transition={NAV_SPRING} />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </Row>
        <Row title="显示思考过程" description="在回复上方显示可展开的思考内容。">
          <SettingsSwitch
            label="显示思考过程"
            checked={form.showThinking}
            onChange={(value) => update("showThinking", value)}
          />
        </Row>
      </Section>
    </>
  );
}
