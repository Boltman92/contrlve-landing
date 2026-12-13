import { defineMiddleware } from "astro:middleware";
import { getSessionRole } from "./lib/auth";
import { can, requiredAction } from "./lib/permissions";

const noAccessPage = `<!doctype html>
<html lang="uk">
<head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Немає доступу</title></head>
<body style="font-family:sans-serif;background:#111;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0">
<main style="text-align:center">
<h1>Немає доступу</h1>
<p>Цей розділ доступний лише адміністратору.</p>
<p><a style="color:#fff" href="/admin/links">До посилань</a></p>
</main>
</body>
</html>`;

/**
 * Guards /admin/*: a valid session is required, and the role in it must be
 * allowed to make the request (see requiredAction). Everything else returns
 * immediately — this also runs at build time while prerendering, where there is
 * no request to authenticate.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;

  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  const isLogin = pathname === "/admin/login" || pathname === "/admin/login/";
  if (!isAdmin || isLogin) return next();

  const role = await getSessionRole(context);

  if (!role) {
    const login = new URL("/admin/login", context.url);
    login.searchParams.set("next", pathname + context.url.search);
    return new Response(null, {
      status: 302,
      headers: { Location: login.href, "Cache-Control": "no-store" },
    });
  }

  const action = requiredAction(pathname, context.request.method);
  if (action !== null && !can(role, action)) {
    return new Response(noAccessPage, {
      status: 403,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  context.locals.role = role;
  return next();
});
