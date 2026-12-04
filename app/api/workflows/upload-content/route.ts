// Auth type: (a) user session via supabase.auth.getUser
import crypto from "crypto";
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

const MIME_EXTENSION_MAP: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_FILES = 10;

const uploadRequestMetaSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(128),
    uploadDescription: z.string().max(4000).nullable(),
    fileCount: z.number().int().min(1).max(MAX_FILES),
  })
  .strict();

function detectTrustedMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "video/mp4";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return "video/webm";
  }
  return null;
}

function getContentCategory(mime: string): "post" | "reel" {
  return mime.startsWith("video/") ? "reel" : "post";
}

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request.headers);
    const rl = await checkRateLimit(`workflows-upload-content:${ip}`, 25, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Please log in to Postoll first." },
        { status: 401 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Upload content missing Supabase service configuration");
      return NextResponse.json(
        { error: "Server configuration error." },
        { status: 500 }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid multipart form data." },
        { status: 400 }
      );
    }

    const workflowIdRaw = formData.get("workflowId");
    const uploadDescriptionRaw = formData.get("uploadDescription");
    const uploadDescription =
      typeof uploadDescriptionRaw === "string" && uploadDescriptionRaw.trim()
        ? uploadDescriptionRaw.trim()
        : null;

    const files = formData
      .getAll("files")
      .filter((item): item is File => item instanceof File);

    const parsedMeta = uploadRequestMetaSchema.safeParse({
      workflowId: typeof workflowIdRaw === "string" ? workflowIdRaw : "",
      uploadDescription,
      fileCount: files.length,
    });

    if (!parsedMeta.success) {
      return NextResponse.json(
        { error: `workflowId and 1-${MAX_FILES} files are required.` },
        { status: 400 }
      );
    }

    const { workflowId } = parsedMeta.data;

    for (const file of files) {
      if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: "Each file must be between 1 byte and 25 MB." },
          { status: 400 }
        );
      }
      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        return NextResponse.json(
          { error: "Unsupported file type." },
          { status: 400 }
        );
      }
    }

    const supabaseAdmin = createSupabaseClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { data: workflowRow, error: workflowLookupError } = await supabaseAdmin
      .from("workflows")
      .select("id, user_id")
      .eq("id", workflowId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (workflowLookupError) {
      console.error("Workflow lookup error:", workflowLookupError);
      return NextResponse.json(
        { error: "Unable to verify workflow." },
        { status: 500 }
      );
    }

    if (!workflowRow) {
      return NextResponse.json(
        { error: "Workflow was not found or does not belong to this account." },
        { status: 404 }
      );
    }

    const uploadedPaths: string[] = [];
    const insertedContentIds: string[] = [];
    const uploadedItems: Array<{
      id: string;
      image_url: string;
      file_name: string;
      content_type: string;
    }> = [];

    try {
      for (const file of files) {
        const arrayBuffer = await file.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) {
          throw new Error("INVALID_FILE_SIZE");
        }

        const detectedMime = detectTrustedMime(bytes);
        const trustedMime =
          detectedMime && ALLOWED_MIME_TYPES.has(detectedMime)
            ? detectedMime
            : file.type === "video/quicktime" && bytes.length >= 12
            ? "video/quicktime"
            : null;

        if (!trustedMime || !ALLOWED_MIME_TYPES.has(trustedMime)) {
          throw new Error("INVALID_FILE_SIGNATURE");
        }

        const extension = MIME_EXTENSION_MAP[trustedMime] || "bin";
        const contentCategory = getContentCategory(trustedMime);
        const buffer = Buffer.from(arrayBuffer);
        const fileHash = crypto
          .createHash("sha256")
          .update(buffer)
          .digest("hex");

        const { data: existingDup } = await supabaseAdmin
          .from("content")
          .select("id")
          .eq("workflow_id", workflowId)
          .eq("user_id", user.id)
          .eq("file_hash", fileHash)
          .limit(1)
          .maybeSingle();

        if (existingDup?.id) {
          throw new Error(`DUPLICATE_FILE:${existingDup.id}`);
        }

        const storagePath = `${user.id}/${workflowId}/${crypto.randomUUID()}.${extension}`;

        const { error: uploadError } = await supabaseAdmin.storage
          .from("postoll-media")
          .upload(storagePath, buffer, {
            contentType: trustedMime,
            upsert: false,
            cacheControl: "3600",
          });

        if (uploadError) {
          console.error("Storage upload error:", uploadError);
          throw new Error("UPLOAD_FAILED");
        }

        uploadedPaths.push(storagePath);

        const { data: publicUrlData } = supabaseAdmin.storage
          .from("postoll-media")
          .getPublicUrl(storagePath);

        const publicUrl = publicUrlData.publicUrl;

        const { data: contentRow, error: contentError } = await supabaseAdmin
          .from("content")
          .insert({
            user_id: user.id,
            workflow_id: workflowId,
            type: contentCategory,
            platform: null,
            title: null,
            idea: null,
            concept: null,
            creative_intent: null,
            image_direction: null,
            plan: null,
            image_url: publicUrl,
            file_hash: fileHash,
            caption: uploadDescription,
            hashtags: [],
            status: "queued",
            published_at: null,
          })
          .select()
          .single();

        if (contentError) {
          console.error("Content insert error:", contentError);
          throw new Error("DB_INSERT_FAILED");
        }

        insertedContentIds.push(contentRow.id);
        uploadedItems.push({
          id: contentRow.id,
          image_url: publicUrl,
          file_name: `${crypto.randomUUID()}.${extension}`,
          content_type: trustedMime,
        });
      }
    } catch (innerError) {
      if (insertedContentIds.length > 0) {
        await supabaseAdmin
          .from("content")
          .delete()
          .in("id", insertedContentIds)
          .eq("user_id", user.id);
      }

      if (uploadedPaths.length > 0) {
        await supabaseAdmin.storage
          .from("postoll-media")
          .remove(uploadedPaths);
      }

      const code =
        innerError instanceof Error ? innerError.message : "UNKNOWN";

      if (code.startsWith("DUPLICATE_FILE:")) {
        const [, duplicateId] = code.split(":");
        return NextResponse.json(
          {
            error: "Duplicate file detected already exists in this workflow.",
            duplicateContentId: duplicateId || null,
          },
          { status: 409 }
        );
      }

      if (code === "INVALID_FILE_SIZE" || code === "INVALID_FILE_SIGNATURE") {
        return NextResponse.json(
          { error: "Invalid file format or size." },
          { status: 400 }
        );
      }

      console.error("Upload content rollback triggered:", code);
      return NextResponse.json(
        { error: "Unable to save uploaded content." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      contentIds: insertedContentIds,
      urls: uploadedItems.map((item) => item.image_url),
      items: uploadedItems,
    });
  } catch (error) {
    console.error("Upload content API error:", error);
    return NextResponse.json(
      { error: "Unable to save uploaded content." },
      { status: 500 }
    );
  }
}