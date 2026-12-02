// Licensed CC BY 2.0 stand-in stills for the six required single-family exterior types.
// These are not photos of a fictional loss address and are not a live device capture.
export const REQUIRED_EXTERIOR_STILLS = [
  { type: "front_elevation", label: "Front of house / front elevation", photo: "photos/exterior/4670406821.jpg" },
  { type: "address_marker", label: "House number / address marker", photo: "photos/exterior/2530788268.jpg" },
  { type: "street_view", label: "Street view / approach", photo: "photos/exterior/870427245.jpg" },
  { type: "main_entry", label: "Main entry door / access point", photo: "photos/exterior/3716836335.jpg" },
  { type: "driveway_loading_access", label: "Driveway / loading access", photo: "photos/exterior/3325245595.jpg" },
  { type: "front_yard_access", label: "Front yard / walkway / access path", photo: "photos/exterior/6409092729.jpg" },
] as const;

export const SAMPLE_FICTIONAL_GPS = { lat: 45, lng: -90, accuracy: 12 as const };

/** The type the dropdown actually shows: if the stored selection is no longer missing, use the first remaining type. */
export function shownPhotoType(missingTypes: readonly string[], selected: string): string {
  if (missingTypes.includes(selected)) return selected;
  return missingTypes[0] ?? selected;
}
