import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"

function isMockMode() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  return !url || url.includes("placeholder")
}

export async function proxy(request: NextRequest) {
  if (isMockMode()) {
    return NextResponse.next()
  }

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          // Mutations refresh in the browser before sending; late POSTs cannot reset a newer login.
          if (request.method === "GET" || request.method === "HEAD") {
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            )
          }
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (request.nextUrl.pathname.startsWith("/admin")) {
    if (!user) {
      return NextResponse.redirect(new URL("/auth/login", request.url))
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single()

    const evaluationAccess = profile?.role === "reviewer" && request.nextUrl.pathname === "/admin/evaluation"
    if (profile?.role !== "admin" && !evaluationAccess) {
      return NextResponse.redirect(new URL(profile?.role === "reviewer" ? "/admin/evaluation" : "/", request.url))
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: ["/admin/:path*"],
}
