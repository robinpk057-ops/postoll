import crypto from "node:crypto";
import { NextResponse } from "next/server";

export function jsonErrorResponse(
  publicMessage: string,
  status = 500,
  internalError?: unknown,
  context?: Record<string, unknown>
): NextResponse {
  const requestId = crypto.randomUUID();
  if (internalError !== undefined || context !== undefined) {
    console.error(`[${requestId}] ${publicMessage}`, {
      error:
        internalError instanceof Error
          ? { name: internalError.name, message: internalError.message }
          : internalError,
      ...(context ? { context } : {}),
    });
  }
  return NextResponse.json({ error: publicMessage, requestId }, { status });
}