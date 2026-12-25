"use client";

import { useEffect, useState } from "react";
import { CubeIcon, CloudIcon } from "./Icons";
import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";
import { SearchEnginePicker } from "./SearchEnginePicker";

interface SetupModalProps {
  onSave: (name: string) => void;
}

type Step = "welcome" | "backend" | "search" | "model" | "done";

interface BackendProbe {
  /** "live" once we've heard back from a local backend */
  ollama: "checking" | "live" | "down";
  lmstudio: "checking" | "live" | "down";
  llamaserver: "checking" | "live" | "down";
}

const PROBE_TIMEOUT_MS = 1500;

/**
 * First-run onboarding. Four steps so a brand-new user lands in a usable
 * state without poking around in Settings:
 *
 *   1. Name (kept short — sets userProfile so the rest of the app boots).
 *   2. Backend detection (probes Ollama / LM Studio / llama-server in
 *      parallel; tells the user what's running on their machine + offers
 *      a cloud fallback link if nothing is).
 *   3. Search engine for the in-app browser (saved straight to settings;
 *      Brave is preselected).
 *   4. Model recommendation (suggests a known-good local 7B-coder model
 *      if Ollama is up; otherwise explains how to add an API key for cloud).
 *
 * "Skip & explore" is always available — onboarding shouldn't gate use.
 */
export function SetupModal({ onSave }: SetupModalProps) {
  const { t } = useT();
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  const [probes, setProbes] = useState<BackendProbe>({
    ollama: "checking",
    lmstudio: "checking",
    llamaserver: "checking",
  });

  // Kick off backend probes when we enter the backend step.
  useEffect(() => {
    if (step !== "backend") return;
    let cancelled = false;

    function probe(url: string, key: keyof BackendProbe) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS);
      fetch(url, { signal: ctl.signal })
        .then((r) => {
          if (cancelled) return;
          setProbes((p) => ({ ...p, [key]: r.ok ? "live" : "down" }));
        })
        .catch(() => {
          if (cancelled) return;
          setProbes((p) => ({ ...p, [key]: "down" }));
        })
        .finally(() => clearTimeout(t));
    }

    probe("http://localhost:11434/api/tags", "ollama");
    probe("http://localhost:1234/v1/models", "lmstudio");
    probe("http://localhost:8080/v1/models", "llamaserver");

    return () => {
      cancelled = true;
    };
  }, [step]);

  function handleNameSubmit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    // Don't call onSave here — it triggers the parent to set userProfile
    // non-null, which unmounts this modal immediately. We only commit the
    // profile at the *end* of the wizard (handleFinish / handleSkip).
    setStep("backend");
  }

  function handleFinish() {
    onSave(name.trim() || "friend");
    setStep("done");
  }

  function handleSkip() {
    onSave(name.trim() || "friend");
    setStep("done");
  }

  // Once we hand control back to the app, unmount this modal.
  if (step === "done") return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--m-bg)]">
      <div className="relative flex w-full max-w-[460px] flex-col gap-6 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-8 py-9 text-[var(--m-text)] mx-4">
        {/* Step indicator */}
        <div className="flex items-center justify-center gap-1.5">
          {(["welcome", "backend", "search", "model"] as Step[]).map((s) => (
            <span
              key={s}
              className={`h-[3px] w-6 rounded-full transition-colors ${
                step === s
                  ? "bg-[var(--m-accent)]"
                  : "bg-[var(--m-border)]"
              }`}
            />
          ))}
        </div>

        {step === "welcome" && (
          <>
            <div className="text-center">
              <h1 className="text-[20px] font-semibold">{t("setup.welcomeTitle")}</h1>
              <p className="mt-2 text-[13px] text-[var(--m-text-muted)]">
                {t("setup.welcomeBody")}
              </p>
            </div>
            <div className="flex w-full flex-col gap-3">
              <input
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleNameSubmit()}
                placeholder={t("setup.namePlaceholder")}
                className="border-b border-[var(--m-border)] bg-transparent pb-2 text-[15px] outline-none placeholder:text-[var(--m-text-faint)] focus:border-[var(--m-accent)] transition-colors"
              />
              <button
                type="button"
                onClick={handleNameSubmit}
                disabled={!name.trim()}
                className="w-full rounded-xl border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-6 py-2.5 text-[14px] text-[var(--m-accent)] transition-all hover:bg-[var(--m-accent)]/20 disabled:cursor-not-allowed disabled:opacity-30"
              >
                {t("setup.continue")}
              </button>
            </div>
          </>
        )}

        {step === "backend" && (
          <>
            <div className="text-center">
              <h1 className="text-[18px] font-semibold">{t("setup.backendTitle")}</h1>
              <p className="mt-2 text-[13px] text-[var(--m-text-muted)]">
                {t("setup.backendBody")}
              </p>
            </div>

            <div className="flex flex-col gap-2 text-[13px]">
              <BackendRow name="Ollama" hint="localhost:11434" status={probes.ollama} />
              <BackendRow name="LM Studio" hint="localhost:1234" status={probes.lmstudio} />
              <BackendRow name="llama-server" hint="localhost:8080" status={probes.llamaserver} />
            </div>

            {Object.values(probes).every((s) => s === "down") && (
              <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--m-text-muted)]">
                <Trans
                  i18nKey="setup.noBackend"
                  components={{
                    link: <a className="text-[var(--m-accent)] hover:underline" href="https://ollama.com" target="_blank" rel="noreferrer" />,
                    code: <code className="text-[var(--m-accent)]" dir="ltr" />,
                  }}
                />
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSkip}
                className="flex-1 rounded-xl border border-[var(--m-border)] bg-transparent px-4 py-2 text-[13px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)]"
              >
                {t("setup.skip")}
              </button>
              <button
                type="button"
                onClick={() => setStep("search")}
                className="flex-1 rounded-xl border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-4 py-2 text-[13px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
              >
                {t("setup.next")}
              </button>
            </div>
          </>
        )}

        {step === "search" && (
          <>
            <div className="text-center">
              <h1 className="text-[18px] font-semibold">{t("setup.searchTitle")}</h1>
              <p className="mt-2 text-[13px] text-[var(--m-text-muted)]">{t("setup.searchBody")}</p>
            </div>

            <SearchEnginePicker />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSkip}
                className="flex-1 rounded-xl border border-[var(--m-border)] bg-transparent px-4 py-2 text-[13px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)]"
              >
                {t("setup.skip")}
              </button>
              <button
                type="button"
                onClick={() => setStep("model")}
                className="flex-1 rounded-xl border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-4 py-2 text-[13px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
              >
                {t("setup.next")}
              </button>
            </div>
          </>
        )}

        {step === "model" && (
          <>
            <div className="text-center">
              <h1 className="text-[18px] font-semibold">{t("setup.recommendedTitle")}</h1>
              <p className="mt-2 text-[13px] text-[var(--m-text-muted)]">
                {t("setup.recommendedBody")}
              </p>
            </div>

            <div className="flex flex-col gap-3 text-[12.5px] leading-relaxed text-[var(--m-text-muted)]">
              {probes.ollama === "live" ? (
                <Recommendation
                  Icon={CubeIcon}
                  title={t("setup.ollamaTitle")}
                  body={
                    <>
                      {t("setup.ollamaTry")}
                      <ul className="mt-1.5 list-disc ps-5 text-[var(--m-text-muted)]">
                        <li>
                          <code className="text-[var(--m-accent)]" dir="ltr">qwen2.5-coder:7b</code> — {t("setup.modelFastest")}
                        </li>
                        <li>
                          <code className="text-[var(--m-accent)]" dir="ltr">deepseek-coder-v2:16b</code> — {t("setup.modelReasoning")}
                        </li>
                        <li>
                          <code className="text-[var(--m-accent)]" dir="ltr">nomic-embed-text</code> — {t("setup.modelEmbeddings")}
                        </li>
                      </ul>
                    </>
                  }
                />
              ) : (
                <Recommendation
                  Icon={CloudIcon}
                  title={t("setup.cloudTitle")}
                  body={
                    <>
                      <Trans i18nKey="setup.cloudAddKey" components={{ strong: <strong /> }} />
                      <ul className="mt-1.5 list-disc ps-5 text-[var(--m-text-muted)]">
                        <li>
                          <Trans i18nKey="setup.cloudGroq" components={{ strong: <strong />, em: <em /> }} />
                        </li>
                        <li>
                          <Trans i18nKey="setup.cloudClaude" components={{ strong: <strong /> }} />
                        </li>
                      </ul>
                    </>
                  }
                />
              )}

              <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2.5">
                <Trans
                  i18nKey="setup.tip"
                  components={{ strong: <strong className="text-[var(--m-text)]" />, em: <strong /> }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleFinish}
              className="w-full rounded-xl border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-6 py-2.5 text-[14px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
            >
              {t("setup.gotIt")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function BackendRow({
  name,
  hint,
  status,
}: {
  name: string;
  hint: string;
  status: BackendProbe[keyof BackendProbe];
}) {
  const { t } = useT();
  return (
    <div className="flex items-center justify-between rounded-lg border border-[var(--m-border-subtle)] bg-[var(--m-surface-2)] px-3 py-2">
      <div>
        <div className="font-medium text-[var(--m-text)]">{name}</div>
        <div className="text-[12px] text-[var(--m-text-faint)]">{hint}</div>
      </div>
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] ${
          status === "live" ? "text-[var(--m-text-muted)]" : "text-[var(--m-text-faint)]"
        }`}
      >
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full ${
            status === "live"
              ? "bg-[var(--m-local)]"
              : status === "checking"
                ? "animate-pulse bg-[var(--m-text-faint)]"
                : "border border-[var(--m-text-faint)]"
          }`}
        />
        {status === "live" ? t("setup.running") : status === "checking" ? t("setup.checking") : t("setup.notRunning")}
      </span>
    </div>
  );
}

function Recommendation({
  Icon,
  title,
  body,
}: {
  Icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--m-text)]">
        <Icon className="h-3.5 w-3.5 text-[var(--m-accent)]" />
        {title}
      </div>
      <div>{body}</div>
    </div>
  );
}
