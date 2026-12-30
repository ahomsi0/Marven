"use client";

import Link from "next/link";
import { PLATFORM_ICON, PLATFORM_NOTE } from "@/components/DownloadButton";
import { HeroWindow } from "@/components/HeroWindow";
import { DownloadIcon } from "@/components/Icons";
import { MiniMeSprite } from "@/components/MiniMeSprite";
import { PLATFORM_LABEL } from "@/lib/platform";
import type { ReleaseInfo } from "@/lib/releases";
import { REPO_URL } from "@/lib/site";
import { usePlatform, useRelease } from "@/lib/useRelease";
import { Orb, Pines, Scenery } from "./HeroScene";

const LINK = "underline decoration-current/30 underline-offset-4 transition hover:decoration-current";

/** Mini Me's world: pixel-art hills behind the app, and Mini Me strolling along the top of its window. */
export function Hero({ release: initial }: { release: ReleaseInfo }) {
  const release = useRelease(initial);
  const platform = usePlatform();
  const Icon = platform ? PLATFORM_ICON[platform] : DownloadIcon;
  return (
    <section className="relative -mt-16 overflow-hidden px-4 pb-36 pt-28 sm:px-6 sm:pt-32 lg:px-10 xl:pb-24">
      <Scenery />
      {/* Lets the pointer through to the moon beside the words. */}
      <div className="pointer-events-none relative mx-auto max-w-[64rem] *:pointer-events-auto">
        <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
          <h1 className="reveal text-[2.9rem] font-semibold leading-[1] tracking-[-0.04em] text-ink sm:text-[4.2rem]">
            Code with company.
          </h1>
          <p
            className="reveal mb-7 mt-5 max-w-[34rem] text-balance text-lg leading-relaxed text-ink-2"
            style={{ animationDelay: "90ms" }}
          >
            Marven is a code editor with an agent that works beside you. Tell it what to change, and check it before it
            lands.
          </p>
          <div className="reveal flex flex-col items-center gap-4" style={{ animationDelay: "160ms" }}>
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
              <a
                href={platform ? release.downloads[platform].url : "/download"}
                className="inline-flex h-12 items-center gap-2.5 whitespace-nowrap rounded-full bg-ink px-6 text-[0.98rem] font-medium text-bg transition hover:opacity-90"
              >
                <Icon size={18} />
                {platform ? `Download for ${PLATFORM_LABEL[platform]}` : "Download Marven"}
              </a>
              <a href={REPO_URL} className={`text-[0.98rem] text-ink-2 ${LINK}`}>
                View source
              </a>
            </div>
            <p className="text-[13px] text-ink-2">
              Free{release.version ? `, v${release.version}` : ""}
              {platform ? ` for ${PLATFORM_NOTE[platform]}` : ""}.{" "}
              <Link href="/download" className={LINK}>
                Other systems
              </Link>
              {platform === "mac" && (
                <>
                  {" · "}
                  <Link href="/download#macos" className={LINK}>
                    Opening it the first time
                  </Link>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="reveal relative mt-32 sm:mt-36" style={{ animationDelay: "240ms" }}>
          <div className="px-stroll absolute bottom-full left-0 z-10 w-full">
            <a href="#mini-me" aria-label="Meet Mini Me" className="px-turn block w-fit">
              <MiniMeSprite state="walk" className="[--mm-scale:2] xl:[--mm-scale:3]" />
            </a>
          </div>
          {/* Too narrow for a sky beside the words: the moon hangs above the app and sets behind it. */}
          <Orb className="absolute bottom-full right-0 xl:hidden" />
          <div className="relative">
            <HeroWindow />
          </div>
        </div>
      </div>
      <Pines />
    </section>
  );
}
