import { NextRequest, NextResponse } from "next/server";
import { synthesizeLocal, MAC_VOICES, MAC_ARABIC_VOICES } from "@/lib/tts/localTts";

const ELEVENLABS_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
const DEFAULT_ELEVENLABS_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";
const DEFAULT_ELEVENLABS_MODEL = "eleven_flash_v2_5";

// Detect Arabic by scanning for Arabic Unicode ranges (Arabic, Arabic Supplement,
// Arabic Extended-A, Arabic Presentation Forms-A/B). If even ~25% of the
// alphabetic characters are Arabic, treat the text as Arabic.
function isArabic(text: string): boolean {
  const arabic = text.match(/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g);
  if (!arabic || arabic.length === 0) return false;
  const letters = text.match(/[\p{L}]/gu);
  if (!letters || letters.length === 0) return true;
  return arabic.length / letters.length > 0.25;
}

async function synthesizeWithElevenLabs(text: string, arabic: boolean): Promise<Response | null> {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) return null;

  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_ELEVENLABS_VOICE_ID;
  const modelId = process.env.ELEVENLABS_MODEL?.trim() || DEFAULT_ELEVENLABS_MODEL;
  const url = `${ELEVENLABS_TTS_URL}/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "xi-api-key": key,
    },
    body: JSON.stringify({
      text,
      model_id: modelId,
      ...(arabic ? { language_code: "ar" } : {}),
      voice_settings: {
        stability: 0.45,
        similarity_boost: 0.75,
        style: 0.2,
        use_speaker_boost: true,
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => "");
    console.warn(`[tts] ElevenLabs failed (${res.status}):`, err || res.statusText);
    return null;
  }

  const audio = await res.arrayBuffer();
  return new Response(audio, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "audio/mpeg",
      "Content-Length": String(audio.byteLength),
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest) {
  let body: { text?: string; voice?: string; forceLang?: "ar" | "en" };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const text = body.text?.trim();
  if (!text) return NextResponse.json({ error: "No text" }, { status: 400 });

  const arabic = body.forceLang === "ar" || (body.forceLang !== "en" && isArabic(text));
  const ttsProvider = process.env.ELEVENLABS_TTS_PROVIDER?.trim();
  if (ttsProvider === "elevenlabs") {
    try {
      const elevenLabsResponse = await synthesizeWithElevenLabs(text, arabic);
      if (elevenLabsResponse) return elevenLabsResponse;
    } catch (err) {
      console.warn("[tts] ElevenLabs unavailable, falling back:", err instanceof Error ? err.message : err);
    }
  }

  const requestedVoice = typeof body.voice === "string" ? body.voice.trim() : "";
  const voice = [...MAC_VOICES, ...MAC_ARABIC_VOICES].includes(requestedVoice) ? requestedVoice : undefined;
  try {
    const result = await synthesizeLocal(text, { arabic, voice });
    if (!result) {
      // No engine here: the client falls back to the browser's own speech.
      return NextResponse.json({ error: "No speech engine available on this computer" }, { status: 501 });
    }
    return new NextResponse(new Uint8Array(result.audio), {
      headers: {
        "Content-Type": result.mime,
        "Content-Length": String(result.audio.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "TTS failed";
    console.error("[tts] failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
