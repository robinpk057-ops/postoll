// Auth type: (a) user session (admin-only via verifyAdminRequest)
import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyAdminRequest } from "@/lib/security/guards";

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v25.0";

const testReelBodySchema = z
  .object({
    videoUrl: z.string().trim().url().max(2048),
    caption: z.string().trim().max(2200).optional().default(""),
  })
  .strict();

function getEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is missing from environment configuration`);
  }
  return value;
}

async function graphRequest(
  url: string,
  options?: RequestInit
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};

  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const errObj =
      typeof data.error === "object" && data.error !== null
        ? (data.error as Record<string, unknown>)
        : null;
    const message =
      typeof errObj?.message === "string"
        ? errObj.message
        : typeof data.message === "string"
        ? data.message
        : "Instagram API request failed.";
    throw new Error(message);
  }

  return data;
}

export async function POST(request: Request) {
  const adminCheck = await verifyAdminRequest();
  if (!adminCheck.ok) {
    return NextResponse.json(
      { error: adminCheck.error },
      { status: adminCheck.status }
    );
  }

  try {
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = testReelBodySchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { videoUrl, caption } = parsed.data;

    if (!videoUrl.startsWith("https://")) {
      return NextResponse.json(
        { error: "Instagram requires a publicly accessible HTTPS video URL." },
        { status: 400 }
      );
    }

    const accessToken = getEnv("INSTAGRAM_ACCESS_TOKEN");
    const instagramUserId = getEnv("INSTAGRAM_USER_ID");

    const containerParams = new URLSearchParams();
    containerParams.set("media_type", "REELS");
    containerParams.set("video_url", videoUrl);
    containerParams.set("share_to_feed", "true");
    if (caption) {
      containerParams.set("caption", caption);
    }
    containerParams.set("access_token", accessToken);

    const containerUrl = `https://graph.instagram.com/${GRAPH_VERSION}/${instagramUserId}/media?${containerParams.toString()}`;
    const container = await graphRequest(containerUrl, { method: "POST" });

    const creationId = typeof container.id === "string" ? container.id : "";
    if (!creationId) {
      throw new Error("Instagram did not return a Reel container ID.");
    }

    let status = "";
    let statusMessage = "";
    const maxAttempts = 30;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const statusUrl = `https://graph.instagram.com/${GRAPH_VERSION}/${creationId}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`;
      const statusResponse = await graphRequest(statusUrl, { method: "GET" });

      status = typeof statusResponse.status_code === "string" ? statusResponse.status_code : "";
      statusMessage = typeof statusResponse.status === "string" ? statusResponse.status : "";

      if (status === "FINISHED") {
        break;
      }

      if (status === "ERROR" || status === "EXPIRED") {
        throw new Error(
          statusMessage || `Instagram Reel processing failed with status ${status}.`
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 5000));
    }

    if (status !== "FINISHED") {
      throw new Error(
        "Instagram Reel is still processing. Try publishing again shortly."
      );
    }

    const publishParams = new URLSearchParams();
    publishParams.set("creation_id", creationId);
    publishParams.set("access_token", accessToken);

    const publishUrl = `https://graph.instagram.com/${GRAPH_VERSION}/${instagramUserId}/media_publish?${publishParams.toString()}`;
    const published = await graphRequest(publishUrl, { method: "POST" });

    const mediaId = typeof published.id === "string" ? published.id : "";
    if (!mediaId) {
      throw new Error("Instagram did not return a published media ID.");
    }

    return NextResponse.json({
      success: true,
      mediaId,
      creationId,
      message: "Instagram Reel published successfully.",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to publish Instagram Reel.",
      },
      { status: 500 }
    );
  }
}
