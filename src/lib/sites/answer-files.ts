import type { FileAccept } from "@/lib/sites/quiz-schema";

export const ANSWER_FILE_LIMIT = 10 * 1024 * 1024;

const FILES = {
  pdf: { group: "document", mime: "application/pdf" },
  doc: { group: "document", mime: "application/msword" },
  docx: { group: "document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xls: { group: "document", mime: "application/vnd.ms-excel" },
  xlsx: { group: "document", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  jpg: { group: "image", mime: "image/jpeg" },
  jpeg: { group: "image", mime: "image/jpeg" },
  png: { group: "image", mime: "image/png" },
  webp: { group: "image", mime: "image/webp" },
  heic: { group: "image", mime: "image/heic" },
  zip: { group: "archive", mime: "application/zip" },
} as const;

export type AnswerFileSpec = { extension: keyof typeof FILES; mime: string; group: "document" | "image" | "archive" };

export function answerFileSpec(name: string, accept: FileAccept): AnswerFileSpec | null {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const spec = FILES[extension as keyof typeof FILES];
  if (!spec) return null;
  if (accept === "images" && spec.group !== "image") return null;
  if (accept === "documents" && spec.group !== "document") return null;
  return { extension: extension as keyof typeof FILES, mime: spec.mime, group: spec.group };
}

export function answerAcceptAttribute(accept: FileAccept) {
  if (accept === "images") return ".jpg,.jpeg,.png,.webp,.heic,image/jpeg,image/png,image/webp,image/heic";
  if (accept === "documents") return ".pdf,.doc,.docx,.xls,.xlsx,application/pdf";
  return ".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.heic,.zip";
}

export function answerFormatLine(accept: FileAccept) {
  if (accept === "images") return "JPG, PNG, WEBP · до 10 МБ";
  if (accept === "documents") return "PDF, DOC, XLS · до 10 МБ";
  return "PDF, DOC, JPG, PNG · до 10 МБ";
}

export const ANSWER_FILE_MIMES = Object.values(FILES).map((item) => item.mime);
