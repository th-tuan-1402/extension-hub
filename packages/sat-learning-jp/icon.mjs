// Icon of the Learning-JP satellite (source of icons/*.png; rendered by scripts/make-icons.mjs):
// the Lens Hub pig with a small Japanese flag in its top-right corner.
import { pigWithFlag } from "../../scripts/flag-badge.mjs";

/** SVG of the satellite icon for a pixel size (uid keeps gradient ids unique). */
export const iconSvg = (uid, px) => pigWithFlag("jp", uid, px, "Icon Lens Hub · Learning-JP");
