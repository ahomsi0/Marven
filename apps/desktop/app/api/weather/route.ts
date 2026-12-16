import { NextResponse } from "next/server";
import { temperatureUnitFor, wmoCodeToDescription } from "@/lib/weather";

export async function GET() {
  try {
    const locationRes = await fetch("https://ipapi.co/json/", {
      headers: { "User-Agent": "Marven/1.0" },
    });
    if (!locationRes.ok) throw new Error("Location fetch failed");
    const location = await locationRes.json();

    const { latitude, longitude, city, country_code } = location as {
      latitude: number;
      longitude: number;
      city: string;
      country_code?: string;
    };
    const unit = temperatureUnitFor(country_code);

    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weathercode,windspeed_10m&temperature_unit=${unit === "F" ? "fahrenheit" : "celsius"}`;
    const weatherRes = await fetch(weatherUrl);
    if (!weatherRes.ok) throw new Error("Weather fetch failed");
    const weatherData = await weatherRes.json();

    const current = weatherData.current as {
      temperature_2m: number;
      weathercode: number;
    };

    const temp = Math.round(current.temperature_2m);
    const description = wmoCodeToDescription(current.weathercode);

    return NextResponse.json(
      { city: city ?? "Unknown", temp, description, unit },
      { headers: { "Cache-Control": "max-age=1800" } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
