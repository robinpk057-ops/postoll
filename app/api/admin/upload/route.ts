// Auth type: (a) user session (admin-only via verifyAdminRequest)
import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/security";
import {
  isSameOrigin,
  recordAdminAudit,
  verifyAdminRequest,
} from "@/lib/security/guards";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
]);

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

const MAX_BYTES = 25 * 1024 * 1024; // 25 MB

const uploadMetaSchema = z.object({
  declaredType: z.string().trim().min(1).max(100),
  size: z.number().int().min(1).max(MAX_BYTES),
});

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

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const ip = getClientIp(request.headers);
  const rl = await checkRateLimit(`admin-upload:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const auth = await verifyAdminRequest();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }

  const metaParsed = uploadMetaSchema.safeParse({
    declaredType: file.type,
    size: file.size,
  });
  if (!metaParsed.success || !ALLOWED_MIME_TYPES.has(metaParsed.data.declaredType)) {
    return NextResponse.json(
      { error: "Unsupported file type or file size exceeds 25 MB limit" },
      { status: 400 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
    return NextResponse.json(
      { error: "File size must be between 1 byte and 25 MB" },
      { status: 400 }
    );
  }

  const detectedMime = detectTrustedMime(bytes);
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    return NextResponse.json(
      { error: "File signature does not match an allowed media format" },
      { status: 400 }
    );
  }

  // Never trust client-supplied filename or client-supplied MIME type for storage path/content-type.
  const safeExt = MIME_TO_EXT[detectedMime];
  const randomSuffix = crypto.randomUUID();
  const objectPath = `admin/${auth.actor.userId}/${randomSuffix}.${safeExt}`;

  const supabase = await createClient();
  const { error: uploadError } = await supabase.storage
    .from("public-assets")
    .upload(objectPath, arrayBuffer, {
      contentType: detectedMime,
      upsert: false,
    });

  if (uploadError) {
    console.error("Admin upload error:", uploadError);
    return NextResponse.json({ error: "Failed to upload asset." }, { status: 500 });
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from("public-assets").getPublicUrl(objectPath);

  await recordAdminAudit({
    actorUserId: auth.actor.userId,
    action: "cms.media.upload",
    targetType: "storage_object",
    targetId: objectPath,
    details: { mimeType: detectedMime, sizeBytes: bytes.byteLength },
  });

  return NextResponse.json({ url: publicUrl, path: objectPath });
}