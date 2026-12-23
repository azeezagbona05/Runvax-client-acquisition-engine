import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { homeRedirect } from '@/lib/v2Preference';
import { adminTokenValid } from '@/lib/adminSessionShared';

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // RUNVAX 2.0 is the default for everyone: signed in, the classic home page and classic finder hand on to it before they are drawn.
  if (pathname === '/' || pathname === '/find') {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const to = homeRedirect({ pathname, signedIn: !!token });
    if (to) return NextResponse.redirect(new URL(to, req.url));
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
  matcher: ['/', '/find', '/admin/:path*', '/growth', '/growth/:path*', '/acquisition', '/acquisition/:path*'],
};
