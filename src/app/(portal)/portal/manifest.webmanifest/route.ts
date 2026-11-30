import { NextResponse, type NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const TOKEN = /^[0-9a-f]{32}\.[A-Za-z0-9_-]{43}$/;

// Manifeste de l'application « Mon espace locataire » : l'icône de l'écran d'accueil rouvre directement
// le portail grâce au lien personnel du locataire (le lien se reconnecte seul, sans mot de passe).
export function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t") ?? "";
  const startUrl = TOKEN.test(token) ? `/p/${token}` : "/portal";
  const body = {
    id: "/portal",
    name: "Kjora – Mon espace locataire",
    short_name: "Kjora",
    description: "Vos avis d’échéance, quittances et votre solde, en un clic.",
    start_url: startUrl,
    scope: "/",
    display: "standalone",
    background_color: "#F3EFE6",
    theme_color: "#1F2D27",
    lang: "fr",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
    ],
  };
  return new NextResponse(JSON.stringify(body), { headers: { "content-type": "application/manifest+json", "cache-control": "private, no-store" } });
}
