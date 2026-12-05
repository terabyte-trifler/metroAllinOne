import { getAdminStorage, getStorageBucketName } from "./firebase-admin";

export const ALLOWED_PHOTO_FOLDERS = [
  "plates",
  "meters",
  "spaces",
  "checkins",
  "crowd",
] as const;

export type PhotoFolder = (typeof ALLOWED_PHOTO_FOLDERS)[number];

export interface ParsedPhotoPath {
  folder: PhotoFolder;
  uid: string;
  fileName: string;
}

export function validatePhotoPath(path: string): ParsedPhotoPath | null {
  if (!path || typeof path !== "string") return null;
  const trimmed = path.trim().replace(/^\/+/, "");
  if (trimmed.includes("..")) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 3) return null;
  const [folder, uid, fileName] = parts;
  if (
    !folder ||
    !uid ||
    !fileName ||
    !(ALLOWED_PHOTO_FOLDERS as readonly string[]).includes(folder)
  ) {
    return null;
  }
  return { folder: folder as PhotoFolder, uid, fileName };
}

export async function readPhotoFromStorage(photoPath: string): Promise<{
  buffer: Buffer;
  mimeType: string;
  base64: string;
}> {
  const parsed = validatePhotoPath(photoPath);
  if (!parsed) {
    throw new Error("Invalid photo path");
  }
  const bucket = getAdminStorage().bucket(getStorageBucketName());
  const file = bucket.file(`${parsed.folder}/${parsed.uid}/${parsed.fileName}`);
  const [buffer] = await file.download();
  const lower = parsed.fileName.toLowerCase();
  const mimeType = lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg";
  return {
    buffer,
    mimeType,
    base64: buffer.toString("base64"),
  };
}

export async function createSignedPhotoUrl(photoPath: string): Promise<string> {
  const parsed = validatePhotoPath(photoPath);
  if (!parsed) {
    throw new Error("Invalid photo path");
  }
  const normalized = `${parsed.folder}/${parsed.uid}/${parsed.fileName}`;
  const bucketName = getStorageBucketName();
  const bucket = getAdminStorage().bucket(bucketName);
  const file = bucket.file(normalized);

  if (process.env.NEXT_PUBLIC_USE_EMULATORS === "true") {
    return `http://127.0.0.1:9199/v0/b/${encodeURIComponent(
      bucketName
    )}/o/${encodeURIComponent(normalized)}?alt=media`;
  }

  try {
    const [url] = await file.getSignedUrl({
      version: "v4",
      action: "read",
      expires: Date.now() + 60 * 60 * 1000, // 1 hour per §8.6
    });
    return url;
  } catch {
    // Fallback when running locally with credentials lacking signBlob IAM
    const [buffer] = await file.download();
    return `data:image/jpeg;base64,${buffer.toString("base64")}`;
  }
}
