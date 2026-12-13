"use client";

import { useEffect } from "react";
import posthog from "posthog-js";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Invite links carry a secret code; never send it to analytics.
const scrub = (url: string) => url.replace(/\/invite\/[^/?#]+/, "/invite/[code]");

/** PostHog (EU) + Vercel Analytics/Speed Insights. Money data must never leave: all text is masked. */
export default function Telemetry() {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || posthog.__loaded) return;
    posthog.init(key, {
      api_host: "https://eu.i.posthog.com",
      defaults: "2026-08-30",
      person_profiles: "identified_only",
      mask_all_text: true, // autocapture: no element text (amounts, names)
      mask_all_element_attributes: true,
      capture_exceptions: true,
      session_recording: { maskAllInputs: true, maskTextSelector: "*" },
      before_send: (event) => {
        if (!event) return event;
        for (const k of ["$current_url", "$pathname", "$referrer", "$initial_current_url", "$initial_pathname"]) {
          const v = event.properties[k];
          if (typeof v === "string") event.properties[k] = scrub(v);
        }
        return event;
      },
    });
  }, []);

  return (
    <>
      <Analytics beforeSend={(e) => ({ ...e, url: scrub(e.url) })} />
      <SpeedInsights beforeSend={(e) => ({ ...e, url: scrub(e.url) })} />
    </>
  );
}
