import { guardModuleRoute } from "@/lib/access";
import { formatBriefSummary, publicFormatError } from "@/lib/format-brief";

export const maxDuration = 60;

export async function POST(request: Request) {
  const gate = await guardModuleRoute("ads", "Нужно войти через Google.");
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Некорректный JSON." }, { status: 400 });
  }

  const briefSummary =
    body && typeof body === "object" && "brief_summary" in body && typeof body.brief_summary === "string"
      ? body.brief_summary.trim()
      : "";
  if (briefSummary.length < 12) {
    return Response.json({ error: "Бриф ещё не собран." }, { status: 400 });
  }
  if (briefSummary.length > 12000) {
    return Response.json({ error: "Бриф слишком длинный." }, { status: 400 });
  }

  try {
    const formatted = await formatBriefSummary(briefSummary);
    return Response.json(formatted);
  } catch (error) {
    return Response.json({ error: publicFormatError(error) }, { status: 500 });
  }
}
