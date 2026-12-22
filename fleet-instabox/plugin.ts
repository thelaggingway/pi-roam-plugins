// The maker of the fleet.instabox plugin's names (`fleet.instabox.<short>`).
// Kept in a leaf module so every contract and store file can import it without cycles.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of every `fleet.instabox.*` name. */
export const instaboxPlugin = plugin("fleet.instabox");
