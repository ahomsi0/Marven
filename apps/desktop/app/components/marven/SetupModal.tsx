"use client";

import { useEffect, useState } from "react";
import { Icon, type IconName } from "./Icons";
import { Trans } from "react-i18next";
import { useT } from "@/lib/i18n";
import { useOverlayGuard } from "@/lib/overlays";
import type { AIProvider } from "@/types";
import type { LocalServer, LocalServerId } from "@/lib/localServers";
import { KEY_PROVIDER_IDS, KEY_PROVIDERS, type KeyProvider } from "@/lib/providerKeys";
import { AgentLayoutPicker } from "./AgentLayoutPicker";
import { Dropdown } from "./Dropdown";
import { MarvenLogo } from "./MarvenLogo";
import { PROVIDER_LABELS, shortModelName } from "./ModelSelector";
import { SearchEnginePicker } from "./SearchEnginePicker";
import { SetupKeyForm } from "./SetupKeyForm";
import { inputClass, mainButton, noteClass, plainButton, rowTitle } from "./settings/styles";

/** What Marven answers with after setup. A model is only named for an AI on this computer; an online one uses its default. */
export interface SetupStart {
  provider: AIProvider;
  model?: string;
}

interface SetupModalProps {
  onSave: (name: string, start: SetupStart | null) => void;
}

const STEPS = ["welcome", "backend", "search", "layout", "model"] as const;
type Step = (typeof STEPS)[number] | "done";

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

  const next = (to: Step) => (
    <div className="flex justify-between gap-2">
      <button type="button" onClick={handleFinish} className={`-ms-3 ${plainButton}`}>{t("setup.skip")}</button>
      <button type="button" onClick={() => setStep(to)} className={`min-w-24 ${mainButton}`}>{t("setup.next")}</button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--m-bg)] p-4">
      <div className="dialog-in flex max-h-full w-full max-w-[480px] flex-col gap-6 overflow-y-auto rounded-2xl border border-[var(--m-border-subtle)] bg-[var(--m-surface)] p-8 text-[var(--m-text)] shadow-2xl">
        <div className="flex items-center justify-between">
          <MarvenLogo size={36} className="-ms-[5px]" decorative thinking={step === "backend" && !servers} />
          {/* How far along this is */}
          <div aria-hidden className="flex gap-1.5">
            {STEPS.map((s) => (
              <span key={s} className={`h-1 w-5 rounded-full transition-colors ${step === s ? "bg-[var(--m-accent)]" : "bg-[var(--m-surface-3)]"}`} />
            ))}
          </div>
        </div>

        {step === "welcome" && (
          <>
            <StepTitle title={t("setup.welcomeTitle")} body={t("setup.welcomeBody")} />
            <div className="flex flex-col gap-4">
              <input
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleNameSubmit()}
                placeholder={t("setup.namePlaceholder")}
                aria-label={t("setup.namePlaceholder")}
                className={inputClass}
              />
              <button type="button" onClick={handleNameSubmit} disabled={!name.trim()} className={`min-w-24 self-end ${mainButton}`}>
                {t("setup.continue")}
              </button>
            </div>
          </>
        )}

        {step === "backend" && (
          <>
            <StepTitle title={t("setup.backendTitle")} body={t("setup.backendBody")} />

            <div className="divide-y divide-[var(--m-border-subtle)]" aria-live="polite">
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
              <div className={noteClass}>
                <Trans
                  i18nKey={running.length > 0 ? "setup.noModel" : "setup.noBackend"}
                  components={{
                    link: <a className="text-[var(--m-link)] hover:underline" href="https://ollama.com" target="_blank" rel="noreferrer" />,
                    code: <code className="font-mono text-caption text-[var(--m-text)]" dir="ltr" />,
                  }}
                />{" "}
                <button type="button" onClick={() => setLook((n) => n + 1)} className="font-medium text-[var(--m-link)] hover:underline">
                  {t("setup.checkAgain")}
                </button>
              </div>
            )}

            {next("search")}
          </>
        )}

        {step === "search" && (
          <>
            <StepTitle title={t("setup.searchTitle")} body={t("setup.searchBody")} />
            <SearchEnginePicker />
            {next("layout")}
          </>
        )}

        {step === "layout" && (
          <>
            <StepTitle title={t("setup.layoutTitle")} body={t("setup.layoutBody")} />
            <AgentLayoutPicker />
            {next("model")}
          </>
        )}

        {step === "model" && (
          <>
            <StepTitle title={t("setup.recommendedTitle")} body={t("setup.recommendedBody")} />

            {ready && (
              <Recommendation icon="cube" title={t("setup.localReady", { app: PROVIDER_LABELS[ready.id] })}>
                <p>{t("setup.localReadyBody", { count: ready.models.length })}</p>
              </Recommendation>
            )}
            <Recommendation icon="cloud" title={t("setup.cloudTitle")}>
              <p className="mb-3">{t("setup.cloudBody")}</p>
              <Dropdown
                aria-label={t("setup.provider")}
                value={keyProvider}
                onChange={setKeyProvider}
                options={KEY_PROVIDER_IDS.map((p) => ({ value: p, label: KEY_PROVIDERS[p].name, description: t(`setup.about_${p}`) }))}
                className="mb-3 w-full"
              />
              <SetupKeyForm
                key={keyProvider}
                provider={keyProvider}
                canSave={!!settingsBridge()}
                saved={savedKeys.includes(keyProvider)}
                onSave={(key) => saveKey(keyProvider, key)}
              />
            </Recommendation>

            <div className={noteClass} aria-live="polite">
              {!start ? t("setup.startNone") : (
                <>
                  <strong className="font-medium text-[var(--m-text)]">
                    {t("setup.startWith", { name: start.model ? `${PROVIDER_LABELS[start.provider]} · ${shortModelName(start.model)}` : PROVIDER_LABELS[start.provider] })}
                  </strong>{" "}
                  {start.model && ready?.onThisComputer
                    ? t("setup.staysHere")
                    : t("setup.goesTo", { name: start.model ? ready?.address : PROVIDER_LABELS[start.provider] })}{" "}
                  {t("setup.switchLater")}
                </>
              )}
            </div>

            <button type="button" onClick={handleFinish} className={`self-end ${mainButton}`}>
              {t("setup.gotIt")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function StepTitle({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h1 className="text-page font-semibold">{title}</h1>
      <p className="mt-1.5 text-row text-[var(--m-text-muted)]">{body}</p>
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
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className={rowTitle}>{name}</div>
        <div dir="ltr" className="truncate text-caption text-[var(--m-text-muted)] rtl:text-end">{hint}</div>
      </div>
      <span className="inline-flex shrink-0 items-center gap-2 text-ui text-[var(--m-text-muted)]">
        <span
          aria-hidden
          className={`h-2 w-2 rounded-full ${
            status === "live"
              ? "bg-[var(--m-success)]"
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

function Recommendation({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-ui text-[var(--m-text-muted)]">
      <Icon name={icon} className="mt-0.5 h-[18px] w-[18px]" />
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 text-row font-medium text-[var(--m-text)]">{title}</div>
        {children}
      </div>
    </div>
  );
}
