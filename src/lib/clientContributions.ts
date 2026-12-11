/**
 * Storage behind the composer, menu and theme services: slash interceptors,
 * rewind handlers, menu items and themes. Plugins register through those
 * services; UI they draw goes through `ctx.slots`. Also home of `ctx.styles`.
 */
import { useSyncExternalStore } from "react";
import { Context, Service } from "@deepseek-ai/cordis";
import type { UiMessage } from "../types";
import type { AppearanceThemeDefinition } from "./appearanceCatalog";
import { injectPluginGlobalStyle } from "../kernel/runtime/pluginStyles";
import { ServiceEmitter, trackContextEffect } from "../kernel/services/shared";
import { injectPluginScopedStyle, recordClientRenderError, resolveContextPluginId } from "./clientPluginRuntime";
import type {
  AppearanceThemeInput,
  ClientContributionKind,
  ClientContributionKinds,
  ClientContributionsSnapshot,
  ClientMenuItemContribution,
  ClientRewindHandlerContribution,
  ClientSlashInterceptorContribution,
  WorkbenchSlotContext,
} from "./clientContributionTypes";

export type * from "./clientContributionTypes";

declare module "@deepseek-ai/cordis" {
  interface Context {
    styles: ClientStylesService;
  }
}

const CONTRIBUTION_KINDS = [
  "rewindHandlers", "slashInterceptors", "menuItems", "themes",
] as const satisfies readonly ClientContributionKind[];

type ContributionMaps = { [K in ClientContributionKind]: Map<string, ClientContributionKinds[K]> };

function sortByOrder<T extends { id: string; order?: number }>(items: Iterable<T>): T[] {
  return [...items].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

export class ClientContributionRegistry {
  private readonly maps = Object.fromEntries(
    CONTRIBUTION_KINDS.map((kind) => [kind, new Map()]),
  ) as unknown as ContributionMaps;
  private readonly changes = new ServiceEmitter("client-contributions");
  private snapshot: ClientContributionsSnapshot = this.buildSnapshot();

  private buildSnapshot(): ClientContributionsSnapshot {
    const next: Partial<Record<ClientContributionKind, readonly unknown[]>> = {};
    for (const kind of CONTRIBUTION_KINDS) {
      const values = this.maps[kind].values() as Iterable<{ id: string; order?: number }>;
      // Themes keep registration order so the Appearance picker stays stable.
      next[kind] = kind === "themes" ? [...values] : sortByOrder(values);
    }
    return next as ClientContributionsSnapshot;
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    this.changes.emit();
  }

  /** Register one contribution of `kind`; the returned disposer only removes this exact entry. */
  private add<K extends ClientContributionKind>(kind: K, item: ClientContributionKinds[K]): () => void {
    const map = this.maps[kind];
    map.set(item.id, item);
    this.emit();
    return () => {
      if (map.get(item.id) === item) {
        map.delete(item.id);
        this.emit();
      }
    };
  }

  registerRewindHandler(handler: ClientRewindHandlerContribution): () => void { return this.add("rewindHandlers", handler); }
  registerSlashInterceptor(interceptor: ClientSlashInterceptorContribution): () => void { return this.add("slashInterceptors", interceptor); }
  registerMenuItem(item: ClientMenuItemContribution): () => void { return this.add("menuItems", item); }
  registerTheme(theme: AppearanceThemeInput): () => void {
    const definition: AppearanceThemeDefinition = { ...theme, scope: theme.scope ?? "user" };
    return this.add("themes", definition);
  }

  hasRewindHandler(): boolean {
    return this.snapshot.rewindHandlers.length > 0;
  }

  async tryHandleRewind(message: UiMessage): Promise<boolean> {
    for (const handler of this.snapshot.rewindHandlers) {
      try {
        if (await handler.onRewindMessage(message)) {
          return true;
        }
      } catch (error) {
        recordClientRenderError(handler.pluginId, `rewind:${handler.id}`, error);
        console.error(`[qianji-client-plugins] rewind handler "${handler.id}" failed:`, error);
      }
    }
    return false;
  }

  openRewindTimeline(): boolean {
    for (const handler of this.snapshot.rewindHandlers) {
      if (typeof handler.onOpenTimeline === "function") {
        try {
          handler.onOpenTimeline();
          return true;
        } catch (error) {
          recordClientRenderError(handler.pluginId, `rewind-timeline:${handler.id}`, error);
          console.error(`[qianji-client-plugins] rewind timeline handler "${handler.id}" failed:`, error);
        }
      }
    }
    return false;
  }

  async tryHandleSlashCommand(name: string, rawArgs: string, context: WorkbenchSlotContext): Promise<boolean> {
    for (const item of this.snapshot.slashInterceptors) {
      try {
        if (await item.onSlashCommand(name, rawArgs, context)) {
          return true;
        }
      } catch (error) {
        recordClientRenderError(item.pluginId, `slash:${item.id}`, error);
        console.error(`[qianji-client-plugins] slash interceptor "${item.id}" failed:`, error);
      }
    }
    return false;
  }

  subscribe = (listener: () => void): (() => void) => this.changes.add(listener);

  getSnapshot = (): ClientContributionsSnapshot => this.snapshot;

  clear(): void {
    for (const kind of CONTRIBUTION_KINDS) this.maps[kind].clear();
    this.emit();
  }
}

/** Stylesheet injection service (`ctx.styles.inject` scoped, `ctx.styles.injectGlobal` in `@layer plugin-skin`). */
export class ClientStylesService extends Service {
  static provide = "styles";

  constructor(ctx: Context) {
    super(ctx, "styles");
  }

  private trackInjection(rawDispose: () => void): () => void {
    return trackContextEffect(this.ctx, rawDispose);
  }

  inject(css: string, key?: string): () => void {
    const pluginId = resolveContextPluginId(this.ctx) ?? "builtin";
    return this.trackInjection(injectPluginScopedStyle(pluginId, css, key));
  }

  injectGlobal(css: string, key?: string): () => void {
    const pluginId = resolveContextPluginId(this.ctx) ?? "builtin";
    return this.trackInjection(injectPluginGlobalStyle(pluginId, css, key));
  }
}

export const clientContributions = new ClientContributionRegistry();

export function useClientContributions(): ClientContributionsSnapshot {
  return useSyncExternalStore(clientContributions.subscribe, clientContributions.getSnapshot, clientContributions.getSnapshot);
}
