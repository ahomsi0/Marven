import { DownloadCta } from "@/components/DownloadButton";
import { HeroWindow } from "@/components/HeroWindow";
import { MiniMeSprite } from "@/components/MiniMeSprite";
import type { ReleaseInfo } from "@/lib/releases";
import { REPO_URL } from "@/lib/site";

/** The words stay short and to the side, so the app itself is on the first screen. */
export function Hero({ release }: { release: ReleaseInfo }) {
  return (
    <section className="relative -mt-16 px-4 pb-20 pt-28 sm:px-6 sm:pt-32 lg:px-10">
      <div className="mx-auto max-w-[88rem]">
        <div className="grid items-end gap-x-16 gap-y-7 lg:grid-cols-[minmax(0,1fr)_27rem]">
          <h1 className="reveal max-w-[13ch] text-[2.7rem] font-semibold leading-[1] tracking-[-0.045em] text-ink sm:text-6xl xl:text-[5rem]">
            A code editor with an agent built in.
          </h1>
          <div className="reveal" style={{ animationDelay: "90ms" }}>
            <p className="mb-6 text-pretty text-[1.05rem] leading-relaxed text-mute">
              Ask for a change and watch it happen in your files, terminal and browser. Use your own model, or run one on
              your computer.
            </p>
            <DownloadCta start release={release} secondary={{ href: REPO_URL, label: "View source" }} />
          </div>
        </div>
        <div className="reveal relative mt-16 lg:mt-14" style={{ animationDelay: "180ms" }}>
          <a href="#mini-me" aria-label="Meet Mini Me" className="absolute bottom-full left-6 z-10 sm:left-10">
            <MiniMeSprite state="sit" className="[--mm-scale:1]" />
          </a>
          <HeroWindow />
        </div>
      </div>
    </section>
  );
}
