// Auth type: (a) user session via requireAuthenticatedUser
import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuthenticatedUser } from "@/lib/api-guard";

const saveContentPlanSchema = z
  .object({
    title: z.string().trim().max(300).optional(),
    concept: z.string().trim().max(2000).optional(),
    creativeIntent: z.string().trim().max(2000).optional(),
    imageDirection: z.string().trim().max(2000).optional(),
    caption: z.string().trim().max(3000).optional(),
    hashtags: z.array(z.string().trim().max(120)).max(30).optional(),
  })
  .passthrough();

const saveContentBodySchema = z
  .object({
    type: z.enum(["post", "reel"]).optional(),
    idea: z.string().trim().max(2000).optional(),
    plan: saveContentPlanSchema.optional(),
    image: z.string().trim().max(8_000_000).nullable().optional(),
  })
  .strict();

function decodeBase64Image(
  value: string
): {
  buffer: Buffer;
  contentType: string;
  extension: string;
} | null {
  try {
    const match = value.match(
      /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/
    );
    if (!match) return null;

    const contentType = match[1];
    const base64Data = match[2];
    const buffer = Buffer.from(base64Data, "base64");
    if (!buffer.length) return null;

    let extension = "png";
    if (contentType === "image/jpeg") {
      extension = "jpg";
    } else if (contentType === "image/webp") {
      extension = "webp";
    } else if (contentType === "image/gif") {
      extension = "gif";
    } else if (contentType === "image/avif") {
      extension = "avif";
    }

    return { buffer, contentType, extension };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuthenticatedUser(request, {
    routeName: "save-content",
    maxRequests: 30,
    windowMs: 60_000,
  });
  if (!auth.ok) return auth.response;

  const user = auth.user;

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Supabase server environment variables are missing." },
        { status: 500 }
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsedBody = saveContentBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: "Invalid request payload.", details: parsedBody.error.flatten() },
        { status: 400 }
      );
    }

    const {
      type = "post",
      idea = "",
      plan,
      image,
    } = parsedBody.data;

    if (!plan) {
      return NextResponse.json(
        { error: "Content plan is required." },
        { status: 400 }
      );
    }

    const supabaseAdmin = createSupabaseClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    let imageUrl: string | null = null;

    if (typeof image === "string" && image.trim()) {
      const decoded = decodeBase64Image(image);

      if (decoded) {
        const fileName = `${user.id}/${crypto.randomUUID()}.${decoded.extension}`;
        const { error: uploadError } = await supabaseAdmin.storage
          .from("postoll-media")
          .upload(fileName, decoded.buffer, {
            contentType: decoded.contentType,
            upsert: false,
            cacheControl: "3600",
          });

        if (uploadError) {
          return NextResponse.json(
            {
              error: "Unable to upload generated image to storage.",
              details: uploadError.message,
            },
            { status: 500 }
          );
        }

        const { data: publicUrlData } = supabaseAdmin.storage
          .from("postoll-media")
          .getPublicUrl(fileName);

        imageUrl = publicUrlData.publicUrl;
      } else if (image.startsWith("https://")) {
        imageUrl = image;
      } else {
        return NextResponse.json(
          {
            error:
              "The supplied image is neither a valid base64 image nor a public HTTPS image URL.",
          },
          { status: 400 }
        );
      }
    }

    const contentRecord = {
      user_id: user.id,
      type,
      platform: null,
      title: typeof plan.title === "string" ? plan.title : null,
      idea: idea.trim() || null,
      concept: typeof plan.concept === "string" ? plan.concept : null,
      creative_intent:
        typeof plan.creativeIntent === "string" ? plan.creativeIntent : null,
      image_direction:
        typeof plan.imageDirection === "string" ? plan.imageDirection : null,
      plan,
      image_url: imageUrl,
      caption: typeof plan.caption === "string" ? plan.caption : null,
      hashtags: Array.isArray(plan.hashtags) ? plan.hashtags : [],
      status: "approved",
    };

    const { data, error } = await supabaseAdmin
      .from("content")
      .insert(contentRecord)
      .select()
      .single();

    if (error) {
      return NextResponse.json(
        { error: error.message || "Unable to save content." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      content: data,
      imageUrl,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Unable to save content.",
      },
      { status: 500 }
    );
  }
}
