"use client";

import { useEffect, useState } from "react";
import { CloudIcon, CubeIcon } from "./Icons";
import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import type { AIProvider } from "@/types";
import type { LocalServer, LocalServerId } from "@/lib/localServers";
import { KEY_PROVIDER_IDS, KEY_PROVIDERS, type KeyProvider } from "@/lib/providerKeys";
import { AgentLayoutPicker } from "./AgentLayoutPicker";
import { Dropdown } from "./Dropdown";
import { PROVIDER_LABELS, shortModelName } from "./ModelSelector";
import { SearchEnginePicker } from "./SearchEnginePicker";
import { SetupKeyForm } from "./SetupKeyForm";

/** What Marven answers with after setup. A model is only named for an AI on this computer; an online one uses its default. */
export interface SetupStart {
  provider: AIProvider;
  model?: string;
}

interface SetupModalProps {
  onSave: (name: string, start: SetupStart | null) => void;
}

type Step = "welcome" | "backend" | "search" | "layout" | "model" | "done";

const LOCAL_ROWS: { id: LocalServerId; address: string }[] = [
  { id: "ollama", address: "localhost:11434" },
  { id: "lmstudio", address: "localhost:1234" },
  { id: "llamaserver", address: "localhost:8080" },
];

type SavedSettings = Record<string, unknown> & { enabledProviders?: Record<string, boolean> };
interface SettingsBridge {
  getSettings: () => Promise<SavedSettings>;
  saveSettings: (patch: Record<string, unknown>) => Promise<unknown>;
}
const settingsBridge = () => (window as unknown as { marvenElectron?: SettingsBridge }).marvenElectron;

/** Some providers are off until they're wanted, which would hide them from the model menu. */
async function turnOn(providers: AIProvider[], patch: Record<string, unknown> = {}): Promise<void> {
  const bridge = settingsBridge();
  if (!bridge) return;
  const saved = (await bridge.getSettings()).enabledProviders ?? {};
  await bridge.saveSettings({ ...patch, enabledProviders: { ...saved, ...Object.fromEntries(providers.map((p) => [p, true])) } });
  window.dispatchEvent(new CustomEvent("marven:settings-changed"));
}

/**
 * First-run onboarding. Five steps so a brand-new user lands in a usable
 * state without poking around in Settings:
 *
 *   1. Name (kept short — sets userProfile so the rest of the app boots).
 *   2. AI apps on this computer (Ollama, LM Studio, llama-server), asked
 *      through Marven's own server because LM Studio refuses the window.
 *   3. Search engine for the in-app browser (saved straight to settings;
 *      Brave is preselected).
 *   4. How the agent's page is arranged: Hybrid (preselected) or Chat first.
 *   5. The model: what was found on this computer, and a place to add a key
 *      for an online provider. Says which one Marven starts with, and where
 *      messages go with it.
 *
 * "Skip & explore" is always available — onboarding shouldn't gate use.
 */
export function SetupModal({ onSave }: SetupModalProps) {
  const { t } = useT();
  useOverlayGuard();
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  // null while looking.
  const [servers, setServers] = useState<LocalServer[] | null>(null);
  const [look, setLook] = useState(0);
  const [keyProvider, setKeyProvider] = useState<KeyProvider>("groq");
  // Providers with a saved key: from an earlier install, or added here (the last one added is the one to start with).
  const [savedKeys, setSavedKeys] = useState<KeyProvider[]>([]);
  const [addedKey, setAddedKey] = useState<KeyProvider | null>(null);

  useEffect(() => {
    let live = true;
    settingsBridge()?.getSettings()
      .then((s) => { if (live) setSavedKeys(KEY_PROVIDER_IDS.filter((p) => s[`${KEY_PROVIDERS[p].setting}Configured`] === true)); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const lookForServers = step === "backend" || look > 0;
  useEffect(() => {
    if (!lookForServers) return;
    const ctl = new AbortController();
    setServers(null);
    fetch("/api/backends", { signal: ctl.signal })
      .then((r) => r.json())
      .then((data: { servers?: LocalServer[] }) => setServers(data.servers ?? []))
      .catch(() => { if (!ctl.signal.aborted) setServers([]); });
    return () => ctl.abort();
  }, [lookForServers, look]);

  const running = servers?.filter((s) => s.running) ?? [];
  const ready = running.find((s) => s.models.length > 0);
  // A key added just now is a choice; otherwise what's on this computer comes first.
  const start: SetupStart | null = addedKey
    ? { provider: addedKey }
    : ready
      ? { provider: ready.id, model: ready.models[0] }
      : savedKeys[0]
        ? { provider: savedKeys[0] }
        : null;

  async function saveKey(provider: KeyProvider, key: string) {
    await turnOn([provider], { [KEY_PROVIDERS[provider].setting]: key });
    setSavedKeys((prev) => [...prev.filter((p) => p !== provider), provider]);
    setAddedKey(provider);
  }

  function handleNameSubmit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    // Don't call onSave here — it triggers the parent to set userProfile
    // non-null, which unmounts this modal immediately. We only commit the
    // profile at the *end* of the wizard (handleFinish / handleSkip).
    setStep("backend");
  }

  function handleFinish() {
    // Only makes them show in the model menu, so a failure isn't worth stopping for.
    const on: AIProvider[] = [...running.map((r) => r.id), ...(start ? [start.provider] : [])];
    if (on.length > 0) void turnOn(on).catch(() => {});
    onSave(name.trim() || "friend", start);
    setStep("done");
  }

  // Once we hand control back to the app, unmount this modal.
  if (step === "done") return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--m-bg)]">
      <div className="relative flex max-h-full w-full max-w-[460px] flex-col overflow-y-auto gap-6 rounded-2xl border border-[var(--m-border)] bg-[var(--m-surface)] px-8 py-9 text-[var(--m-text)] mx-4">
        {/* Step indicator */}
        <div className="flex items-center justify-center gap-1.5">
          {(["welcome", "backend", "search", "layout", "model"] as Step[]).map((s) => (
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

            <div className="flex flex-col gap-2 text-[13px]" aria-live="polite">
              {LOCAL_ROWS.map(({ id, address }) => {
                const found = servers?.find((s) => s.id === id);
                return (
                  <BackendRow
                    key={id}
                    name={PROVIDER_LABELS[id]}
                    hint={found?.address ?? address}
                    status={!servers ? "checking" : !found?.running ? "down" : found.models.length > 0 ? "live" : "empty"}
                  />
                );
              })}
            </div>

            {servers && !ready && (
              <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--m-text-muted)]">
                <Trans
                  i18nKey={running.length > 0 ? "setup.noModel" : "setup.noBackend"}
                  components={{
                    link: <a className="text-[var(--m-accent)] hover:underline" href="https://ollama.com" target="_blank" rel="noreferrer" />,
                    code: <code className="text-[var(--m-accent)]" dir="ltr" />,
                  }}
                />{" "}
                <button type="button" onClick={() => setLook((n) => n + 1)} className="text-[var(--m-accent)] underline underline-offset-2">
                  {t("setup.checkAgain")}
                </button>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleFinish}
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
                onClick={handleFinish}
                className="flex-1 rounded-xl border border-[var(--m-border)] bg-transparent px-4 py-2 text-[13px] text-[var(--m-text-muted)] hover:bg-[var(--m-surface-2)]"
              >
                {t("setup.skip")}
              </button>
              <button
                type="button"
                onClick={() => setStep("layout")}
                className="flex-1 rounded-xl border border-[var(--m-accent)]/30 bg-[var(--m-accent)]/10 px-4 py-2 text-[13px] text-[var(--m-accent)] hover:bg-[var(--m-accent)]/20"
              >
                {t("setup.next")}
              </button>
            </div>
          </>
        )}

        {step === "layout" && (
          <>
            <div className="text-center">
              <h1 className="text-[18px] font-semibold">{t("setup.layoutTitle")}</h1>
              <p className="mt-2 text-[13px] text-[var(--m-text-muted)]">{t("setup.layoutBody")}</p>
            </div>

            <AgentLayoutPicker />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleFinish}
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
              {ready && (
                <Recommendation
                  Icon={CubeIcon}
                  title={t("setup.localReady", { app: PROVIDER_LABELS[ready.id] })}
                  body={t("setup.localReadyBody", { count: ready.models.length })}
                />
              )}
              <Recommendation
                Icon={CloudIcon}
                title={t("setup.cloudTitle")}
                body={
                  <>
                    <p className="mb-2">{t("setup.cloudBody")}</p>
                    <Dropdown
                      aria-label={t("setup.provider")}
                      value={keyProvider}
                      onChange={setKeyProvider}
                      options={KEY_PROVIDER_IDS.map((p) => ({ value: p, label: KEY_PROVIDERS[p].name, description: t(`setup.about_${p}`) }))}
                      className="mb-2 w-full"
                    />
                    <SetupKeyForm
                      key={keyProvider}
                      provider={keyProvider}
                      canSave={!!settingsBridge()}
                      saved={savedKeys.includes(keyProvider)}
                      onSave={(key) => saveKey(keyProvider, key)}
                    />
                  </>
                }
              />

              <div className="rounded-lg border border-[var(--m-border)] bg-[var(--m-surface-2)] px-3 py-2.5" aria-live="polite">
                {!start ? t("setup.startNone") : (
                  <>
                    <strong className="text-[var(--m-text)]">
                      {t("setup.startWith", { name: start.model ? `${PROVIDER_LABELS[start.provider]} · ${shortModelName(start.model)}` : PROVIDER_LABELS[start.provider] })}
                    </strong>{" "}
                    {start.model && ready?.onThisComputer
                      ? t("setup.staysHere")
                      : t("setup.goesTo", { name: start.model ? ready?.address : PROVIDER_LABELS[start.provider] })}{" "}
                    {t("setup.switchLater")}
                  </>
                )}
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
  /** "empty": running, without a model it can chat with. */
  status: "checking" | "live" | "empty" | "down";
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
          status === "live" || status === "empty" ? "text-[var(--m-text-muted)]" : "text-[var(--m-text-faint)]"
        }`}
      >
        <span
          aria-hidden
          className={`h-1.5 w-1.5 rounded-full ${
            status === "live"
              ? "bg-[var(--m-local)]"
              : status === "checking"
                ? "animate-pulse bg-[var(--m-text-faint)]"
                : status === "empty" ? "bg-[var(--m-warn)]"
                : "border border-[var(--m-text-faint)]"
          }`}
        />
        {status === "live" ? t("setup.running") : status === "checking" ? t("setup.checking") : status === "empty" ? t("setup.runningEmpty") : t("setup.notRunning")}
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
