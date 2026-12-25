// A second installable app, so the phone's side key can open straight into recording.
export function GET() {
  return new Response(JSON.stringify({
    id: '/record',
    name: 'Record Tasks',
    short_name: 'Record Tasks',
    start_url: '/record',
    scope: '/record',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#2563eb',
    icons: [
      { src: '/icon-192-ahl.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512-ahl.png', sizes: '512x512', type: 'image/png' },
    ],
  }), { headers: { 'content-type': 'application/manifest+json' } });
}
