// Address suggestions for "Add event" (decision of 30.11.2026: a place chosen from the map). Photon
// (https://photon.komoot.io), a free search over OpenStreetMap: no key, no account, only the typed text leaves the
// browser. The widget then links each place to Google Maps (mapsLink in shared/dashboard.ts).

export const PLACES_API = 'https://photon.komoot.io/api/';

interface PhotonFeature {
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    town?: string;
    village?: string;
    country?: string;
  };
}

/** "Hotel Rzeszów, Piłsudskiego 44, 35-001 Rzeszów, Poland": name, street and number, postcode and town, country. */
export function placeLabel(feature: PhotonFeature): string {
  const p = feature.properties ?? {};
  const town = p.city ?? p.town ?? p.village;
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const parts = [p.name, street, [p.postcode, town].filter(Boolean).join(' '), p.country].filter((part): part is string => !!part && !!part.trim());
  // The name of a town or street is often the same as the next part.
  return parts.filter((part, i) => i === 0 || !parts[i - 1].includes(part)).join(', ');
}

/** Up to 5 distinct places for a text of at least 3 characters. */
export async function searchPlaces(text: string, signal?: AbortSignal): Promise<string[]> {
  const q = text.trim();
  if (q.length < 3) return [];
  const query = new URLSearchParams({ q, limit: '6', lang: 'en', lat: '50.04', lon: '22.0' });
  const response = await fetch(`${PLACES_API}?${query}`, { signal });
  if (!response.ok) return [];
  const body = (await response.json()) as { features?: PhotonFeature[] };
  return [...new Set((body.features ?? []).map(placeLabel).filter(Boolean))].slice(0, 5);
}
