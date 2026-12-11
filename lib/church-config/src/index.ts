// The one place a church sets its name, store IDs, server address, colors,
// campuses, map and Scripture notice. Edit ../church.json, then run
// `pnpm run church:apply` from the repo root so the iPhone app's generated
// files match. The server, the Android/Expo app and the privacy site import
// this module directly.
import raw from "../church.json";

export type Campus = {
  id: string;
  name: string;
  /** Map coordinates. Leave out for online or non-physical campuses. */
  latitude?: number;
  longitude?: number;
};

export type ChurchConfig = {
  church: {
    name: string;
    website: string;
    privacyEmail: string;
    supportEmail: string;
    /** IANA time zone for dates the server shows, e.g. "America/Chicago". */
    timeZone: string;
  };
  app: {
    name: string;
    scheme: string;
    iosBundleId: string;
    appleTeamId: string;
    androidPackage: string;
    expoSlug: string;
    expoOwner: string;
    easProjectId: string;
  };
  api: { domain: string };
  brand: {
    background: string;
    card: string;
    text: string;
    muted: string;
    accent: string;
    accentLight: string;
    accentText: string;
  };
  map: {
    /** Latitude where map hexagons measure 175 m. Set once, before launch. */
    referenceLatitude: number;
    defaultCenter: { latitude: number; longitude: number };
  };
  campuses: Campus[];
  scripture: { translation: string; abbreviation: string; notice: string; url: string };
  privacy: {
    /** Date the privacy policy takes effect, e.g. "March 1, 2027". Empty blocks release builds. */
    effectiveDate: string;
    /** Where the API server and database run, as shown in the privacy policy. */
    hostingProvider: string;
  };
};

export const churchConfig: ChurchConfig = raw as ChurchConfig;
export default churchConfig;
