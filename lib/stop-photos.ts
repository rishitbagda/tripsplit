import delhi from "../design/v4/delhi.jpg";
import jaipur from "../design/v4/jaipur.jpg";
import ajmer from "../design/v4/ajmer.jpg";
import pushkar from "../design/v4/pushkar.jpg";
import udaipur from "../design/v4/udaipur.jpg";
import amber from "../design/v4/amber.jpg";

export { udaipur };

const photos = { delhi, jaipur, ajmer, pushkar, udaipur, amber };

export function stopPhoto(name: string | null | undefined) {
  const match = name?.toLowerCase().match(/\b(delhi|jaipur|ajmer|pushkar|udaipur|amber)\b/);
  return match ? photos[match[1] as keyof typeof photos].src : undefined;
}
