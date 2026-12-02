// Connection check for the top-bar Online / Offline status: any answer means the server is reachable.
export const dynamic = 'force-dynamic'
export function GET() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
