import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { reportFrontendError } from "../../lib/crashLogger";

export interface RegionErrorBoundaryProps {
  region: string;
  resetKey?: string | number | null;
  compact?: boolean;
  children: ReactNode;
}

interface RegionErrorBoundaryState {
  error: Error | null;
  prevResetKey: string | number | null | undefined;
}

/**
 * Fault boundary around major host UI regions (`Sidebar`, `Message`, `Composer`,
 * `RightWorkbench`, `BottomWorkbench`, `SettingsModal`) so a local rendering bug
 * never unmounts the entire window.
 */
export class RegionErrorBoundary extends Component<RegionErrorBoundaryProps, RegionErrorBoundaryState> {
  override state: RegionErrorBoundaryState = {
    error: null,
    prevResetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(error: unknown): Partial<RegionErrorBoundaryState> {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  static getDerivedStateFromProps(
    props: RegionErrorBoundaryProps,
    state: RegionErrorBoundaryState,
  ): Partial<RegionErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      return {
        error: null,
        prevResetKey: props.resetKey,
      };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    void reportFrontendError(`region-boundary:${this.props.region}`, error, {
      extraStack: info.componentStack ?? undefined,
    });
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <div
          role="alert"
          data-testid={`region-error-${this.props.region}`}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            padding: this.props.compact ? "6px 10px" : "12px 16px",
            margin: this.props.compact ? "4px 0" : "8px",
            borderRadius: "8px",
            background: "var(--qj-status-danger-bg, rgba(239, 68, 68, 0.08))",
            border: "1px solid var(--qj-status-danger-border, rgba(239, 68, 68, 0.28))",
            color: "var(--qj-text-primary, inherit)",
            fontSize: "12px",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <AlertTriangle size={14} aria-hidden="true" style={{ color: "var(--qj-status-danger, #dc2626)" }} />
            <span>
              {this.props.region} 区域渲染异常：{this.state.error.message}
            </span>
          </span>
          <button
            type="button"
            onClick={this.handleReset}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              padding: "3px 8px",
              borderRadius: "5px",
              border: "1px solid var(--qj-border-default, rgba(127, 127, 127, 0.35))",
              background: "transparent",
              color: "inherit",
              fontSize: "12px",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <RotateCw size={11} aria-hidden="true" />
            重试渲染
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}


