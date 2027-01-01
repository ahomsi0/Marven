"use client";

import { Component, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { quietButton } from "./settings/styles";

function Fallback({ onRetry, fill }: { onRetry: () => void; fill?: boolean }) {
  const { t } = useT();
  return (
    <div role="alert" className={fill ? "flex h-full min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center" : "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--m-border-subtle)] px-3 py-2"}>
      <p className="text-ui text-[var(--m-text-muted)]">{t("crash.part")}</p>
      <button type="button" onClick={onRetry} className={quietButton}>
        {t("crash.retry")}
      </button>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** Take the place of a whole panel rather than of one message. */
  fill?: boolean;
  /** When this changes, what failed gets another chance by itself. */
  resetKey?: unknown;
}

/** Keeps a display error in one message or panel from taking down the window. */
export class ErrorBoundary extends Component<Props, { failed: boolean; resetKey: unknown }> {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: { failed: boolean; resetKey: unknown }) {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <Fallback fill={this.props.fill} onRetry={() => this.setState({ failed: false })} />;
  }
}
