export async function jsonResponse(res: Response) {
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

export function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
