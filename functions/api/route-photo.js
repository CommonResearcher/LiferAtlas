// Only relay the selected public Macaulay image, never arbitrary URLs or credentials.
export async function routePhoto(id, requestImage = fetch) {
  if (!/^[1-9]\d{0,11}$/.test(id ?? "")) return new Response(null, { status: 400 });
  const source = await requestImage(`https://cdn.download.ams.birds.cornell.edu/api/v1/asset/${id}/900`, {
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  const type = source.headers.get("content-type")?.split(";")[0];
  if (!source.ok || !["image/jpeg", "image/png", "image/webp"].includes(type)) {
    await source.body?.cancel();
    return new Response(null, { status: 404 });
  }
  return new Response(source.body, { headers: {
    "Content-Type": type, "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, max-age=3600",
  } });
}

export function onRequestGet({ request }) {
  return routePhoto(new URL(request.url).searchParams.get("id"));
}
