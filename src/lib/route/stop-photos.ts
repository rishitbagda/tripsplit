/**
 * Static photography for known route stops, bundled with the app so the route
 * map and trip header render real photos with zero network lookups. Stops
 * without a bundled photo fall back to the map marker treatment.
 */

import delhi from "../../assets/stop-photos/delhi.jpg";
import jaipur from "../../assets/stop-photos/jaipur.jpg";
import ajmer from "../../assets/stop-photos/ajmer.jpg";
import pushkar from "../../assets/stop-photos/pushkar.jpg";
import udaipur from "../../assets/stop-photos/udaipur.jpg";
import amber from "../../assets/stop-photos/amber.jpg";

export { udaipur };

const photos = { delhi, jaipur, ajmer, pushkar, udaipur, amber };

/** Bundled photo for a stop name, or undefined when the stop has none. */
export function stopPhoto(name: string | null | undefined) {
  const match = name?.toLowerCase().match(/\b(delhi|jaipur|ajmer|pushkar|udaipur|amber)\b/);
  return match ? photos[match[1] as keyof typeof photos].src : undefined;
}
