"use client";

import { Analytics, type BeforeSend } from "@vercel/analytics/react";
import { usePathname } from "next/navigation";

// Payment links can contain a recipient, memo and amount. Only send public paths.
const publicPage = /^\/(?:app(?:\/demo)?|docs(?:\/(?:api|assets|errors|quickstart|quotes|recovery|signing|submission))?)?$/;
const pageOnly: BeforeSend = (event) => {
  if (event.type !== "pageview") return null;
  const url = new URL(event.url, window.location.origin);
  if (!publicPage.test(url.pathname)) return null;
  return { ...event, url: url.origin + url.pathname };
};

export function PageAnalytics() {
  const path = usePathname();
  if (process.env.NODE_ENV !== "production" || !publicPage.test(path))
    return null;
  return (
    <Analytics
      route={path}
      path={path}
      beforeSend={pageOnly}
      configString={process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG}
    />
  );
}
