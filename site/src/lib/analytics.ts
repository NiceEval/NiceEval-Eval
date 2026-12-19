import mixpanel from "mixpanel-browser";

const MIXPANEL_TOKEN = "14c603c0395d0b067171c8cd6ef2c871";

export function initAnalytics() {
  if (!import.meta.env.PROD) return;
  mixpanel.init(MIXPANEL_TOKEN, {
    autocapture: true,
    record_sessions_percent: 100,
    track_pageview: true,
    persistence: "localStorage",
  });
}

export function track(event: string, props?: Record<string, unknown>) {
  if (!import.meta.env.PROD) return;
  mixpanel.track(event, props);
}
