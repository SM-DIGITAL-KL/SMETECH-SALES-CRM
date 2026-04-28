const UPSTREAM_URL = "https://kfxxfxfcrxk3ccn2metmksovci0aqrzw.lambda-url.us-east-1.on.aws/";

function cors(origin) {
  return {
    "access-control-allow-origin": origin || "*",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type",
    vary: "origin"
  };
}

async function handleProxy(request) {
  const origin = request.headers.get("origin");

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(origin) });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Use POST" }), {
      status: 405,
      headers: { "content-type": "application/json; charset=utf-8", ...cors(origin) }
    });
  }

  const body = await request.text();
  const upstream = await fetch(UPSTREAM_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body
  });

  const text = await upstream.text();
  const headers = new Headers(cors(origin));
  headers.set("content-type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
  return new Response(text, { status: upstream.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/crm-proxy") {
      return handleProxy(request);
    }
    return env.ASSETS.fetch(request);
  }
};
