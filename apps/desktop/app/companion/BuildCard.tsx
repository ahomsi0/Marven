"use client";

// The box's view of a build or change: the step he is on and how far that is
// while the Agent works, a question when it needs the user, and the result
// with the preview one click away. The body scrolls; the buttons stay in view.

import type { BuildView } from "@/hooks/useCompanionBuild";
import type { CompanionSettingsPage } from "@/lib/companion/bridge";
import { useT } from "@/lib/i18n";
import { mainButton, secondButton } from "./boxParts";

export interface BuildCardHandlers {
  onStop: () => void;
  onAnswer: (accept: boolean) => void;
  /** Open (or bring up) the preview window on this project. */
  onShowPreview: () => void;
  onOpenInMarven: () => void;
  onOpenSettings: (page: CompanionSettingsPage) => void;
}

const isRunning = (view: BuildView) => view.phase === "preparing" || view.phase === "running";
const canShowProject = (view: BuildView) => !!view.root && (view.phase === "done" || view.steps > 0 || view.edit);

/** How a build is going, in a few words. */
export function useBuildTitle() {
  const { t } = useT();
  return ({ phase, name, edit }: BuildView) => {
    if (phase === "done") return t(edit ? "companion.build.editDoneTitle" : "companion.build.doneTitle", { name });
    if (phase === "stopped") return t("companion.build.stoppedTitle", { name });
    if (phase === "failed") return t("companion.build.failedTitle", { name });
    if (phase === "blocked") return t("companion.build.blockedTitle");
    return t(edit ? "companion.build.editing" : "companion.build.building", { name });
  };
}

export function BuildBody({ view }: { view: BuildView }) {
  const { t: typedT } = useT();
  // Keys come from state (progress labels), which the typed translator rejects.
  const t = typedT as unknown as (key: string, opts?: Record<string, unknown>) => string;
  const title = useBuildTitle();
  const { approval, tasks } = view;
  const titleClass = "font-medium first-letter:uppercase";

  if (approval) {
    return (
      <div aria-live="polite">
        <p className={titleClass}>{t(`companion.build.ask.${approval.kind}`)}</p>
        {approval.runsProjectCode && <p className="mt-0.5 text-ui text-[var(--m-text-muted)]">{t("companion.build.runsProjectCode")}</p>}
        {approval.detail && (
          <div dir="ltr" className="mt-2 rounded-lg bg-[var(--m-surface-2)] px-2.5 py-2 font-mono text-caption">
            <p className="whitespace-pre-wrap break-all">{approval.detail}</p>
            {approval.scripts && (
              <>
                <p className="mt-1.5 border-t border-[var(--m-border-subtle)] pt-1.5 font-sans text-[var(--m-text-muted)]">{t("companion.build.scriptsLabel")}</p>
                <p className="whitespace-pre-wrap break-all text-[var(--m-text-muted)]">{approval.scripts}</p>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  const queued = view.queue.map((request, i) => (
    <p key={i} className="truncate text-caption text-[var(--m-text-faint)]" title={request}>
      {t("companion.build.next", { request })}
    </p>
  ));

  if (isRunning(view)) {
    const what = t(view.label.key, view.label.params);
    const step = tasks
      ? t("companion.build.stepOf", { n: tasks.n, total: tasks.total, what: tasks.title })
      : view.steps > 0
        ? t("companion.build.stepLine", { n: view.steps, what })
        : what;
    return (
      <div aria-live="polite">
        <p className={`truncate ${titleClass}`}>{view.name}</p>
        <p className="truncate text-ui text-[var(--m-text-muted)]" title={step}>{step}</p>
        {tasks && (
          <div
            role="progressbar"
            aria-label={view.name}
            aria-valuemin={0}
            aria-valuemax={tasks.total}
            aria-valuenow={tasks.done}
            className="my-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--m-surface-3)]"
          >
            <div className="h-full rounded-full bg-[var(--m-accent)] transition-[width] duration-300" style={{ width: `${(tasks.done / tasks.total) * 100}%` }} />
          </div>
        )}
        {queued}
      </div>
    );
  }

  const more = view.phase === "done" ? view.summary : view.phase === "stopped" ? (canShowProject(view) ? t("companion.build.stoppedHint") : "") : view.error;
  return (
    <div>
      <p className={titleClass}>{title(view)}</p>
      {more && <p className="mt-0.5 whitespace-pre-wrap text-ui text-[var(--m-text-muted)]">{more}</p>}
      {queued}
    </div>
  );
}

export function BuildButtons({ view, handlers }: { view: BuildView; handlers: BuildCardHandlers }) {
  const { t } = useT();
  const { approval, settingsPage } = view;
  const running = isRunning(view);
  const showPreview = (className: string) => (
    <button type="button" onClick={handlers.onShowPreview} className={className}>{t("companion.build.showPreview")}</button>
  );
  const stop = <button type="button" onClick={handlers.onStop} className={secondButton}>{t("companion.build.stop")}</button>;

  if (approval) {
    return (
      <div className="mt-2.5 flex shrink-0 items-center gap-1.5">
        <button type="button" disabled={approval.sending} onClick={() => handlers.onAnswer(true)} className={mainButton}>{t("companion.build.allow")}</button>
        <button type="button" disabled={approval.sending} onClick={() => handlers.onAnswer(false)} className={secondButton}>{t("companion.build.deny")}</button>
        <span className="flex-1" />
        {stop}
      </div>
    );
  }
  if (!running && !settingsPage && !canShowProject(view)) return null;
  return (
    <div className="mt-2.5 flex shrink-0 flex-wrap items-center gap-1.5">
      {settingsPage && <button type="button" onClick={() => handlers.onOpenSettings(settingsPage)} className={mainButton}>{t("companion.openSettings")}</button>}
      {canShowProject(view) && showPreview(settingsPage ? secondButton : mainButton)}
      {running ? stop : canShowProject(view) && <button type="button" onClick={handlers.onOpenInMarven} className={secondButton}>{t("companion.build.openInMarven")}</button>}
    </div>
  );
}
