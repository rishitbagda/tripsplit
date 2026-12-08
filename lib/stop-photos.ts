import delhi from "../assets/stop-photos/delhi.jpg";
import jaipur from "../assets/stop-photos/jaipur.jpg";
import ajmer from "../assets/stop-photos/ajmer.jpg";
import pushkar from "../assets/stop-photos/pushkar.jpg";
import udaipur from "../assets/stop-photos/udaipur.jpg";
import amber from "../assets/stop-photos/amber.jpg";

export { udaipur };

const photos = { delhi, jaipur, ajmer, pushkar, udaipur, amber };

export function stopPhoto(name: string | null | undefined) {
  const match = name?.toLowerCase().match(/\b(delhi|jaipur|ajmer|pushkar|udaipur|amber)\b/);
  return match ? photos[match[1] as keyof typeof photos].src : undefined;
}
