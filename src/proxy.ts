import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const AUTH_TIMEOUT_MS = 5_000;

const fetchWithTimeout: typeof fetch = (input, init = {}) => {
	const timeoutSignal = AbortSignal.timeout(AUTH_TIMEOUT_MS);
	const signal = init.signal
		? AbortSignal.any([init.signal, timeoutSignal])
		: timeoutSignal;

	return fetch(input, { ...init, signal });
};

export async function proxy(request: NextRequest) {
	let response = NextResponse.next({ request });

	const supabase = createServerClient(
		process.env.NEXT_PUBLIC_SUPABASE_URL!,
		process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
		{
			global: { fetch: fetchWithTimeout },
			cookies: {
				getAll() {
					return request.cookies.getAll();
				},
				setAll(cookiesToSet: { name: string; value: string; options?: any }[]) {
					cookiesToSet.forEach(({ name, value }) =>
						request.cookies.set(name, value),
					);
					response = NextResponse.next({ request });
					cookiesToSet.forEach(({ name, value, options }) =>
						response.cookies.set(name, value, options),
					);
				},
			},
		},
	);

	try {
		const {
			data: { user },
			error,
		} = await supabase.auth.getUser();

		if (error || !user) {
			console.warn('[proxy] authentication rejected', {
				pathname: request.nextUrl.pathname,
				message: error?.message ?? 'No authenticated user',
			});
			return NextResponse.redirect(new URL('/login', request.url));
		}

		return response;
	} catch (error) {
		console.error('[proxy] authentication request failed', {
			pathname: request.nextUrl.pathname,
			error: error instanceof Error ? error.message : String(error),
		});
		return NextResponse.redirect(new URL('/login?error=auth_unavailable', request.url));
	}
}

export const config = {
	matcher: ['/home/:path*', '/quiz/:path*', '/admin/:path*', '/master/:path*'],
};
