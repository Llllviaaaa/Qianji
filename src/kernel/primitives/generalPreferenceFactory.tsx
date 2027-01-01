import { createElement, lazy, Suspense, type ReactElement } from "react";
import type { SlotComponentProps } from "../slots";
import type { HostSettingsPageFactoryProps } from "./hostComponentFactories";
import { useLiveAppSettingsForm } from "./hostSettingsForm";

const GeneralPage = lazy(() => import("../../components/settings/GeneralSettingsPage").then(m => ({ default: m.GeneralPage })));
const ShortcutPreferences = lazy(() => import("../../components/settings/PreferencePages").then(m => ({ default: m.ShortcutsPage })));
const NotificationPreferences = lazy(() => import("../../components/settings/PreferencePages").then(m => ({ default: m.NotificationsPage })));

export function HostGeneralSettingsFactory({ featurePage }: SlotComponentProps<HostSettingsPageFactoryProps, "root">): ReactElement {
  const { form, update } = useLiveAppSettingsForm();
  const page = featurePage === "shortcuts" ? ShortcutPreferences
    : featurePage === "notifications" ? NotificationPreferences : GeneralPage;
  return <Suspense fallback={<div role="status">正在加载…</div>}>{createElement(page, { form, update })}</Suspense>;
}
