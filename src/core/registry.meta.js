import core from "./meta.js";
import furigana from "../modules/furigana/meta.js";
import ipa from "../modules/ipa/meta.js";
import mazii from "../modules/mazii/meta.js";
import translate from "../modules/translate/meta.js";

export const META = Object.fromEntries([core, furigana, ipa, mazii, translate].map((m) => [m.id, m]));
export const MODULE_IDS = ["furigana", "ipa", "mazii", "translate"];
