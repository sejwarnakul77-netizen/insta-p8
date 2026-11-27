import { NextRequest, NextResponse } from "next/server"
import { getSupabaseAdmin } from "@/lib/supabase-admin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const BUCKET = "public-files"
const MAX_FILE_SIZE = 10 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set(["py", "html", "htm", "txt", "js", "jsx", "ts", "tsx", "css", "json", "md", "xml", "yml", "yaml", "sh", "sql", "zip"])

async function ensureBucket() {
  const storage = getSupabaseAdmin().storage
  const { data } = await storage.getBucket(BUCKET)
  if (!data) {
    const { error } = await storage.createBucket(BUCKET, { public: true, fileSizeLimit: MAX_FILE_SIZE })
    if (error && !/already exists|duplicate/i.test(error.message)) throw error
  }
  return storage
}

export async function GET() {
  try {
    const storage = await ensureBucket()
    const { data, error } = await storage.from(BUCKET).list("uploads", {
      limit: 1000,
      sortBy: { column: "created_at", order: "desc" },
    })
    if (error) throw error
    const files = (data || [])
      .filter(item => item.name && item.id)
      .map(item => {
        const path = "uploads/" + item.name
        const { data: publicData } = storage.from(BUCKET).getPublicUrl(path)
        return { name: item.name.replace(/^[0-9a-f-]{36}-/i, ""), path, created_at: item.created_at, url: publicData.publicUrl, size: item.metadata?.size ?? null }
      })
    return NextResponse.json(files, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[files] GET:", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not list files." }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData()
    const file = form.get("file")
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 })
    const originalName = file.name.split(/[\\/]/).pop() || "file"
    const extension = originalName.includes(".") ? originalName.split(".").pop()!.toLowerCase() : ""
    if (!ALLOWED_EXTENSIONS.has(extension)) return NextResponse.json({ error: "This file type is not supported." }, { status: 415 })
    if (file.size === 0) return NextResponse.json({ error: "The selected file is empty." }, { status: 400 })
    if (file.size > MAX_FILE_SIZE) return NextResponse.json({ error: "Files must be 10 MB or smaller." }, { status: 413 })

    const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120)
    const path = "uploads/" + crypto.randomUUID() + "-" + safeName
    const storage = await ensureBucket()
    const { error } = await storage.from(BUCKET).upload(path, file, {
      contentType: file.type || "application/octet-stream",
      upsert: false,
      cacheControl: "3600",
    })
    if (error) throw error
    const { data } = storage.from(BUCKET).getPublicUrl(path)
    return NextResponse.json({ path, name: originalName, url: data.publicUrl }, { status: 201 })
  } catch (error) {
    console.error("[files] POST:", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not upload file." }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const path = request.nextUrl.searchParams.get("path")
  if (!path || !path.startsWith("uploads/") || path.includes("..")) {
    return NextResponse.json({ error: "Invalid file path." }, { status: 400 })
  }
  try {
    const storage = await ensureBucket()
    const { error } = await storage.from(BUCKET).remove([path])
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[files] DELETE:", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete file." }, { status: 500 })
  }
}
