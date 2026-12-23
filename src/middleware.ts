import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { APP_MATCHERS, realPath, shortPath, touchesApp } from '@/lib/appPaths';
import { adminTokenValid } from '@/lib/adminSessionShared';

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // RUNVAX 2.0 has no /client-acquisition in its address: a signed-in person's `/` and `/leads` are drawn from the real folder, and the
  // prefixed address is sent to the short one. Signed out, `/` stays the public home page.
  if (touchesApp(pathname)) {
    const appToken = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const real = realPath(pathname, !!appToken);
    if (real) {
      const url = req.nextUrl.clone();
      url.pathname = real;
      return NextResponse.rewrite(url);
    }
    const short = shortPath(pathname, !!appToken);
    if (short !== null && (req.method === 'GET' || req.method === 'HEAD')) {
      const url = req.nextUrl.clone();
      url.pathname = short;
      return NextResponse.redirect(url, 308);
    }
    return NextResponse.next();
  }

  // Admin login page is always accessible
  if (pathname === '/admin/login') return NextResponse.next();

  if (pathname.startsWith('/admin')) {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

    if (!token) {
      return NextResponse.redirect(new URL('/admin/login', req.url));
    }

    if (!adminTokenValid(token)) {
      return NextResponse.redirect(new URL('/admin/login', req.url));
    }
  }

  // The SEO/GEO growth engine is RUNVAX's own marketing tooling — admin only.
  if (pathname === '/growth' || pathname.startsWith('/growth/')) {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (!token) return NextResponse.redirect(new URL('/admin/login', req.url));
    if (!adminTokenValid(token)) return NextResponse.redirect(new URL('/command-centre', req.url));
  }

  // Industry Acquisition is admin-only. The page layout and every API route
  // also enforce the feature flag and admin check — this is the outer layer.
  if (pathname === '/acquisition' || pathname.startsWith('/acquisition/')) {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    if (!token) return NextResponse.redirect(new URL('/admin/login', req.url));
    if (!adminTokenValid(token)) return NextResponse.redirect(new URL('/command-centre', req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [...APP_MATCHERS, '/admin/:path*', '/growth', '/growth/:path*', '/acquisition', '/acquisition/:path*'],
};
