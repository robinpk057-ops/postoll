import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/admin",
          "/accounts",
          "/workflows",
          "/calendar",
          "/history",
          "/settings",
          "/analytics",
          "/automatic-posting",
          "/create",
          "/content",
          "/approve/",
          "/auth/",
        ],
      },
    ],
    sitemap: "https://postoll.com/sitemap.xml",
  };
}
